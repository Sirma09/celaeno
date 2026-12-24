import type { SourceDocument } from "./documents";
import { normalizeText } from "./sanitize";
import { allClaims, type GeneratedExplanation } from "./schema";

/**
 * 解説の検査のうち、プログラムで行うもの（docs/security.md「解説の検査」の 2〜4 と、URL の禁止）。
 * 1（形と文字数）は schema.ts、5（別の AI による判定）は judge.ts。
 *
 * どれも「迷ったら出さない」。少しでも合わなければ不合格にする。
 */

export type CheckFailure =
  | "url" // 出力に URL がある
  | "source" // 2. 出典の ID が、渡した資料にない
  | "quote" // 3. 根拠の引用が、資料にそのまま存在しない
  | "facts"; // 4. CVE 番号、日付、数値が、資料にない

/**
 * URL らしいもの。スキーム（https:// など）、www.、javascript: などと、よくあるトップレベルドメインで終わる名前。
 * ドメインは小文字だけを見る（ASP.NET のような製品名を誤って落とさないため。docs/adr/0011）
 */
const URL_LIKE = [
  /[a-z][a-z0-9+.-]*:\/\//i,
  /\bwww\./i,
  /\b(?:javascript|data|vbscript|file|mailto):/i,
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|jp|info|xyz|ru|cn|dev|app|gov|edu|co|me|ly|biz|top|site)\b/,
];

export function containsUrl(text: string): boolean {
  const s = text.normalize("NFKC");
  return URL_LIKE.some((re) => re.test(s));
}

/** 出力のすべての文字（主張、引用、たとえ、用語） */
function allStrings(e: GeneratedExplanation): string[] {
  return [
    ...allClaims(e).flatMap(({ claim }) => [claim.text, claim.quote]),
    ...e.analogies,
    ...e.terms.flatMap((t) => [t.term, t.description]),
  ];
}

/** 検査の 4 の対象：たとえと引用を除く、画面に出る文字 */
function factCheckedStrings(e: GeneratedExplanation): string[] {
  return [...allClaims(e).map(({ claim }) => claim.text), ...e.terms.flatMap((t) => [t.term, t.description])];
}

/** 2〜4 と URL の禁止を、この順に確かめる。不合格なら理由を、合格なら null を返す */
export function checkGrounding(e: GeneratedExplanation, docs: readonly SourceDocument[]): CheckFailure | null {
  if (allStrings(e).some(containsUrl)) return "url";

  const byId = new Map(docs.map((d) => [d.id, d]));
  for (const { claim } of allClaims(e)) {
    // 2. 主張ごとに、出典の ID と根拠の引用がある
    const doc = byId.get(claim.sourceId);
    if (doc === undefined) return "source";
    // 3. 根拠の引用が、その資料にそのまま存在する（同じ形にそろえてから、部分文字列として探す）
    const quote = normalizeText(claim.quote);
    if (quote === "" || !doc.text.includes(quote)) return "quote";
  }

  // 4. CVE 番号、日付、数値が、渡した資料（記事の原文、KEV、EPSS）にある
  const corpus = factsOf(docs.map((d) => d.text).join(" "));
  for (const text of factCheckedStrings(e)) {
    const facts = factsOf(text, { removeDatesBeforeNumbers: true });
    if (!isSubset(facts.cves, corpus.cves) || !isSubset(facts.dates, corpus.dates) || !isSubset(facts.numbers, corpus.numbers)) return "facts";
  }
  return null;
}

// ---------- CVE 番号、日付、数値の取り出し ----------

const CVE = /CVE-(\d{4})-(\d{4,7})(?!\d)/gi;

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const EN_MONTH = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";

type DateKind = "full" | "ym" | "md";
type DatePattern = { re: RegExp; kind: DateKind; parts: (m: RegExpExecArray) => [number, number, number] };

const monthOf = (name: string | undefined) => MONTHS[(name ?? "").slice(0, 3).toLowerCase()] ?? 0;

/** 上から順に探す。見つけた部分は空白に置き換えて、下の形で二重に数えない */
const DATE_PATTERNS: readonly DatePattern[] = [
  { re: /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g, kind: "full", parts: (m) => [+m[1]!, +m[2]!, +m[3]!] },
  { re: /(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/g, kind: "full", parts: (m) => [+m[1]!, +m[2]!, +m[3]!] },
  { re: new RegExp(`\\b${EN_MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi"), kind: "full", parts: (m) => [+m[3]!, monthOf(m[1]), +m[2]!] },
  { re: new RegExp(`\\b(\\d{1,2})\\s+${EN_MONTH}\\.?,?\\s+(\\d{4})\\b`, "gi"), kind: "full", parts: (m) => [+m[3]!, monthOf(m[2]), +m[1]!] },
  { re: /(\d{4})年\s*(\d{1,2})月/g, kind: "ym", parts: (m) => [+m[1]!, +m[2]!, 1] },
  { re: new RegExp(`\\b${EN_MONTH}\\.?\\s+(\\d{4})\\b`, "gi"), kind: "ym", parts: (m) => [+m[2]!, monthOf(m[1]), 1] },
  { re: /(\d{1,2})月\s*(\d{1,2})日/g, kind: "md", parts: (m) => [2000, +m[1]!, +m[2]!] },
  { re: new RegExp(`\\b${EN_MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "gi"), kind: "md", parts: (m) => [2000, monthOf(m[1]), +m[2]!] },
];

export type Facts = { cves: Set<string>; dates: Set<string>; numbers: Set<string> };

/**
 * 文字から、CVE 番号、日付、数値を取り出す。
 * - 日付は「年月日」「年月」「月日」の3つの細かさで表す（2026-12-23、2026-12、--12-23）。
 *   資料の側では、年月日の日付から年月と月日も作る（資料に 2026-12-23 があれば「12月23日」も認める）
 * - 数値は、3桁区切りのカンマを外し、先頭と小数点以下の末尾の 0 を外してそろえる（1,000 → 1000、0.50 → 0.5）
 * - removeDatesBeforeNumbers：出力の側では、日付と CVE 番号の中の数字を、数値として二重に数えない
 *   資料の側では、日付の中の数字（2026 など）も数値として集める（出力が「2026年」とだけ書くこともあるため）
 */
export function factsOf(input: string, options: { removeDatesBeforeNumbers?: boolean } = {}): Facts {
  let s = input.normalize("NFKC");
  const cves = new Set<string>();
  for (const m of s.matchAll(CVE)) cves.add(`CVE-${m[1]}-${m[2]}`);
  s = s.replace(CVE, " ");

  const dates = new Set<string>();
  let withoutDates = s;
  for (const p of DATE_PATTERNS) {
    withoutDates = withoutDates.replace(p.re, (...args: unknown[]) => {
      const m = args.slice(0, -2) as unknown as RegExpExecArray;
      const [y, mo, d] = p.parts(m);
      if (isRealDate(y, mo, d)) {
        const ym = `${y}-${pad(mo)}`;
        const md = `--${pad(mo)}-${pad(d)}`;
        if (p.kind === "full") {
          dates.add(`${ym}-${pad(d)}`);
          if (!options.removeDatesBeforeNumbers) {
            dates.add(ym);
            dates.add(md);
          }
        } else dates.add(p.kind === "ym" ? ym : md);
      }
      return " ";
    });
  }

  const numberSource = options.removeDatesBeforeNumbers ? withoutDates : s;
  const numbers = new Set<string>();
  for (const m of numberSource.replace(/(\d),(?=\d{3}(?!\d))/g, "$1").matchAll(/\d+(?:\.\d+)?/g)) {
    numbers.add(normalizeNumber(m[0]));
  }
  return { cves, dates, numbers };
}

function isSubset(part: ReadonlySet<string>, whole: ReadonlySet<string>): boolean {
  return [...part].every((x) => whole.has(x));
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function isRealDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function normalizeNumber(s: string): string {
  const [int = "", frac = ""] = s.split(".");
  const i = int.replace(/^0+(?=\d)/, "");
  const f = frac.replace(/0+$/, "");
  return f === "" ? i : `${i}.${f}`;
}
