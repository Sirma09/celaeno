/**
 * @vitest-environment jsdom
 * @vitest-environment-options {"runScripts":"outside-only"}
 */
import { describe, expect, it } from "vitest";
import type { ExplanationView, IncidentResponse } from "../../src/shared/api";
import { handleKey, type KeyHandlers } from "../../src/client/keyboard";
import { parseRoute } from "../../src/client/router";
import { renderArticle, setDepth, UNAVAILABLE } from "../../src/client/views/article";

/** 記事の画面（docs/ui.md「画面」「操作」）と、表示の攻撃テスト */

const HOSTS: ReadonlySet<string> = new Set(["cert.example.com", "labs.example.com"]);
const XSS = `<script>alert(1)</script><img src=x onerror=alert(2)>`;

function incident(over: Partial<IncidentResponse> = {}): IncidentResponse {
  return {
    date: "2026-12-24",
    key: "cve:CVE-2099-0001",
    section: "today",
    title: "架空の注意喚起 (CVE-2099-0001)",
    cveIds: ["CVE-2099-0001"],
    reasons: ["kev_new"],
    official: true,
    research: true,
    articles: [
      { title: "架空の注意喚起", url: "https://cert.example.com/1", source: "Test CERT", tier: "official", publishedAt: "2026-12-23T01:00:00.000Z" },
      { title: "javascript: の原文", url: "javascript:alert(1)", source: "Test Labs", tier: "research", publishedAt: "2026-12-23T02:00:00.000Z" },
    ],
    facts: {
      kev: [{ cveId: "CVE-2099-0001", vendor: "Example Corp", product: "Example Mail Server", name: "架空の脆弱性", dateAdded: "2026-12-23", dueDate: "2027-01-13", ransomware: "Known" }],
      epss: [{ cveId: "CVE-2099-0001", epss: 0.123, percentile: 0.95, date: "2026-12-23" }],
    },
    timeline: [{ at: "2026-12-23", kind: "kev_added", label: "Added to CISA KEV", text: "CVE-2099-0001" }],
    explanation: null,
    answer: null,
    ...over,
  };
}

function explanation(over: Partial<ExplanationView> = {}): ExplanationView {
  const cite = [{ source: "Test CERT", url: "https://cert.example.com/1" }];
  return {
    conclusions: [
      { text: `結論1 ${XSS}`, citations: cite },
      { text: "結論2", citations: [{ source: "悪いリンク", url: "javascript:alert(1)" }] },
      { text: "結論3", citations: [{ source: "CISA KEV", url: null }] },
    ],
    levels: { basics: [{ text: "やさしい解説", citations: cite }], exam: [{ text: "試験の解説", citations: cite }], field: [{ text: "現場の解説", citations: cite }] },
    analogies: ["たとえ話"],
    terms: [
      { term: "脆弱性", description: "弱点のこと。", inDictionary: true },
      { term: "辞典にない & 用語", description: "説明。", inDictionary: false },
    ],
    changes: [{ text: "変わったこと", citations: cite }],
    defender: [{ text: "守る側の見方", citations: cite }],
    ...over,
  };
}

describe("解説がないとき", () => {
  it("Explanation unavailable と、事実、時間軸、原文へのリンクだけを出す", () => {
    const root = renderArticle(incident(), { depth: "basics", allowedHosts: HOSTS });
    expect(root.querySelector(".unavailable")?.textContent).toBe(UNAVAILABLE);
    expect(root.querySelector(".depth-tabs")).toBeNull();
    expect([...root.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Facts", "Timeline", "Sources"]);
    expect(root.querySelector(".facts")?.textContent).toContain("12.3% chance of exploitation in 30 days");
  });

  it("原文へのリンクは許可リストのホストの https: だけ。javascript: はリンクにしない（攻撃テスト）", () => {
    const root = renderArticle(incident(), { depth: "basics", allowedHosts: HOSTS });
    const links = [...root.querySelectorAll(".sources a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://cert.example.com/1"]);
    expect(links[0]?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("公式も研究もない事件には No official confirmation yet を出す", () => {
    const root = renderArticle(incident({ official: false, research: false }), { depth: "basics", allowedHosts: HOSTS });
    expect(root.querySelector(".unconfirmed")?.textContent).toBe("No official confirmation yet");
  });
});

describe("解説があるとき", () => {
  it("docs/ui.md の順に並ぶ", () => {
    const root = renderArticle(incident({ explanation: explanation() }), { depth: "basics", allowedHosts: HOSTS });
    expect([...root.querySelectorAll("h3")].map((h) => h.textContent)).toEqual([
      "Conclusions",
      "Explanation",
      "Terms",
      "Facts",
      "Timeline",
      "What changed",
      "Defender's view",
      "Sources",
    ]);
    expect(root.querySelectorAll(".conclusions li")).toHaveLength(3);
  });

  it("AI の出力にタグがあっても、文字として出る（攻撃テスト）", () => {
    const root = renderArticle(incident({ title: XSS, explanation: explanation() }), { depth: "basics", allowedHosts: HOSTS });
    expect(root.querySelector("script, img")).toBeNull();
    expect(root.querySelector(".article-title")?.textContent).toBe(XSS);
    expect(root.querySelector(".conclusions li span")?.textContent).toBe(`結論1 ${XSS}`);
  });

  it("出典のリンクも許可リストを通す。KEV など URL のない出典は文字だけ", () => {
    const root = renderArticle(incident({ explanation: explanation() }), { depth: "basics", allowedHosts: HOSTS });
    const cites = [...root.querySelectorAll(".conclusions .citation")];
    expect(cites.map((c) => [c.tagName, c.textContent])).toEqual([
      ["A", "Test CERT"],
      ["SPAN", "悪いリンク"],
      ["SPAN", "CISA KEV"],
    ]);
  });

  it("用語の検索リンクは、辞典にある用語だけ。宛先は固定で、用語を encodeURIComponent で渡す", () => {
    const root = renderArticle(incident({ explanation: explanation() }), { depth: "basics", allowedHosts: HOSTS });
    const hrefs = [...root.querySelectorAll(".terms a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual([`https://www.google.com/search?q=${encodeURIComponent("脆弱性")}`, `https://claude.ai/new?q=${encodeURIComponent("脆弱性")}`]);
    for (const a of root.querySelectorAll(".terms a")) expect(a.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("解説の深さを切り替える。選ばれたタブに aria-selected が付き、ほかの段階は隠れる", () => {
    const root = renderArticle(incident({ explanation: explanation() }), { depth: "exam", allowedHosts: HOSTS });
    const selected = () => [...root.querySelectorAll("[role=tab]")].filter((t) => t.getAttribute("aria-selected") === "true").map((t) => t.id);
    const visible = () => [...root.querySelectorAll<HTMLElement>("[role=tabpanel]")].filter((p) => !p.hidden).map((p) => p.id);
    expect(selected()).toEqual(["tab-exam"]);
    expect(visible()).toEqual(["panel-exam"]);
    setDepth(root, "field");
    expect(selected()).toEqual(["tab-field"]);
    expect(visible()).toEqual(["panel-field"]);
  });

  it("タブを押すと、深さを覚えるための関数が呼ばれる", () => {
    const chosen: string[] = [];
    const root = renderArticle(incident({ explanation: explanation() }), { depth: "basics", allowedHosts: HOSTS, onDepth: (d) => chosen.push(d) });
    root.querySelector<HTMLButtonElement>("#tab-field")?.click();
    expect(chosen).toEqual(["field"]);
  });
});

describe("キーボード", () => {
  function handlers(log: string[]): KeyHandlers {
    return { next: () => log.push("next"), prev: () => log.push("prev"), depth: (d) => log.push(d), openSource: () => log.push("open") };
  }

  it("j k 1 2 3 o が効く", () => {
    const log: string[] = [];
    for (const key of ["j", "k", "1", "2", "3", "o"]) handleKey(new KeyboardEvent("keydown", { key }), handlers(log));
    expect(log).toEqual(["next", "prev", "basics", "exam", "field", "open"]);
  });

  it("入力中は効かない", () => {
    const log: string[] = [];
    const textarea = document.createElement("textarea");
    document.body.append(textarea);
    const e = new KeyboardEvent("keydown", { key: "j", bubbles: true });
    textarea.addEventListener("keydown", (ev) => handleKey(ev, handlers(log)));
    textarea.dispatchEvent(e);
    expect(log).toEqual([]);
    textarea.remove();
  });
});

describe("parseRoute", () => {
  it.each([
    ["#/", { view: "list" }],
    ["#/coverage", { view: "coverage" }],
    ["#/i/2026-12-24/cve%3ACVE-2099-0001", { view: "article", date: "2026-12-24", key: "cve:CVE-2099-0001" }],
    ["#/i/2026-12-24/javascript%3Aalert(1)", { view: "list" }],
    ["#/i/../item%3A1", { view: "list" }],
    ["#/i/2026-12-24/%E0%A4%A", { view: "list" }],
  ])("%s", (hash, expected) => {
    expect(parseRoute(hash)).toEqual(expected);
  });
});
