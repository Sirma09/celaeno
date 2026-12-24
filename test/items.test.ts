import { describe, expect, it } from "vitest";
import type { RawFeedItem } from "../src/worker/collect/feed";
import { cleanTitle, hasRealCalendarDate, isSponsored, MAX_ITEMS_PER_FEED, MAX_TITLE_LENGTH, toIsoDate, validateFeedItems } from "../src/worker/collect/items";

const HOSTS: ReadonlySet<string> = new Set(["rss.example.com"]);
const NOW = new Date("2026-12-21T21:00:00Z");

function raw(over: Partial<RawFeedItem> = {}): RawFeedItem {
  return {
    title: "架空の見出し",
    link: "https://rss.example.com/posts/1",
    published: "Sun, 20 Dec 2026 09:00:00 +0900",
    author: "",
    ...over,
  };
}

describe("validateFeedItems：壊れた項目だけを捨て、ほかは残す", () => {
  it("正しい項目は、日付を ISO 8601（UTC）にして残す", () => {
    expect(validateFeedItems([raw()], NOW, HOSTS)).toEqual({
      items: [{ title: "架空の見出し", url: "https://rss.example.com/posts/1", publishedAt: "2026-12-20T00:00:00.000Z" }],
      rejected: 0,
      sponsored: 0,
      duplicates: 0,
    });
  });

  it.each([
    ["javascript: のリンク", { link: "javascript:alert(1)" }],
    ["http: のリンク", { link: "http://rss.example.com/posts/1" }],
    ["許可外のホストのリンク", { link: "https://evil.example/posts/1" }],
    ["紛らわしいホストのリンク", { link: "https://rss.example.com.evil.example/posts/1" }],
    ["空の見出し", { title: "   " }],
    ["長すぎる見出し", { title: "あ".repeat(MAX_TITLE_LENGTH + 1) }],
    ["長すぎる URL", { link: `https://rss.example.com/${"a".repeat(2100)}` }],
    // 生のままなら 2048 字に収まるが、正規化（%E3%81%82 など）すると 2048 字を超える
    ["正規化すると長すぎる URL", { link: `https://rss.example.com/${"あ".repeat(700)}` }],
    ["実在しない日付（2月30日、ISO 8601）", { published: "2026-02-30T00:00:00Z" }],
    ["実在しない日付（4月31日、RFC 822）", { published: "Fri, 31 Apr 2026 00:00:00 GMT" }],
    ["決めた2つ以外の書き方の日付", { published: "December 20, 2026" }],
    ["読めない日付", { published: "not a date" }],
    ["日付がない", { published: "" }],
    ["未来すぎる日付", { published: "2027-06-01T00:00:00Z" }],
    ["古すぎる日付", { published: "1999-12-31T00:00:00Z" }],
  ])("%s は捨てる", (_label, over) => {
    const result = validateFeedItems([raw(over), raw({ link: "https://rss.example.com/posts/ok" })], NOW, HOSTS);
    expect(result.rejected).toBe(1);
    // 壊れた1件があっても、もう1件は残る
    expect(result.items.map((i) => i.url)).toEqual(["https://rss.example.com/posts/ok"]);
  });

  it("著者欄が「Sponsored by」で始まる記事は除き、捨てた件数とは別に数える", () => {
    const result = validateFeedItems([raw({ author: "Sponsored by Example Vendor" }), raw()], NOW, HOSTS);
    expect(result.sponsored).toBe(1);
    expect(result.rejected).toBe(0);
    expect(result.items).toHaveLength(1);
  });

  it("正規化の後でちょうど 2048 字の URL は残す", () => {
    const base = "https://rss.example.com/";
    const url = base + "a".repeat(2048 - base.length);
    expect(validateFeedItems([raw({ link: url })], NOW, HOSTS).items).toHaveLength(1);
  });

  it("同じ URL の記事は1件にまとめ、先に出たほうを残す", () => {
    const result = validateFeedItems(
      [raw({ title: "先の見出し" }), raw({ title: "後の見出し" }), raw({ link: "https://rss.example.com/posts/2" })],
      NOW,
      HOSTS,
    );
    expect(result.items.map((i) => i.title)).toEqual(["先の見出し", "架空の見出し"]);
    expect(result.duplicates).toBe(1);
    expect(result.rejected).toBe(0);
  });

  it("正規化すると同じになる URL も1件にまとめる（ホスト名の大文字と小文字）", () => {
    const result = validateFeedItems([raw(), raw({ link: "https://RSS.EXAMPLE.COM/posts/1" })], NOW, HOSTS);
    expect(result.items).toHaveLength(1);
    expect(result.duplicates).toBe(1);
  });

  it("上限を超えた分は保存せず、捨てた件数に数える", () => {
    const many = Array.from({ length: MAX_ITEMS_PER_FEED + 5 }, (_, i) => raw({ link: `https://rss.example.com/posts/${i}` }));
    const result = validateFeedItems(many, NOW, HOSTS);
    expect(result.items).toHaveLength(MAX_ITEMS_PER_FEED);
    expect(result.rejected).toBe(5);
  });
});

describe("isSponsored", () => {
  it.each([
    ["Sponsored by Example Vendor", true],
    ["  sponsored BY example", true],
    ["Example Researcher", false],
    ["Not Sponsored by anyone", false],
    ["", false],
  ])("%j → %s", (author, expected) => {
    expect(isSponsored(author)).toBe(expected);
  });
});

describe("cleanTitle", () => {
  it("タグは取り除かず、文字のまま残す（画面で textContent に入れるので動かない）", () => {
    expect(cleanTitle("<script>alert(1)</script>")).toBe("<script>alert(1)</script>");
  });

  it("改行、タブ、制御文字を空白1つにまとめる", () => {
    expect(cleanTitle("  A\n\tB\u0000C\u0085D  ")).toBe("A B C D");
  });

  it("上限ちょうどの長さは残す", () => {
    expect(cleanTitle("あ".repeat(MAX_TITLE_LENGTH))).toHaveLength(MAX_TITLE_LENGTH);
  });
});

describe("toIsoDate", () => {
  it.each([
    ["Sun, 20 Dec 2026 09:00:00 +0900", "2026-12-20T00:00:00.000Z"],
    ["Sat, 19 Dec 2026 12:00:00 GMT", "2026-12-19T12:00:00.000Z"],
    ["2026-12-21T10:00:00+09:00", "2026-12-21T01:00:00.000Z"],
    ["2026-12-18T08:00:00Z", "2026-12-18T08:00:00.000Z"],
  ])("%s → %s", (input, expected) => {
    expect(toIsoDate(input, NOW)).toBe(expected);
  });

  it.each(["2026-02-30T00:00:00Z", "2026-02-29", "Mon, 30 Feb 2026 00:00:00 GMT", "31 Apr 2026 00:00:00 GMT", "2026-13-01T00:00:00Z"])(
    "実在しない日付 %s は null（Date.parse は繰り越して受け付けてしまう）",
    (input) => {
      expect(toIsoDate(input, NOW)).toBeNull();
    },
  );

  it("うるう年の2月29日は認める", () => {
    expect(hasRealCalendarDate("2024-02-29T00:00:00Z")).toBe(true);
    expect(hasRealCalendarDate("Thu, 29 Feb 2024 00:00:00 GMT")).toBe(true);
  });

  it("1日先までは、時差や時計のずれとして認める", () => {
    expect(toIsoDate("2026-12-22T20:00:00Z", NOW)).toBe("2026-12-22T20:00:00.000Z");
  });
});
