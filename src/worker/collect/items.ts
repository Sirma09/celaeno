import { ALLOWED_HOSTS, toAllowedUrl } from "../../shared/sources";
import type { RawFeedItem } from "./feed";

/**
 * フィードから取り出した値を検査し、保存してよい形にする（docs/security.md「1. 収集」の「壊れた項目」）。
 * 1件が壊れていても、その1件を捨てるだけで、ほかの記事は保存する。
 */

/** 見出しの長さの上限（文字数）。これより長いものは壊れているとみなして捨てる */
export const MAX_TITLE_LENGTH = 300;

/** URL の長さの上限（文字数）。正規化の前と後の両方で調べる */
export const MAX_URL_LENGTH = 2048;

/** 1つのフィードから保存する記事の上限。D1 への書き込み量を抑えるため。超えた分は捨てる（docs/design.md「情報源」） */
export const MAX_ITEMS_PER_FEED = 200;

/** 未来の日付をどこまで認めるか。時差や時計のずれのぶんだけ余裕をみる */
const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;

/** これより古い日付は、壊れているとみなす */
const OLDEST_ACCEPTED = Date.UTC(2000, 0, 1);

/** 検査に通った記事。D1 の items 表にこの形で入る */
export type FeedItem = {
  title: string;
  url: string;
  /** ISO 8601（UTC）。文字列の順に並べると、日付の順になる */
  publishedAt: string;
  /** フィードの要約（まだ HTML のまま。items 表には入れない）。ないときは項目を付けない */
  summary?: string;
};

export type ValidationResult = {
  items: FeedItem[];
  /** 形が壊れていて捨てた件数 */
  rejected: number;
  /** 著者欄が「Sponsored by」で始まるので除いた件数（docs/design.md「情報源」） */
  sponsored: number;
  /** 同じフィードに同じ URL が2回以上あったので、まとめた件数（先に出たほうを残す） */
  duplicates: number;
};

/**
 * @param allowedHosts 記事の URL として認めるホスト。本番では ALLOWED_HOSTS
 */
export function validateFeedItems(raw: RawFeedItem[], now: Date, allowedHosts: ReadonlySet<string> = ALLOWED_HOSTS): ValidationResult {
  const result: ValidationResult = { items: [], rejected: 0, sponsored: 0, duplicates: 0 };
  const seen = new Set<string>();

  for (const r of raw.slice(0, MAX_ITEMS_PER_FEED)) {
    if (isSponsored(r.author)) {
      result.sponsored++;
      continue;
    }
    const title = cleanTitle(r.title);
    const url = r.link.trim();
    const publishedAt = toIsoDate(r.published, now);

    const allowedUrl = toCheckedUrl(url, allowedHosts);
    if (title === null || allowedUrl === null || publishedAt === null) {
      result.rejected++;
      continue;
    }
    // 同じ URL は1件にまとめる。1回の保存の中で同じ行を2回書くと、どちらの見出しが残るかが読みにくくなるため
    if (seen.has(allowedUrl)) {
      result.duplicates++;
      continue;
    }
    seen.add(allowedUrl);
    result.items.push({ title, url: allowedUrl, publishedAt, ...(r.summary === undefined ? {} : { summary: r.summary }) });
  }
  // 上限を超えた分も、捨てた件数に数える
  result.rejected += Math.max(0, raw.length - MAX_ITEMS_PER_FEED);
  return result;
}

/**
 * 記事の URL を検査する。長さは、正規化の前と後の両方で調べる。
 * 正規化で長くなることがあるため（日本語などは %E3%81%82 のように1文字が9文字になる）。
 */
function toCheckedUrl(url: string, allowedHosts: ReadonlySet<string>): string | null {
  if (url.length > MAX_URL_LENGTH) return null;
  const normalized = toAllowedUrl(url, allowedHosts);
  if (normalized === null || normalized.length > MAX_URL_LENGTH) return null;
  return normalized;
}

/** 著者欄が「Sponsored by」で始まるか。前後の空白と大文字小文字は区別しない */
export function isSponsored(author: string): boolean {
  return author.trim().toLowerCase().startsWith("sponsored by");
}

/**
 * 見出しを整える。空、または長すぎるときは null。
 * - 制御文字（改行やタブを含む）を空白に置き換え、連続する空白を1つにする
 * - HTML のタグは取り除かない。画面では textContent で入れるので、タグは文字として表示される
 */
export function cleanTitle(input: string): string | null {
  // \p{Cc} は制御文字（U+0000〜U+001F、U+007F〜U+009F）
  const title = input.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim();
  if (title.length === 0 || title.length > MAX_TITLE_LENGTH) return null;
  return title;
}

/**
 * 日付の文字列を ISO 8601（UTC）にする。読めない、実在しない、未来すぎる、古すぎるときは null。
 * 読める書き方は2つだけ。
 * - RSS 2.0 の pubDate（"Sun, 20 Dec 2026 09:00:00 +0900"）
 * - RSS 1.0 や Atom の日付（"2026-12-20T09:00:00+09:00"）
 */
export function toIsoDate(input: string, now: Date): string | null {
  const s = input.trim();
  if (s.length === 0 || s.length > 64) return null;
  // Date.parse は 2026-02-30 を 3月2日に繰り越して受け付けてしまうので、先に暦を確かめる
  if (!hasRealCalendarDate(s)) return null;
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) return null;
  if (ms > now.getTime() + FUTURE_TOLERANCE_MS) return null;
  if (ms < OLDEST_ACCEPTED) return null;
  return new Date(ms).toISOString();
}

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/**
 * 文字列に書かれた年月日が、暦に実在するか（2026-02-30 や 31 Apr を通さない）。
 * 2つの書き方のどちらでもないときも false。
 */
export function hasRealCalendarDate(s: string): boolean {
  // "2026-12-20T09:00:00+09:00" の形
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return isRealDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  // "Sun, 20 Dec 2026 09:00:00 +0900" の形（曜日は省略できる）
  const rfc = /^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s/.exec(s);
  if (rfc) {
    const month = MONTHS[(rfc[2] ?? "").toLowerCase()];
    return month !== undefined && isRealDate(Number(rfc[3]), month, Number(rfc[1]));
  }
  return false;
}

/** 年、月（1〜12）、日の組み合わせが実在するか。Date.UTC は範囲外を繰り越すので、戻して比べる */
function isRealDate(year: number, month: number, day: number): boolean {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}
