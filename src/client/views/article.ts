import type { ExplainedText, ExplanationView, IncidentResponse } from "../../shared/api";
import { ALLOWED_HOSTS } from "../../shared/sources";
import { el, safeLink, searchLink } from "../dom";
import { formatDay, formatPercent } from "../format";
import { DEPTHS, type Depth } from "../state";
import { MESSAGES } from "./list";

/**
 * 記事の画面（docs/ui.md「画面」）。並びは次のとおり。
 *   見出し、結論3つ、解説（Basics、Exam、Field）、用語、事実、時間軸、変わったこと、守る側の見方、原文、自分の言葉で書く欄
 *
 * 解説がない（検査に落ちた、まだ作っていない）ときは「Explanation unavailable. Read the source instead.」と、
 * 事実、時間軸、原文へのリンクだけを出す。
 * 文字はすべて textContent で入れる。リンクは safeLink（許可リストのホストの https: だけ）を通す。
 */

export const UNAVAILABLE = "Explanation unavailable. Read the source instead.";

const DEPTH_LABELS: Readonly<Record<Depth, string>> = { basics: "Basics", exam: "Exam", field: "Field" };
const TIER_LABELS = { official: "Official", research: "Research", news: "News" } as const;

export type ArticleOptions = {
  depth: Depth;
  /** 解説の深さを変えたときに呼ぶ（深さを覚えるため） */
  onDepth?: (depth: Depth) => void;
  /** いちばん後ろに置く部品（自分の言葉で書く欄） */
  footer?: readonly HTMLElement[];
  allowedHosts?: ReadonlySet<string>;
};

export function renderArticle(inc: IncidentResponse, options: ArticleOptions): HTMLElement {
  const hosts = options.allowedHosts ?? ALLOWED_HOSTS;
  const root = el("article", { className: "article", attrs: { "aria-labelledby": "article-title" } });

  // 狭い画面で一覧へ戻るリンク（広い画面では CSS で隠す）
  const back = el("a", { className: "back" }, "Back");
  back.href = "#/";
  root.append(back);

  // 見出し。画面が変わったときに、ここへフォーカスを移す（読み上げソフトが見出しから読む）
  root.append(el("h2", { className: "article-title", attrs: { id: "article-title", tabindex: "-1" } }, inc.title));
  if (inc.cveIds.length > 0) root.append(el("p", { className: "cve-list" }, inc.cveIds.join(" ")));
  if (!inc.official && !inc.research) root.append(el("p", { className: "unconfirmed" }, MESSAGES.unconfirmed));

  const ex = inc.explanation;
  if (ex === null) {
    root.append(el("p", { className: "unavailable", attrs: { role: "note" } }, UNAVAILABLE));
  } else {
    root.append(section("Conclusions", el("ol", { className: "conclusions", attrs: { lang: "ja" } }, ...ex.conclusions.map((c) => explainedItem(c, hosts)))));
    root.append(renderDepths(ex, options, hosts));
    if (ex.terms.length > 0) root.append(renderTerms(ex));
  }

  const facts = renderFacts(inc);
  if (facts !== null) root.append(facts);
  if (inc.timeline.length > 0) root.append(renderTimeline(inc));

  if (ex !== null) {
    if (ex.changes.length > 0) root.append(section("What changed", paragraphs(ex.changes, hosts)));
    if (ex.defender.length > 0) root.append(section("Defender's view", paragraphs(ex.defender, hosts)));
  }

  root.append(renderSources(inc, hosts));
  for (const f of options.footer ?? []) root.append(f);
  return root;
}

function section(title: string, ...children: Node[]): HTMLElement {
  return el("section", { className: "article-section" }, el("h3", {}, title), ...children);
}

/** 解説の1文と、その出典（URL はデータベースから引いたもの） */
function explainedItem(e: ExplainedText, hosts: ReadonlySet<string>): HTMLLIElement {
  return el("li", {}, el("span", {}, e.text), citations(e, hosts));
}

function paragraphs(list: readonly ExplainedText[], hosts: ReadonlySet<string>): HTMLElement {
  return el("div", { className: "paragraphs", attrs: { lang: "ja" } }, ...list.map((e) => el("p", {}, e.text, citations(e, hosts))));
}

function citations(e: ExplainedText, hosts: ReadonlySet<string>): HTMLElement {
  const span = el("span", { className: "citations" });
  e.citations.forEach((c, i) => {
    span.append(i === 0 ? " " : ", ", safeLink(c.source, c.url, "citation", hosts));
  });
  return span;
}

/** 解説の3段階。タブで切り替える。数字キー 1 2 3 でも切り替わる（main.ts） */
function renderDepths(ex: ExplanationView, options: ArticleOptions, hosts: ReadonlySet<string>): HTMLElement {
  const tabs = el("div", { className: "depth-tabs", attrs: { role: "tablist", "aria-label": "Depth" } });
  const panels: HTMLElement[] = [];
  for (const [i, depth] of DEPTHS.entries()) {
    const tab = el(
      "button",
      { className: "depth-tab", attrs: { type: "button", role: "tab", id: `tab-${depth}`, "aria-controls": `panel-${depth}`, "data-depth": depth } },
      DEPTH_LABELS[depth],
      el("span", { className: "key-hint", attrs: { "aria-hidden": "true" } }, ` ${i + 1}`),
    );
    tab.addEventListener("click", () => {
      setDepth(root, depth);
      options.onDepth?.(depth);
    });
    tabs.append(tab);

    const panel = el("div", { className: "depth-panel", attrs: { role: "tabpanel", id: `panel-${depth}`, "aria-labelledby": `tab-${depth}` } }, paragraphs(ex.levels[depth], hosts));
    if (depth === "basics") {
      for (const a of ex.analogies) panel.append(el("aside", { className: "analogy", attrs: { lang: "ja" } }, el("p", { className: "label" }, "Analogy"), el("p", {}, a)));
    }
    panels.push(panel);
  }
  const root = section("Explanation", tabs, ...panels);
  setDepth(root, options.depth);
  return root;
}

/** 解説の深さを切り替える。選んだタブに aria-selected="true" を付け、ほかのパネルを隠す */
export function setDepth(root: ParentNode, depth: Depth): void {
  for (const tab of root.querySelectorAll<HTMLButtonElement>(".depth-tab")) {
    const on = tab.dataset.depth === depth;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
  }
  for (const panel of root.querySelectorAll<HTMLElement>(".depth-panel")) {
    panel.hidden = panel.id !== `panel-${depth}`;
  }
}

/** 用語。概念辞典にある用語だけに、検索へのリンクを付ける（docs/security.md「3. 表示」） */
function renderTerms(ex: ExplanationView): HTMLElement {
  const dl = el("dl", { className: "terms", attrs: { lang: "ja" } });
  for (const t of ex.terms) {
    const dd = el("dd", {}, el("p", {}, t.description));
    if (t.inDictionary) {
      dd.append(el("p", { className: "search-links", attrs: { lang: "en" } }, searchLink("Search Google", "google", t.term), searchLink("Ask AI", "ai", t.term)));
    }
    dl.append(el("dt", {}, t.term), dd);
  }
  return section("Terms", dl);
}

function renderFacts(inc: IncidentResponse): HTMLElement | null {
  const { kev, epss } = inc.facts;
  if (inc.cveIds.length === 0 && kev.length === 0 && epss.length === 0) return null;
  const dl = el("dl", { className: "facts" });
  const row = (label: string, value: string, className = "") => dl.append(el("dt", {}, label), el("dd", { className }, value));

  if (inc.cveIds.length > 0) row("CVE", inc.cveIds.join(" "), "cve");
  for (const k of kev) {
    row("CISA KEV", `${k.cveId}: ${k.vendor} ${k.product}. ${k.name}`);
    row("Added to KEV", formatDay(k.dateAdded));
    if (k.dueDate !== null) row("CISA due date", formatDay(k.dueDate));
    if (k.ransomware === "Known") row("Ransomware", "Known use in ransomware campaigns");
  }
  for (const e of epss) {
    row("EPSS", `${e.cveId}: ${formatPercent(e.epss)} chance of exploitation in 30 days (higher than ${formatPercent(e.percentile)} of CVEs, ${formatDay(e.date)})`);
  }
  return section("Facts", dl);
}

function renderTimeline(inc: IncidentResponse): HTMLElement {
  const ol = el("ol", { className: "timeline" });
  for (const t of inc.timeline) {
    const time = el("time", {}, formatDay(t.at));
    time.dateTime = t.at;
    ol.append(el("li", { className: `timeline-item kind-${t.kind}` }, time, el("span", { className: "label" }, t.label), el("span", { className: "text" }, t.text)));
  }
  return section("Timeline", ol);
}

/** 原文へのリンク。公式の情報源は Ice の色で示す（docs/ui.md「色」） */
function renderSources(inc: IncidentResponse, hosts: ReadonlySet<string>): HTMLElement {
  const ul = el("ul", { className: "sources" });
  for (const a of inc.articles) {
    ul.append(
      el(
        "li",
        { className: `source tier-${a.tier}` },
        safeLink(a.title, a.url, "title", hosts),
        el("p", { className: "meta" }, `${a.source} · ${TIER_LABELS[a.tier]} · ${formatDay(a.publishedAt)}`),
      ),
    );
  }
  if (inc.articles.length === 0) ul.append(el("li", { className: "source" }, el("p", { className: "meta" }, "CISA KEV only. No article yet.")));
  return section("Sources", ul);
}
