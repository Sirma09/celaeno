/**
 * AI に渡す前の無害化（docs/security.md「2. AIによる解説」の「見えない文字で命令を隠す」）。
 *
 * 1. htmlToText：HTML を文字だけにする。コメント、script、style などは中身ごと消す
 * 2. normalizeText：NFKC でそろえ、見えない文字と双方向制御文字を消し、空白を1つにまとめる
 *
 * 根拠の引用の照合（checks.ts）も、同じ normalizeText を通してから比べる。
 * そのため、AI に渡した文字と、照合に使う文字は、必ず同じ形になる。
 *
 * これは HTML を「安全に表示する」ための処理ではない。ここで作った文字は画面に出さず、AI に渡すだけ。
 */

/** 中身ごと消す要素。閉じていなければ、最後まで消す */
const DROP_ELEMENTS = ["script", "style", "template", "noscript", "iframe", "object", "svg", "math", "head", "title", "textarea", "select"];

export function htmlToText(html: string): string {
  let s = html;
  // HTML コメント。閉じていなければ、最後まで消す（隠した命令を AI に渡さない）
  s = s.replace(/<!--[\s\S]*?(?:-->|$)/g, " ");
  // CDATA や <!DOCTYPE>、<?xml?> などの宣言
  s = s.replace(/<![\s\S]*?(?:>|$)/g, " ").replace(/<\?[\s\S]*?(?:\?>|$)/g, " ");
  for (const name of DROP_ELEMENTS) {
    s = s.replace(new RegExp(`<${name}\\b[\\s\\S]*?(?:</${name}\\s*>|$)`, "gi"), " ");
  }
  // 残りのタグを空白にする。閉じていないタグ（"<a href=" で終わるもの）も消す
  s = s.replace(/<\/?[A-Za-z][^>]*(?:>|$)/g, " ");
  return normalizeText(decodeEntities(s));
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** よく使う文字参照だけを戻す。知らない名前は、そのまま文字として残す */
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, body: string) => {
    if (body.startsWith("#")) {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      // 範囲外とサロゲートは使わない
      if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return " ";
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/**
 * 見えない文字の一覧。
 * - \p{Cf}：書式の文字。ゼロ幅スペース（U+200B）、ZWJ、双方向制御（U+202A〜202E、U+2066〜2069）、
 *   BOM（U+FEFF）、ソフトハイフン（U+00AD）、タグ文字（U+E0000〜E007F）など
 * - \p{Co}、\p{Cn}：私用の文字と、まだ割り当てのない文字
 * - 異体字セレクタ（U+FE00〜FE0F、U+E0100〜E01EF）、結合書記素ジョイナ（U+034F）
 * - 空白に見える文字：ハングルのフィラー（U+115F、U+1160、U+3164、U+FFA0）、点字の空白（U+2800）
 */
const INVISIBLE = /[\p{Cf}\p{Co}\p{Cn}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}\u034F\u115F\u1160\u3164\uFFA0\u2800]/gu;

export function normalizeText(input: string): string {
  return input
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    // 制御文字（改行やタブを含む）は空白にする
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 長さの上限で切る。サロゲートペアの途中で切らない */
export function truncate(s: string, max: number): string {
  const chars = [...s];
  return chars.length <= max ? s : chars.slice(0, max).join("");
}
