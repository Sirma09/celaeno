/**
 * この端末だけに残す状態（localStorage）。サーバーには送らない。
 *
 * - 既読：朝刊の日付ごとに、開いた Today の事件の ID
 * - 解説の深さ：Basics、Exam、Field のどれか。次の記事と翌日にも引き継ぐ（docs/ui.md「操作」）
 *
 * localStorage の中身も、自分で書いたものとはいえ壊れていることがあるので、形を確かめてから使う。
 */

export const DEPTHS = ["basics", "exam", "field"] as const;
export type Depth = (typeof DEPTHS)[number];

const DEPTH_KEY = "celaeno.depth";
const readKey = (date: string) => `celaeno.read.${date}`;

/** プライベートブラウズなどで localStorage が使えないときは、覚えないだけにする */
function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadDepth(): Depth {
  const v = storage()?.getItem(DEPTH_KEY);
  return (DEPTHS as readonly string[]).includes(v ?? "") ? (v as Depth) : "basics";
}

export function saveDepth(depth: Depth): void {
  try {
    storage()?.setItem(DEPTH_KEY, depth);
  } catch {
    // 容量がいっぱいなど。覚えられなくても、画面は動く
  }
}

export function loadRead(date: string): Set<string> {
  try {
    const v: unknown = JSON.parse(storage()?.getItem(readKey(date)) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function markRead(date: string, key: string): Set<string> {
  const read = loadRead(date);
  read.add(key);
  try {
    storage()?.setItem(readKey(date), JSON.stringify([...read]));
  } catch {
    // 覚えられなくても、画面は動く
  }
  return read;
}
