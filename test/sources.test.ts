import { describe, expect, it } from "vitest";
import { ALLOWED_HOSTS, SOURCES, toAllowedUrl } from "../src/shared/sources";

const HOSTS: ReadonlySet<string> = new Set(["feeds.example.com"]);

describe("許可リスト（SOURCES）の形", () => {
  it("すべて https: で、そのまま toAllowedUrl を通る", () => {
    for (const s of SOURCES) {
      expect(s.url.startsWith("https://")).toBe(true);
      expect(toAllowedUrl(s.url)).toBe(s.url);
    }
  });

  it("サイズの上限は KEV が 6 MiB、フィードが 3 MiB（値はここに直接書き、実装の定数を使わない）", () => {
    for (const s of SOURCES) expect(s.maxBytes).toBe(s.kind === "kev" ? 6 * 1024 * 1024 : 3 * 1024 * 1024);
  });

  it("ID が重複していない", () => {
    const ids = SOURCES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("許可するホストは、SOURCES の URL のホストと同じものだけ", () => {
    expect([...ALLOWED_HOSTS].sort()).toEqual([...new Set(SOURCES.map((s) => new URL(s.url).hostname))].sort());
  });

  it("利用規約と robots.txt の確認で外した情報源を含まない（docs/adr/0006）", () => {
    expect(ALLOWED_HOSTS.has("unit42.paloaltonetworks.com")).toBe(false);
    expect(ALLOWED_HOSTS.has("www.bleepingcomputer.com")).toBe(false);
  });
});

describe("toAllowedUrl: 取得してよい、リンクにしてよい URL だけを通す", () => {
  it("許可したホストの https: は通る", () => {
    expect(toAllowedUrl("https://feeds.example.com/rss", HOSTS)).toBe("https://feeds.example.com/rss");
  });

  it("ホスト名の大文字は小文字にそろえてから比べる", () => {
    expect(toAllowedUrl("https://FEEDS.EXAMPLE.COM/rss", HOSTS)).toBe("https://feeds.example.com/rss");
  });

  it.each([
    ["許可リストにないホスト", "https://other.example.com/rss"],
    ["http:", "http://feeds.example.com/rss"],
    ["末尾に別のドメインを足した紛らわしいホスト", "https://feeds.example.com.evil.example/rss"],
    ["前に別の名前を足した紛らわしいホスト", "https://evilfeeds.example.com/rss"],
    ["サブドメイン", "https://a.feeds.example.com/rss"],
    ["親のドメイン", "https://example.com/rss"],
    ["ユーザー名で許可ホストに見せかける", "https://feeds.example.com@evil.example/rss"],
    ["ユーザー名とパスワード付き", "https://user:pass@feeds.example.com/rss"],
    ["ポート番号付き", "https://feeds.example.com:8443/rss"],
    ["末尾に . を付けたホスト", "https://feeds.example.com./rss"],
    ["IP アドレス", "https://192.0.2.1/rss"],
    ["IPv6 アドレス", "https://[2001:db8::1]/rss"],
    ["javascript:", "javascript:alert(1)"],
    ["data:", "data:text/html,<script>alert(1)</script>"],
    ["file:", "file:///etc/passwd"],
    ["URL として読めない", "not a url"],
    ["空文字", ""],
  ])("%s は通さない", (_label, input) => {
    expect(toAllowedUrl(input, HOSTS)).toBeNull();
  });

  it("相対 URL は、基準の URL から組み立ててから調べる", () => {
    expect(toAllowedUrl("/new-feed", HOSTS, "https://feeds.example.com/rss")).toBe("https://feeds.example.com/new-feed");
    expect(toAllowedUrl("//evil.example/rss", HOSTS, "https://feeds.example.com/rss")).toBeNull();
  });
});
