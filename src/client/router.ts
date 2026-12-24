import { DATE_PATTERN, INCIDENT_KEY_PATTERN } from "../shared/api";

/**
 * URL のハッシュで、どの画面を出すかを決める。
 *   #/                     一覧
 *   #/i/<日付>/<事件の ID>  一覧と記事（狭い画面では記事だけ）
 *   #/coverage             Coverage
 *
 * ハッシュは誰でも書き換えられるので、形を確かめる。形の違うものは一覧として扱う。
 */

export type Route = { view: "list" } | { view: "article"; date: string; key: string } | { view: "coverage" };

export function parseRoute(hash: string): Route {
  if (hash === "#/coverage") return { view: "coverage" };
  const m = /^#\/i\/([^/]+)\/([^/]+)$/.exec(hash);
  if (m === null) return { view: "list" };
  let key: string;
  try {
    key = decodeURIComponent(m[2] ?? "");
  } catch {
    return { view: "list" };
  }
  const date = m[1] ?? "";
  if (!DATE_PATTERN.test(date) || !INCIDENT_KEY_PATTERN.test(key)) return { view: "list" };
  return { view: "article", date, key };
}

/** 記事の画面のハッシュ。事件の ID は : を含むので、エンコードして入れる */
export function articleHash(date: string, key: string): string {
  return `#/i/${date}/${encodeURIComponent(key)}`;
}
