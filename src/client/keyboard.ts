import type { Depth } from "./state";

/**
 * キーボードの操作（docs/ui.md「操作」）。
 *   j / k   次の記事 / 前の記事
 *   1 2 3   解説の深さ（Basics、Exam、Field）
 *   o       原文を開く
 * 入力欄に書いているときと、Ctrl などを押しているときは効かない。
 */

export type KeyHandlers = {
  next: () => void;
  prev: () => void;
  depth: (d: Depth) => void;
  openSource: () => void;
};

const DEPTH_KEYS: Readonly<Record<string, Depth>> = { "1": "basics", "2": "exam", "3": "field" };

/** 入力中か。input、textarea、select、編集できる要素の中では、文字の入力を優先する */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target.isContentEditable;
}

export function handleKey(e: KeyboardEvent, h: KeyHandlers): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return false;
  const depth = DEPTH_KEYS[e.key];
  if (depth !== undefined) h.depth(depth);
  else if (e.key === "j") h.next();
  else if (e.key === "k") h.prev();
  else if (e.key === "o") h.openSource();
  else return false;
  return true;
}

export function installKeyboard(h: KeyHandlers): void {
  document.addEventListener("keydown", (e) => {
    if (handleKey(e, h)) e.preventDefault();
  });
}
