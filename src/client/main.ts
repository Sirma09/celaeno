// 画面の入口。
// Vite はビルド時に、CSS の import を <link rel="stylesheet"> に変えて別ファイルとして出力する。
// そのため、HTML の中にスタイルを直接書く必要がなく、CSP の style-src 'self' のままで動く。
import "./style.css";
import { renderHeadline, toHeadlines } from "./headlines";

/**
 * 動作確認用の最小の一覧（PR 3）。/api/items の見出しを、新しい順に並べる。
 * 1件ずつの組み立てと、表示の安全の決まりは headlines.ts にある。
 */
async function main(): Promise<void> {
  const list = document.querySelector<HTMLOListElement>("#headlines");
  const status = document.querySelector<HTMLParagraphElement>("#headlines-status");
  if (list === null || status === null) return;

  try {
    const res = await fetch("/api/items", { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const headlines = toHeadlines(await res.json());

    status.textContent = headlines.length === 0 ? "Nothing worth your time today" : "";
    list.replaceChildren(...headlines.map((h) => renderHeadline(h)));
  } catch {
    status.textContent = "Could not load headlines.";
  }
}

void main();
