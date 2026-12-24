import { parseXml, XmlElement } from "@rgrove/parse-xml";

/**
 * RSS 1.0（RDF）、RSS 2.0、Atom を読み、記事ごとの「生の値」を取り出す。
 * ここでは形を読むだけで、値が正しいかは items.ts の validateFeedItems で調べる。
 */

/** フィードから取り出したままの値。まだ検査していないので、信用しない */
export type RawFeedItem = {
  title: string;
  link: string;
  published: string;
  author: string;
  /**
   * 本文の要約（RSS の content:encoded か description、Atom の content か summary）。HTML のことがある。
   * ないときは項目そのものを付けない。解説の資料に使う（PR 5。保存の前に src/worker/explain/sanitize.ts で文字だけにする）
   */
  summary?: string;
};

export type FeedParseFailure =
  | "xml_dtd_rejected" // DOCTYPE や ENTITY を含む
  | "parse_error" // XML として壊れている
  | "unknown_format"; // RSS でも Atom でもない

export class FeedParseError extends Error {
  constructor(readonly reason: FeedParseFailure) {
    super(reason);
  }
}

/**
 * 解析の前に、DOCTYPE と ENTITY の宣言を含むものを拒否する（docs/security.md「1. 収集」）。
 *
 * 実体の宣言は、XXE（外部ファイルの読み込み）や Billion Laughs（実体の入れ子で巨大な文字列を作る）に使われる。
 * 普通のフィードには不要なので、見つけたら中身を読まずに捨てる。
 * XML では大文字と決まっているが、念のため大文字小文字を区別せずに探す。
 */
export function rejectDtd(xml: string): void {
  if (/<!DOCTYPE/i.test(xml) || /<!ENTITY/i.test(xml)) {
    throw new FeedParseError("xml_dtd_rejected");
  }
}

export function parseFeed(xml: string): RawFeedItem[] {
  rejectDtd(xml);

  let root: XmlElement | null;
  try {
    root = parseXml(xml, {
      // &nbsp; のように定義されていない名前の参照は、エラーにせず「&nbsp;」という文字のまま残す。
      // 文字として扱うので、展開はされない（parse-xml は独自の実体をそもそも展開しない）
      ignoreUndefinedEntities: true,
    }).root;
  } catch {
    throw new FeedParseError("parse_error");
  }
  if (root === null) throw new FeedParseError("parse_error");

  // RSS 2.0: <rss><channel><item>...
  if (root.name === "rss") {
    const channel = child(root, "channel");
    if (channel === null) throw new FeedParseError("unknown_format");
    return children(channel, "item").map((item) => ({
      title: text(item, "title"),
      link: text(item, "link"),
      published: text(item, "pubDate") || text(item, "dc:date"),
      author: text(item, "author") || text(item, "dc:creator"),
      ...summaryOf(item, "content:encoded", "description"),
    }));
  }

  // RSS 1.0: <rdf:RDF><item>...（item は channel の外、root の直下に並ぶ）
  if (root.name === "rdf:RDF") {
    return children(root, "item").map((item) => ({
      title: text(item, "title"),
      link: text(item, "link"),
      published: text(item, "dc:date"),
      author: text(item, "dc:creator"),
      ...summaryOf(item, "content:encoded", "description"),
    }));
  }

  // Atom: <feed><entry>...
  if (root.name === "feed") {
    return children(root, "entry").map((entry) => ({
      title: text(entry, "title"),
      link: atomLink(entry),
      published: text(entry, "published") || text(entry, "updated"),
      author: atomAuthor(entry),
      ...summaryOf(entry, "content", "summary"),
    }));
  }

  throw new FeedParseError("unknown_format");
}

/** 直下の子要素のうち、名前が一致するもの */
function children(el: XmlElement, name: string): XmlElement[] {
  return el.children.filter((c): c is XmlElement => c instanceof XmlElement && c.name === name);
}

function child(el: XmlElement, name: string): XmlElement | null {
  return children(el, name)[0] ?? null;
}

/** 子要素の文字。CDATA の中身も文字として含まれる。ない場合は空文字 */
function text(el: XmlElement, name: string): string {
  return child(el, name)?.text ?? "";
}

/** 要約。先に書いた名前の要素を優先する。空なら何も返さない（summary の項目を付けない） */
function summaryOf(el: XmlElement, ...names: string[]): { summary?: string } {
  for (const name of names) {
    const value = text(el, name).trim();
    if (value !== "") return { summary: value };
  }
  return {};
}

/** Atom の記事 URL は <link rel="alternate" href="..."/>。rel がないものも alternate として扱う */
function atomLink(entry: XmlElement): string {
  const link = children(entry, "link").find((l) => (l.attributes.rel ?? "alternate") === "alternate");
  return link?.attributes.href ?? "";
}

/** Atom の著者は <author><name>...</name></author> */
function atomAuthor(entry: XmlElement): string {
  const author = child(entry, "author");
  return author === null ? "" : text(author, "name");
}
