import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { IncidentResponse, TodayResponse } from "../src/shared/api";
import { app, type Bindings } from "../src/worker/app";
import { recordFailure, recordSuccess, saveItems, saveKevEntries } from "../src/worker/db";
import { buildEdition } from "../src/worker/edition/edition";
import { publishEdition } from "../src/worker/edition/store";
import { runMorning } from "../src/worker/morning";
import { createTestD1, type TestD1 } from "./helpers/d1";
import { fakeFetch, jsonResponse, xmlResponse } from "./helpers/fake-fetch";
import { TEST_EPSS, TEST_SOURCES } from "./helpers/test-sources";
import kev from "./fixtures/kev.json?raw";
import rss1 from "./fixtures/rss1.rdf?raw";
import rss2 from "./fixtures/rss2.xml?raw";

/**
 * 一覧と記事の API（GET /api/today、GET /api/incidents/:date/:key）。
 * 本番の情報源 ID（jpcert など）で保存し、名前に置き換わることも確かめる。URL はすべて架空。
 */

const NOW = new Date("2026-12-23T21:00:00Z");
const DATE = "2026-12-24";

let d1: TestD1;
let env: Bindings;
beforeEach(async () => {
  d1 = await createTestD1();
  env = { ASSETS: {} as Fetcher, DB: d1.db };
});
afterEach(async () => {
  await d1.dispose();
});

/** 本番の情報源 ID で記事を入れ、朝刊を作って確定する。EPSS は問い合わせ先がないので失敗する */
async function seedPublished(): Promise<void> {
  await saveItems(d1.db, "jpcert", [{ title: "架空の注意喚起 (CVE-2099-0001)", url: "https://www.jpcert.or.jp/fictional/1.html", publishedAt: "2026-12-23T01:00:00.000Z" }], NOW);
  await saveItems(d1.db, "talos", [{ title: "Fictional analysis of CVE-2099-0001", url: "https://blog.talosintelligence.com/fictional-1/", publishedAt: "2026-12-23T02:00:00.000Z" }], NOW);
  await saveItems(
    d1.db,
    "piyolog",
    [
      { title: "<img src=x onerror=alert(1)> 架空の報道", url: "https://piyolog.hatenadiary.jp/entry/fictional", publishedAt: "2026-12-23T03:00:00.000Z" },
      { title: "javascript: のリンクを持つ架空の記事", url: "https://piyolog.hatenadiary.jp/entry/fictional-2", publishedAt: "2026-12-23T02:30:00.000Z" },
    ],
    NOW,
  );
  await saveKevEntries(
    d1.db,
    [{ cveId: "CVE-2099-0001", vendor: "Example Corp", product: "Example Mail Server", name: "架空の脆弱性", dateAdded: "2026-12-23", dueDate: "2027-01-13", ransomware: "Known" }],
    NOW,
  );
  await buildEdition(d1.db, { now: NOW, epss: { fetchFn: fakeFetch({}).fn }, todayExplanation: "pending" });
  await publishEdition(d1.db, DATE, NOW);
}

async function getJson<T>(path: string): Promise<{ status: number; body: T }> {
  const res = await app.request(path, {}, env);
  return { status: res.status, body: (await res.json()) as T };
}

describe("GET /api/today", () => {
  it("確定した朝刊がなければ edition は null", async () => {
    const { body } = await getJson<TodayResponse>("/api/today");
    expect(body).toMatchObject({ edition: null, today: [], also: [] });
  });

  it("作成中（draft）の朝刊は出さない", async () => {
    await saveItems(d1.db, "jpcert", [{ title: "架空", url: "https://www.jpcert.or.jp/fictional/2.html", publishedAt: "2026-12-23T01:00:00.000Z" }], NOW);
    await buildEdition(d1.db, { now: NOW, epss: { fetchFn: fakeFetch({}).fn }, todayExplanation: "pending" });
    expect((await getJson<TodayResponse>("/api/today")).body.edition).toBeNull();
  });

  it("Today と Also today を、情報源の名前つきで返す", async () => {
    await seedPublished();
    const { status, body } = await getJson<TodayResponse>("/api/today");
    expect(status).toBe(200);
    expect(body.edition).toEqual({ date: DATE, publishedAt: NOW.toISOString() });
    expect(body.today).toEqual([
      {
        key: "cve:CVE-2099-0001",
        title: "架空の注意喚起 (CVE-2099-0001)",
        cveIds: ["CVE-2099-0001"],
        reasons: ["kev_new", "official_and_research", "domestic"],
        official: true,
        research: true,
        sources: ["CISA KEV", "JPCERT/CC", "Cisco Talos"],
      },
    ]);
    // Also today は見出しとリンクだけ。見出しのタグは、そのままの文字で返す（画面が textContent で入れる）
    expect(body.also).toEqual([
      {
        key: "item:3",
        title: "<img src=x onerror=alert(1)> 架空の報道",
        url: "https://piyolog.hatenadiary.jp/entry/fictional",
        publishedAt: "2026-12-23T03:00:00.000Z",
        sources: ["piyolog"],
        official: false,
        research: false,
      },
      {
        key: "item:4",
        title: "javascript: のリンクを持つ架空の記事",
        url: "https://piyolog.hatenadiary.jp/entry/fictional-2",
        publishedAt: "2026-12-23T02:30:00.000Z",
        sources: ["piyolog"],
        official: false,
        research: false,
      },
    ]);
  });

  it("情報源が1つ落ちていれば、ほかの記事は返し、落ちていることを知らせる（攻撃テスト）", async () => {
    await seedPublished();
    await recordSuccess(d1.db, "jpcert", new Date("2026-12-15T21:00:00Z"), { etag: null, lastModified: null, saved: 1, rejected: 0 });
    await recordFailure(d1.db, "jpcert", NOW, "timeout");
    await recordSuccess(d1.db, "piyolog", NOW, { etag: null, lastModified: null, saved: 2, rejected: 0 });

    const { body } = await getJson<TodayResponse>("/api/today");
    expect(body.today).toHaveLength(1);
    expect(body.sources.find((s) => s.id === "jpcert")).toEqual({ id: "jpcert", name: "JPCERT/CC", ok: false, lastSuccessAt: "2026-12-15T21:00:00.000Z" });
    expect(body.sources.find((s) => s.id === "piyolog")).toMatchObject({ ok: true });
    // EPSS も情報源の1つとして状態を返す（seedPublished では問い合わせ先がなく失敗している）
    expect(body.sources.find((s) => s.id === "epss")).toMatchObject({ name: "FIRST EPSS", ok: false });
    // 失敗の理由の中身（timeout など）は画面に送らない
    expect(JSON.stringify(body.sources)).not.toContain("timeout");
  });

  it("書き込みはできない（POST は 404）", async () => {
    expect((await app.request("/api/today", { method: "POST" }, env)).status).toBe(404);
  });
});

describe("GET /api/incidents/:date/:key", () => {
  it("記事、事実（KEV）、時間軸を返す。解説はまだない", async () => {
    await seedPublished();
    const { status, body } = await getJson<IncidentResponse>(`/api/incidents/${DATE}/cve:CVE-2099-0001`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ date: DATE, key: "cve:CVE-2099-0001", section: "today", explanation: null, answer: null });
    expect(body.articles.map((a) => [a.source, a.tier])).toEqual([
      ["JPCERT/CC", "official"],
      ["Cisco Talos", "research"],
    ]);
    expect(body.facts.kev).toEqual([
      { cveId: "CVE-2099-0001", vendor: "Example Corp", product: "Example Mail Server", name: "架空の脆弱性", dateAdded: "2026-12-23", dueDate: "2027-01-13", ransomware: "Known" },
    ]);
    // 日付だけの点（KEV に載った日）は、同じ日の時刻つきの点より前に並ぶ
    expect(body.timeline.map((t) => [t.kind, t.at])).toEqual([
      ["kev_added", "2026-12-23"],
      ["article", "2026-12-23T01:00:00.000Z"],
      ["article", "2026-12-23T02:00:00.000Z"],
      ["kev_due", "2027-01-13"],
    ]);
  });

  it.each([
    ["日付の形が違う", `/api/incidents/2026-1-1/cve:CVE-2099-0001`],
    ["ID の形が違う", `/api/incidents/${DATE}/cve:CVE-2099-0001' OR '1'='1`],
    ["ない事件", `/api/incidents/${DATE}/item:999`],
  ])("%s ときは 404", async (_label, path) => {
    await seedPublished();
    expect((await app.request(path, {}, env)).status).toBe(404);
  });
});

describe("runMorning（Cron の流れ全体）", () => {
  it("情報源が1つ落ちていても、ほかの情報源から朝刊を作って確定する", async () => {
    const now = new Date("2026-12-21T21:00:00Z");
    const f = fakeFetch({
      "https://kev.example.com/kev.json": () => jsonResponse(kev),
      "https://rdf.example.com/rss.rdf": () => xmlResponse(rss1),
      // atom.example.com は応答しない
      "https://rss.example.com/feed": () => xmlResponse(rss2),
    });
    await runMorning(d1.db, { now, sources: TEST_SOURCES, fetchFn: f.fn, epss: { fetchFn: f.fn, source: TEST_EPSS } });

    const edition = await d1.db.prepare(`SELECT status FROM editions WHERE date = '2026-12-22'`).first<{ status: string }>();
    expect(edition?.status).toBe("published");
    // 記事の ID は、情報源の保存が終わった順で変わるので、見出しで確かめる
    const rows = await d1.db.prepare(`SELECT section AS s, title AS t FROM edition_incidents ORDER BY s DESC, position`).all<{ s: string; t: string }>();
    expect(rows.results).toEqual([
      { s: "today", t: "架空の注意喚起：Example Mail Server の脆弱性 (CVE-2099-0001)" },
      { s: "today", t: "Example Gateway Command Injection Vulnerability" },
      { s: "also", t: "架空の製品 Example Gateway に認証回避の脆弱性" },
      { s: "also", t: "<script>alert(1)</script><img src=x onerror=alert(2)> 見出しに書かれたタグ" },
    ]);
  });
});
