import { ALLOWED_HOSTS } from "../shared/sources";
import { el, safeLink } from "./dom";
import { formatDay } from "./format";

/**
 * 見出しとリンクだけの1行（PR 3 の最小の一覧で作り、PR 4 から Also today の行に使う）。
 *
 * docs/security.md「3. 表示」を守る。
 * - 外から来た文字（見出し、情報源名）は textContent で入れる。innerHTML は使わない
 * - リンクにするのは、https: で許可リストのホストの URL だけ（dom.ts の safeLink）。それ以外は文字だけにする
 * - リンクは新しいタブで開き、noopener noreferrer を付ける
 *
 * テストは test/client/headlines.test.ts（jsdom の環境で動かす）。
 */

export type Headline = { source: string; title: string; url: string; publishedAt: string };

/** API の応答も、形を確かめてから使う。形の違う項目は捨てる */
export function toHeadlines(data: unknown): Headline[] {
  if (typeof data !== "object" || data === null || !("items" in data) || !Array.isArray(data.items)) return [];
  return data.items.filter(
    (i: unknown): i is Headline =>
      typeof i === "object" &&
      i !== null &&
      "source" in i && typeof i.source === "string" &&
      "title" in i && typeof i.title === "string" &&
      "url" in i && typeof i.url === "string" &&
      "publishedAt" in i && typeof i.publishedAt === "string",
  );
}

/**
 * 見出し1件を <li> にする。
 * @param allowedHosts 本番では常に ALLOWED_HOSTS。テストでは example.com などの予約済みのホストを渡す
 */
export function renderHeadline(h: Headline, allowedHosts: ReadonlySet<string> = ALLOWED_HOSTS): HTMLLIElement {
  // 見出し。リンクにしてよい URL のときだけ <a> にし、それ以外は <span> にする
  const title = safeLink(h.title, h.url, "title", allowedHosts);

  // 情報源名と日付。日付がないとき（KEV だけの事件）は情報源名だけ
  const meta = el("p", { className: "meta" }, el("span", {}, h.source));
  const day = formatDate(h.publishedAt);
  if (day !== "") {
    const time = el("time", {}, day);
    time.dateTime = h.publishedAt;
    meta.append(" · ", time);
  }

  return el("li", {}, title, meta);
}

/** "Dec 16" の形。日付は日本時間で数える */
export function formatDate(iso: string): string {
  return formatDay(iso);
}
