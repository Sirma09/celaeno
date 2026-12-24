/**
 * CVE 番号を見つける、形を確かめる。
 * CVE 番号の形は「CVE-年4桁-4桁以上」。7桁までに限る（それより長いものは実在しない）。
 */

/** 1つの CVE 番号の形。前後に英数字が続くもの（XCVE-… や …-12345678）は CVE 番号とみなさない */
const CVE_IN_TEXT = /(?<![A-Za-z0-9])CVE-(\d{4})-(\d{4,7})(?![0-9])/gi;

/** 1件の見出しから取り出す CVE 番号の上限。まとめ記事などで事件が大きくなりすぎないように */
export const MAX_CVES_PER_TEXT = 20;

/** CVE 番号の形として正しいか（大文字だけを認める） */
export function isCveId(s: string): boolean {
  return /^CVE-\d{4}-\d{4,7}$/.test(s);
}

/**
 * 文字列から CVE 番号を取り出す。大文字にそろえ、重複を除き、辞書順に並べる。
 * 全角の英数字（ＣＶＥ－２０９９…）も、NFKC で半角にしてから探す。
 */
export function extractCves(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.normalize("NFKC").matchAll(CVE_IN_TEXT)) {
    found.add(`CVE-${m[1]}-${m[2]}`);
    if (found.size >= MAX_CVES_PER_TEXT) break;
  }
  return [...found].sort(compareCves);
}

/** CVE 番号を、年、番号の数の順に並べる（文字列の順だと CVE-2099-10000 が CVE-2099-9999 より前になるため） */
export function compareCves(a: string, b: string): number {
  const [, ya = "", na = ""] = a.split("-");
  const [, yb = "", nb = ""] = b.split("-");
  return Number(ya) - Number(yb) || Number(na) - Number(nb) || a.localeCompare(b);
}
