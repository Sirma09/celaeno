import { ALLOWED_HOSTS, toAllowedUrl } from "../shared/sources";

/**
 * 動作確認用の最小の一覧（PR 3）の部品。/api/items の見出しを、1件ずつ <li> にする。
 *
 * docs/security.md「3. 表示」を守る。
 * - 外から来た文字（見出し、情報源名）は textContent で入れる。innerHTML は使わない
 * - リンクにするのは、https: で許可リストのホストの URL だけ（toAllowedUrl）。それ以外は文字だけにする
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
  const li = document.createElement("li");

  // 見出し。リンクにしてよい URL のときだけ <a> にし、それ以外は <span> にする
  const href = toAllowedUrl(h.url, allowedHosts);
  let title: HTMLElement;
  if (href === null) {
    title = document.createElement("span");
  } else {
    const a = document.createElement("a");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    title = a;
  }
  title.className = "title";
  title.textContent = h.title;

  // 情報源名と日付
  const meta = document.createElement("p");
  meta.className = "meta";
  const source = document.createElement("span");
  source.textContent = h.source;
  const time = document.createElement("time");
  time.dateTime = h.publishedAt;
  time.textContent = formatDate(h.publishedAt);
  meta.append(source, " · ", time);

  li.append(title, meta);
  return li;
}

/** "Dec 16" の形。日付は日本時間で数える */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "Asia/Tokyo" }).format(d);
}
