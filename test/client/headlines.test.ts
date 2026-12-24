/**
 * @vitest-environment jsdom
 * @vitest-environment-options {"runScripts":"outside-only"}
 */
// このファイルだけ jsdom（ブラウザの DOM の代わり）で動かす。ほかのテストは Node のまま（docs/adr/0008）。
// resources と userAgent は指定しない。jsdom は既定で、スクリプト、CSS、画像、iframe などを読み込まない
import { describe, expect, it } from "vitest";
import { renderHeadline, type Headline } from "../../src/client/headlines";

const HOSTS: ReadonlySet<string> = new Set(["news.example.com"]);

function headline(over: Partial<Headline> = {}): Headline {
  return { source: "Test News", title: "架空の見出し", url: "https://news.example.com/posts/1", publishedAt: "2026-12-20T00:00:00.000Z", ...over };
}

describe("jsdom の設定", () => {
  it("外部のリソースを読み込まず、ページの中のスクリプトを動かさない", () => {
    // jsdom の内部の設定を直接見る（公開の API ではない。jsdom を上げたときに壊れたら、設定を確かめ直す）
    const settings = (window as unknown as { _settings: { loadSubresources: boolean; runScripts: string } })._settings;
    expect(settings.loadSubresources).toBe(false);
    expect(settings.runScripts).toBe("outside-only");
  });
});

describe("renderHeadline", () => {
  it("タグを含む見出しは、要素にならず文字として出る", () => {
    const raw = `<script>alert(1)</script><img src=x onerror=alert(2)> 見出し`;
    const li = renderHeadline(headline({ title: raw }), HOSTS);
    expect(li.querySelector("script")).toBeNull();
    expect(li.querySelector("img")).toBeNull();
    const title = li.querySelector(".title");
    expect(title?.textContent).toBe(raw);
    expect(title?.childNodes).toHaveLength(1);
    expect(title?.firstChild?.nodeType).toBe(Node.TEXT_NODE);
  });

  it.each([
    ["許可外のホスト", "https://other.example.com/posts/1"],
    ["紛らわしいホスト", "https://news.example.com.evil.example.com/posts/1"],
    ["http:", "http://news.example.com/posts/1"],
    ["javascript:", "javascript:alert(1)"],
  ])("%s の URL はリンクにならない", (_label, url) => {
    const li = renderHeadline(headline({ url }), HOSTS);
    expect(li.querySelector("a")).toBeNull();
    expect(li.querySelector("span.title")?.textContent).toBe("架空の見出し");
  });

  it("正常な URL はリンクになり、新しいタブで noopener noreferrer を付けて開く", () => {
    const a = renderHeadline(headline(), HOSTS).querySelector("a");
    expect(a?.getAttribute("href")).toBe("https://news.example.com/posts/1");
    expect(a?.target).toBe("_blank");
    expect(a?.rel).toBe("noopener noreferrer");
    expect(a?.textContent).toBe("架空の見出し");
  });

  it("情報源名と日付（日本時間）を出す", () => {
    const meta = renderHeadline(headline(), HOSTS).querySelector(".meta");
    expect(meta?.textContent).toBe("Test News · Dec 20");
    expect(meta?.querySelector("time")?.dateTime).toBe("2026-12-20T00:00:00.000Z");
  });
});
