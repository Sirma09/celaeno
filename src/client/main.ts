// 画面の入口。
// Vite はビルド時に、CSS の import を <link rel="stylesheet"> に変えて別ファイルとして出力する。
// そのため、HTML の中にスタイルを直接書く必要がなく、CSP の style-src 'self' のままで動く。
// 書体も同じ。@fontsource の CSS と woff2 は dist/assets/ に入り、自分のドメインから配る（font-src 'self'）。
import "@fontsource/geist/300.css";
import "@fontsource/geist/400.css";
import "@fontsource/shippori-mincho/600.css";
import "@fontsource/ibm-plex-sans-jp/400.css";
import "@fontsource/ibm-plex-mono/400.css";
import "./style.css";
import type { IncidentResponse, TodayResponse } from "../shared/api";
import { getJson, isCoverageResponse, isIncidentResponse, isTodayResponse, putAnswer } from "./api";
import { el } from "./dom";
import { installKeyboard } from "./keyboard";
import { articleHash, parseRoute, type Route } from "./router";
import { loadDepth, loadRead, markRead, saveDepth, type Depth } from "./state";
import { renderAnswer } from "./views/answer";
import { renderArticle, setDepth } from "./views/article";
import { renderCoverage } from "./views/coverage";
import { renderList } from "./views/list";

/**
 * 画面全体の動き。URL のハッシュ（router.ts）で、どの画面を出すかを決める。
 * 広い画面（900px 以上）では一覧と記事を横に並べ、狭い画面では一覧から記事へ移る（style.css）。
 */

const app = document.querySelector<HTMLElement>("#app");
const listPane = document.querySelector<HTMLElement>("#list-pane");
const articlePane = document.querySelector<HTMLElement>("#article-pane");
const coveragePane = document.querySelector<HTMLElement>("#coverage-pane");

let today: TodayResponse | null = null;
const incidents = new Map<string, IncidentResponse>();
let depth: Depth = loadDepth();
let route: Route = parseRoute(location.hash);

function renderListPane(): void {
  if (listPane === null) return;
  if (today === null) return;
  const selectedKey = route.view === "article" ? route.key : null;
  const read = today.edition === null ? new Set<string>() : loadRead(today.edition.date);
  listPane.replaceChildren(renderList({ data: today, read, selectedKey }));
}

async function showArticle(date: string, key: string): Promise<void> {
  if (articlePane === null) return;
  const cacheKey = `${date}/${key}`;
  let inc = incidents.get(cacheKey);
  if (inc === undefined) {
    articlePane.replaceChildren(el("p", { className: "status", attrs: { role: "status" } }, "Loading"));
    try {
      inc = await getJson(`/api/incidents/${date}/${encodeURIComponent(key)}`, isIncidentResponse);
    } catch {
      articlePane.replaceChildren(el("p", { className: "status", attrs: { role: "status" } }, "Could not load this story."));
      return;
    }
    incidents.set(cacheKey, inc);
  }
  // 読み込みの間に、別の記事へ移っていたら何もしない
  if (route.view !== "article" || route.key !== key || route.date !== date) return;

  // 自分の言葉で書く欄は Today の事件だけ（Also today には解説も書く欄もない）
  const current = inc;
  const footer =
    inc.section === "today"
      ? [
          renderAnswer({
            answer: inc.answer,
            save: (body) => putAnswer(date, key, body),
            // 読み込んだ記事の控えも書き換える。ほかの記事へ移って戻ったときに、古い解答を出さない
            onSaved: (answer) => {
              current.answer = answer;
            },
          }),
        ]
      : [];
  articlePane.replaceChildren(
    renderArticle(inc, {
      depth,
      onDepth: (d) => {
        depth = d;
        saveDepth(d);
      },
      footer,
    }),
  );
  articlePane.querySelector<HTMLElement>("#article-title")?.focus();

  // Today の事件を開いたら既読にする（Also today は進み具合に数えない）
  if (inc.section === "today" && today?.edition?.date === date) {
    markRead(date, key);
    renderListPane();
  }
}

/** Coverage。開くたびに読み直す（解答を書いた直後にも、新しい状態を出すため） */
async function showCoverage(): Promise<void> {
  if (coveragePane === null) return;
  coveragePane.replaceChildren(el("p", { className: "status", attrs: { role: "status" } }, "Loading"));
  try {
    const data = await getJson("/api/coverage", isCoverageResponse);
    if (route.view !== "coverage") return;
    coveragePane.replaceChildren(renderCoverage(data));
    coveragePane.querySelector<HTMLElement>("#coverage-title")?.focus();
  } catch {
    coveragePane.replaceChildren(el("p", { className: "status", attrs: { role: "status" } }, "Could not load coverage."));
  }
}

async function render(): Promise<void> {
  route = parseRoute(location.hash);
  if (app !== null) app.dataset.view = route.view;
  renderListPane();
  if (route.view === "article") await showArticle(route.date, route.key);
  else articlePane?.replaceChildren();
  if (route.view === "coverage") await showCoverage();
  else coveragePane?.replaceChildren();
}

/** j / k：Today の中で、次 / 前の事件へ移る */
function move(step: 1 | -1): void {
  if (today?.edition == null || today.today.length === 0) return;
  const keys = today.today.map((t) => t.key);
  const current = route.view === "article" ? keys.indexOf(route.key) : -1;
  const next = current === -1 ? (step === 1 ? 0 : keys.length - 1) : current + step;
  const key = keys[next];
  if (key !== undefined) location.hash = articleHash(today.edition.date, key);
}

async function main(): Promise<void> {
  if (listPane === null || articlePane === null) return;
  listPane.replaceChildren(el("p", { className: "status", attrs: { role: "status" } }, "Loading"));
  try {
    today = await getJson("/api/today", isTodayResponse);
  } catch {
    listPane.replaceChildren(el("p", { className: "status", attrs: { role: "status" } }, "Could not load today's stories."));
    return;
  }

  window.addEventListener("hashchange", () => void render());
  installKeyboard({
    next: () => move(1),
    prev: () => move(-1),
    depth: (d) => {
      depth = d;
      saveDepth(d);
      setDepth(articlePane, d);
    },
    // 原文の最初のリンク（許可リストを通ったもの）を開く。新しいタブで、noopener noreferrer
    openSource: () => articlePane.querySelector<HTMLAnchorElement>(".sources a")?.click(),
  });
  await render();
}

void main();
