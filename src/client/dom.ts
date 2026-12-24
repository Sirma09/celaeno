import { ALLOWED_HOSTS, toAllowedUrl } from "../shared/sources";

/**
 * 画面の部品を作る小さな道具（docs/security.md「3. 表示」）。
 *
 * - 文字は、必ず Text ノード（textContent と同じ）として入れる。innerHTML などは使わない
 * - 属性は、このアプリのコードに書いた決まった名前と値にだけ使う。外から来た URL は safeLink を通す
 */

type Child = Node | string;
type Props = { className?: string; attrs?: Readonly<Record<string, string>> };

/** 外から来た値を入れてはいけない属性。ここで止めて、うっかり使ったことに気づけるようにする */
const FORBIDDEN_ATTRIBUTE = /^(?:on|href$|src$|srcdoc$|style$|formaction$)/i;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className !== undefined) node.className = props.className;
  for (const [name, value] of Object.entries(props.attrs ?? {})) {
    if (FORBIDDEN_ATTRIBUTE.test(name)) throw new Error(`el() で ${name} は設定できない`);
    node.setAttribute(name, value);
  }
  // append に文字列を渡すと Text ノードになる。HTML として解釈されない
  node.append(...children);
  return node;
}

/**
 * 外のページへのリンク。https: で許可リストのホストの URL だけを <a> にし、それ以外は <span>（文字だけ）にする。
 * リンクは新しいタブで開き、noopener noreferrer を付ける。
 *
 * @param allowedHosts 本番では常に ALLOWED_HOSTS。テストでは example.com などの予約済みのホストを渡す
 */
export function safeLink(text: string, url: string | null, className: string, allowedHosts: ReadonlySet<string> = ALLOWED_HOSTS): HTMLElement {
  const href = url === null ? null : toAllowedUrl(url, allowedHosts);
  if (href === null) return el("span", { className }, text);
  const a = el("a", { className, attrs: { target: "_blank", rel: "noopener noreferrer" } }, text);
  a.href = href;
  return a;
}

/** このアプリの中の画面へのリンク（#/ で始まる）。hash はこのアプリのコードが作ったものだけを渡す */
export function internalLink(hash: string, className: string, ...children: Child[]): HTMLAnchorElement {
  if (!hash.startsWith("#/")) throw new Error("internalLink には #/ で始まる値だけを渡す");
  const a = el("a", { className }, ...children);
  a.href = hash;
  return a;
}

/**
 * 検索へのリンク（docs/security.md「3. 表示」）。宛先は固定で、渡すのは概念辞典の用語だけ。
 * 利用者の解答や記事の文は送らない。
 */
export const SEARCH_DESTINATIONS = {
  google: "https://www.google.com/search?q=",
  ai: "https://claude.ai/new?q=",
} as const;

export function searchLink(label: string, destination: keyof typeof SEARCH_DESTINATIONS, term: string): HTMLAnchorElement {
  const a = el("a", { className: "search-link", attrs: { target: "_blank", rel: "noopener noreferrer" } }, label);
  a.href = SEARCH_DESTINATIONS[destination] + encodeURIComponent(term);
  return a;
}
