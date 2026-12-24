import { describe, expect, it } from "vitest";
import { FeedParseError, parseFeed } from "../src/worker/collect/feed";
import atom from "./fixtures/atom.xml?raw";
import rss1 from "./fixtures/rss1.rdf?raw";
import rss2 from "./fixtures/rss2.xml?raw";

/** parseFeed が FeedParseError を投げ、その理由が reason であることを確かめる */
function expectRejected(xml: string, reason: FeedParseError["reason"]) {
  try {
    parseFeed(xml);
  } catch (err) {
    expect(err).toBeInstanceOf(FeedParseError);
    expect((err as FeedParseError).reason).toBe(reason);
    return;
  }
  throw new Error("拒否されなかった");
}

describe("3つの形式を読む", () => {
  it("RSS 2.0：見出し、リンク、日付、著者（author と dc:creator）", () => {
    const items = parseFeed(rss2);
    expect(items).toHaveLength(5);
    expect(items[0]).toEqual({
      title: "架空の製品 Example Gateway に認証回避の脆弱性",
      link: "https://rss.example.com/posts/gateway-auth-bypass",
      published: "Sun, 20 Dec 2026 09:00:00 +0900",
      author: "Example Researcher",
    });
    expect(items[2]?.author).toBe("Sponsored by Example Vendor");
  });

  it("CDATA の中のタグは、タグではなく文字として取り出す", () => {
    expect(parseFeed(rss2)[1]?.title).toBe("<script>alert(1)</script><img src=x onerror=alert(2)> 見出しに書かれたタグ");
  });

  it("RSS 1.0（RDF）：item は channel の外にある", () => {
    expect(parseFeed(rss1)).toEqual([
      {
        title: "架空の注意喚起：Example Mail Server の脆弱性 (CVE-2099-0001)",
        link: "https://rdf.example.com/at/2026/0001.html",
        published: "2026-12-21T10:00:00+09:00",
        author: "",
      },
    ]);
  });

  it("Atom：rel=alternate のリンク、published がなければ updated、author/name", () => {
    expect(parseFeed(atom)).toEqual([
      {
        title: "Fictional exploit chain in Example VPN",
        link: "https://atom.example.com/blog/example-vpn",
        published: "2026-12-18T08:00:00Z",
        author: "Example Labs Team",
      },
      {
        title: "Only updated date & no rel",
        link: "https://atom.example.com/blog/no-rel",
        published: "2026-12-17T08:00:00Z",
        author: "",
      },
    ]);
  });

  it("定義されていない名前の参照（&nbsp; など）は、展開せず文字のまま残す", () => {
    const xml = `<rss><channel><item><title>A&nbsp;B</title></item></channel></rss>`;
    expect(parseFeed(xml)[0]?.title).toBe("A&nbsp;B");
  });
});

describe("DOCTYPE や実体宣言を含む XML は、解析する前に拒否する", () => {
  it("Billion Laughs（実体の入れ子で巨大な文字列を作る）", () => {
    const xml = `<?xml version="1.0"?>
<!DOCTYPE lolz [
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
]>
<rss><channel><item><title>&lol3;</title></item></channel></rss>`;
    expectRejected(xml, "xml_dtd_rejected");
  });

  it("XXE（外部の実体でファイルを読ませる）", () => {
    const xml = `<?xml version="1.0"?>
<!DOCTYPE rss [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<rss><channel><item><title>&xxe;</title></item></channel></rss>`;
    expectRejected(xml, "xml_dtd_rejected");
  });

  it("外部の DTD を指す DOCTYPE だけでも拒否する", () => {
    expectRejected(`<!DOCTYPE rss SYSTEM "https://evil.example/rss.dtd"><rss><channel/></rss>`, "xml_dtd_rejected");
  });

  it("ENTITY だけでも拒否する", () => {
    expectRejected(`<rss><channel><!ENTITY x "y"></channel></rss>`, "xml_dtd_rejected");
  });

  it("小文字の doctype も拒否する", () => {
    expectRejected(`<!doctype rss><rss><channel/></rss>`, "xml_dtd_rejected");
  });
});

describe("壊れた XML、知らない形式", () => {
  it("閉じていない XML は parse_error", () => {
    expectRejected(`<rss><channel><item><title>x</title></channel></rss>`, "parse_error");
  });

  it("空の文字列は parse_error", () => {
    expectRejected("", "parse_error");
  });

  it("HTML のページは unknown_format", () => {
    expectRejected(`<html><body>Not a feed</body></html>`, "unknown_format");
  });

  it("入れ子が深すぎる XML は parse_error（パーサーの上限 256 段）", () => {
    const deep = "<a>".repeat(300) + "</a>".repeat(300);
    expectRejected(`<rss><channel>${deep}</channel></rss>`, "parse_error");
  });
});
