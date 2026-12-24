import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Source } from "../src/shared/sources";
import { loadSourceStates, saveItems, saveKevEntries } from "../src/worker/db";
import { buildEdition, editionDateOf } from "../src/worker/edition/edition";
import { buildEpssUrls } from "../src/worker/edition/epss";
import { getEdition, listEditionArticles, listEditionIncidents, publishEdition } from "../src/worker/edition/store";
import { createTestD1, type TestD1 } from "./helpers/d1";
import { fakeFetch, jsonResponse, type Route } from "./helpers/fake-fetch";
import { TEST_EPSS, TEST_SOURCES } from "./helpers/test-sources";

/**
 * 朝刊を作る（束ね → EPSS → 選ぶ → 保存）を、本物の D1（miniflare）と偽の fetch で通しで動かす。
 * 「同じ CVE の記事が1件にまとまる」（docs/design.md「PRの順番」PR 4 の完了の条件）と、冪等であることを確かめる。
 */

/** 2026-12-24 06:00 JST の朝刊 */
const NOW = new Date("2026-12-23T21:00:00Z");
const YESTERDAY = new Date("2026-12-22T21:00:00Z");

/** テスト用の情報源。公式の rdf を国内の情報源とする */
const SOURCES: readonly Source[] = TEST_SOURCES.map((s) => (s.id === "test-rdf" ? { ...s, domestic: true as const } : s));

function epssRoute(rows: { cve: string; epss: string }[]): Record<string, Route> {
  const url = buildEpssUrls(rows.map((r) => r.cve), TEST_EPSS.url)[0] ?? "";
  const data = rows.map((r) => ({ cve: r.cve, epss: r.epss, percentile: "0.9", date: "2026-12-23" }));
  return { [url]: () => jsonResponse(JSON.stringify({ status: "OK", data })) };
}

let d1: TestD1;
beforeEach(async () => {
  d1 = await createTestD1();
});
afterEach(async () => {
  await d1.dispose();
});

/** 架空の記事と KEV を、今回の収集で入ったものとして保存する */
async function seed(): Promise<void> {
  await saveItems(d1.db, "test-rdf", [{ title: "架空の注意喚起 (CVE-2099-0001)", url: "https://rdf.example.com/1", publishedAt: "2026-12-23T01:00:00.000Z" }], NOW);
  await saveItems(d1.db, "test-atom", [{ title: "Fictional analysis of cve-2099-0001", url: "https://atom.example.com/1", publishedAt: "2026-12-23T02:00:00.000Z" }], NOW);
  await saveItems(
    d1.db,
    "test-rss",
    [
      { title: "CVE-2099-0002 の架空の報道", url: "https://rss.example.com/1", publishedAt: "2026-12-23T03:00:00.000Z" },
      { title: "CVE 番号のない架空の報道", url: "https://rss.example.com/2", publishedAt: "2026-12-23T04:00:00.000Z" },
    ],
    NOW,
  );
  await saveKevEntries(
    d1.db,
    [{ cveId: "CVE-2099-0003", vendor: "Example Corp", product: "Example VPN", name: "Example VPN の架空の脆弱性", dateAdded: "2026-12-23", dueDate: "2027-01-13", ransomware: "Unknown" }],
    NOW,
  );
}

const ALL_EPSS = [
  { cve: "CVE-2099-0001", epss: "0.01" },
  { cve: "CVE-2099-0002", epss: "0.02" },
  { cve: "CVE-2099-0003", epss: "0.03" },
];

describe("buildEdition", () => {
  it("日付は日本時間で数える", () => {
    expect(editionDateOf(NOW)).toBe("2026-12-24");
  });

  it("同じ CVE の記事を1件にまとめ、Today と Also today に分けて保存する", async () => {
    await seed();
    const f = fakeFetch(epssRoute(ALL_EPSS));
    const outcome = await buildEdition(d1.db, { now: NOW, sources: SOURCES, epss: { fetchFn: f.fn, source: TEST_EPSS }, todayExplanation: "pending" });
    expect(outcome).toEqual({ date: "2026-12-24", created: true, today: 2, also: 2 });

    const rows = await listEditionIncidents(d1.db, "2026-12-24");
    expect(rows.map((r) => [r.section, r.key, r.reasons, r.explanation])).toEqual([
      // KEV に新しく載った事件がいちばん強い
      ["today", "cve:CVE-2099-0003", ["kev_new"], "pending"],
      // 公式（国内）と研究の記事が、同じ CVE で1件にまとまる
      ["today", "cve:CVE-2099-0001", ["official_and_research", "domestic"], "pending"],
      // 報道だけの事件は Also today（新しい順）
      ["also", "item:4", [], "none"],
      ["also", "cve:CVE-2099-0002", [], "none"],
    ]);
    const articles = await listEditionArticles(d1.db, "2026-12-24", "cve:CVE-2099-0001");
    expect(articles.map((a) => a.url)).toEqual(["https://rdf.example.com/1", "https://atom.example.com/1"]);

    // EPSS の成功が、情報源の状態に記録される
    expect((await loadSourceStates(d1.db)).get("test-epss")).toMatchObject({ lastError: null, lastSaved: 3 });
  });

  it("2回目は作り直さず、結果も変わらない（冪等）", async () => {
    await seed();
    const deps = { now: NOW, sources: SOURCES, epss: { fetchFn: fakeFetch(epssRoute(ALL_EPSS)).fn, source: TEST_EPSS }, todayExplanation: "pending" as const };
    await buildEdition(d1.db, deps);
    const before = await listEditionIncidents(d1.db, "2026-12-24");

    // 2回目の前に記事が増えても、同じ日の朝刊は変わらない
    await saveItems(d1.db, "test-rdf", [{ title: "後から来た記事 CVE-2099-0009", url: "https://rdf.example.com/9", publishedAt: "2026-12-23T05:00:00.000Z" }], NOW);
    const second = fakeFetch({});
    expect(await buildEdition(d1.db, { ...deps, epss: { fetchFn: second.fn, source: TEST_EPSS } })).toMatchObject({ created: false });
    expect(second.calls).toHaveLength(0);
    expect(await listEditionIncidents(d1.db, "2026-12-24")).toEqual(before);
  });

  it("前日以前に取得した記事と、公開日の古い記事は入れない", async () => {
    await saveItems(d1.db, "test-rdf", [{ title: "前日の記事", url: "https://rdf.example.com/old", publishedAt: "2026-12-22T01:00:00.000Z" }], YESTERDAY);
    await saveItems(d1.db, "test-rdf", [{ title: "古い記事", url: "https://rdf.example.com/older", publishedAt: "2026-11-01T00:00:00.000Z" }], NOW);
    await buildEdition(d1.db, { now: NOW, sources: SOURCES, epss: { fetchFn: fakeFetch({}).fn, source: TEST_EPSS }, todayExplanation: "pending" });
    expect(await listEditionIncidents(d1.db, "2026-12-24")).toEqual([]);
  });

  it("EPSS が取れなくても朝刊を作り、失敗を情報源の状態に記録する", async () => {
    await seed();
    const f = fakeFetch({}); // どの URL にも応答がない → 接続できない
    const outcome = await buildEdition(d1.db, { now: NOW, sources: SOURCES, epss: { fetchFn: f.fn, source: TEST_EPSS }, todayExplanation: "pending" });
    expect(outcome.created).toBe(true);
    expect((await loadSourceStates(d1.db)).get("test-epss")).toMatchObject({ lastError: "network_error" });
  });
});

describe("publishEdition", () => {
  it("確定し、解説を作れなかった事件（pending）を failed にする。2回目は何も変えない", async () => {
    await seed();
    await buildEdition(d1.db, { now: NOW, sources: SOURCES, epss: { fetchFn: fakeFetch(epssRoute(ALL_EPSS)).fn, source: TEST_EPSS }, todayExplanation: "pending" });
    expect(await getEdition(d1.db, "2026-12-24")).toMatchObject({ status: "draft", publishedAt: null });

    await publishEdition(d1.db, "2026-12-24", NOW);
    expect(await getEdition(d1.db, "2026-12-24")).toMatchObject({ status: "published", publishedAt: NOW.toISOString() });
    const rows = await listEditionIncidents(d1.db, "2026-12-24");
    expect(rows.filter((r) => r.section === "today").every((r) => r.explanation === "failed")).toBe(true);

    await publishEdition(d1.db, "2026-12-24", new Date("2026-12-23T22:00:00Z"));
    expect(await getEdition(d1.db, "2026-12-24")).toMatchObject({ publishedAt: NOW.toISOString() });
  });
});
