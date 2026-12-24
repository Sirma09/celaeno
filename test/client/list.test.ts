/**
 * @vitest-environment jsdom
 * @vitest-environment-options {"runScripts":"outside-only"}
 */
// jsdom で動かす（docs/adr/0008）。外部のリソースは読み込まない
import { describe, expect, it } from "vitest";
import type { TodayEntry, TodayResponse } from "../../src/shared/api";
import { MESSAGES, renderList, sourceAlertText } from "../../src/client/views/list";

/** 一覧の画面（docs/ui.md「画面」「状態ごとの言葉」）と、表示の攻撃テスト（docs/security.md「必須の攻撃テスト」） */

const HOSTS: ReadonlySet<string> = new Set(["news.example.com"]);
const XSS = `<script>alert(1)</script><img src=x onerror=alert(2)> 架空の見出し`;

function entry(key: string, over: Partial<TodayEntry> = {}): TodayEntry {
  return { key, title: `架空の事件 ${key}`, cveIds: [], reasons: ["kev_new"], official: true, research: false, sources: ["CISA KEV"], ...over };
}

function data(over: Partial<TodayResponse> = {}): TodayResponse {
  return {
    edition: { date: "2026-12-24", publishedAt: "2026-12-23T21:00:00.000Z" },
    today: [entry("item:1"), entry("item:2"), entry("item:3")],
    also: [],
    sources: [],
    ...over,
  };
}

function render(d: TodayResponse, read: string[] = [], selectedKey: string | null = null): HTMLElement {
  return renderList({ data: d, read: new Set(read), selectedKey }, HOSTS);
}

describe("進み具合", () => {
  it("分母はその日の Today の実際の件数（設定値の上限ではない）", () => {
    const root = render(data(), ["item:2"]);
    const progress = root.querySelector(".progress");
    expect(progress?.textContent).toBe("1 / 3");
    expect(progress?.getAttribute("aria-label")).toBe("Read 1 of 3");
  });

  it("Also today は進み具合に数えない", () => {
    const d = data({ also: [{ key: "item:9", title: "報道", url: null, publishedAt: "", sources: ["piyolog"], official: false, research: false }] });
    expect(render(d, ["item:9"]).querySelector(".progress")?.textContent).toBe("0 / 3");
  });

  it("すべて読んだら That is all for today", () => {
    expect(render(data(), ["item:1", "item:2", "item:3"]).textContent).toContain(MESSAGES.done);
  });

  it("Today がなければ Nothing worth your time today。進み具合は出さない", () => {
    const root = render(data({ today: [] }));
    expect(root.textContent).toContain(MESSAGES.empty);
    expect(root.querySelector(".progress")).toBeNull();
  });

  it("朝刊がまだなければ Nothing worth your time today", () => {
    expect(render(data({ edition: null, today: [] })).textContent).toContain(MESSAGES.empty);
  });
});

describe("Today", () => {
  it("見出しは Today（件数を入れない）。選んだ理由を言葉で出し、点数は出さない", () => {
    const root = render(data({ today: [entry("item:1", { reasons: ["kev_new", "domestic"] })] }));
    expect(root.querySelector("#today-heading")?.textContent).toBe("Today");
    expect(root.querySelector(".reasons")?.textContent).toBe("Newly in KEV · Reported in Japan");
  });

  it("選択中の事件に aria-current を付ける（読み上げソフトでわかる）", () => {
    const root = render(data(), [], "item:2");
    const current = root.querySelectorAll("[aria-current='page']");
    expect(current).toHaveLength(1);
    expect(current[0]?.getAttribute("href")).toBe("#/i/2026-12-24/item%3A2");
  });

  it("タグを含む見出しは、要素にならず文字として出る（攻撃テスト）", () => {
    const root = render(data({ today: [entry("item:1", { title: XSS })] }));
    expect(root.querySelector("script")).toBeNull();
    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector(".today-link .title")?.textContent).toBe(XSS);
  });
});

describe("Also today", () => {
  it("見出しとリンクだけ。javascript: と許可外のホストはリンクにしない（攻撃テスト）", () => {
    const root = render(
      data({
        also: [
          { key: "item:5", title: XSS, url: "https://news.example.com/5", publishedAt: "2026-12-23T03:00:00.000Z", sources: ["Test News"], official: false, research: false },
          { key: "item:6", title: "javascript:", url: "javascript:alert(1)", publishedAt: "2026-12-23T03:00:00.000Z", sources: ["Test News"], official: false, research: false },
          { key: "item:7", title: "許可外", url: "https://news.example.com.evil.example.com/7", publishedAt: "2026-12-23T03:00:00.000Z", sources: ["Test News"], official: true, research: false },
        ],
      }),
    );
    expect(root.querySelector("#also-heading")?.textContent).toBe("Also today");
    const links = [...root.querySelectorAll(".also-list a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://news.example.com/5"]);
    expect(links[0]?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(links[0]?.getAttribute("target")).toBe("_blank");
    expect(root.querySelector("script, img")).toBeNull();
    // 公式も研究もない事件には、そのことを出す
    expect([...root.querySelectorAll(".also-list .unconfirmed")].map((p) => p.textContent)).toEqual([MESSAGES.unconfirmed, MESSAGES.unconfirmed]);
  });
});

describe("情報源の状態", () => {
  it("落ちている情報源を、最後に取れた時刻（日本時間）つきで知らせる", () => {
    const root = render(
      data({
        sources: [
          { id: "jpcert", name: "JPCERT/CC", ok: false, lastSuccessAt: "2026-12-15T21:00:00.000Z" },
          { id: "piyolog", name: "piyolog", ok: true, lastSuccessAt: "2026-12-23T21:00:00.000Z" },
        ],
      }),
    );
    expect([...root.querySelectorAll(".source-alerts p")].map((p) => p.textContent)).toEqual(["JPCERT/CC is not responding. Last updated Dec 16, 6:00"]);
  });

  it("一度も取れていない情報源は、時刻なし", () => {
    expect(sourceAlertText({ id: "epss", name: "FIRST EPSS", ok: false, lastSuccessAt: null })).toBe("FIRST EPSS is not responding.");
  });
});
