import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectAll } from "../src/worker/collect/collect";
import { loadSourceStates } from "../src/worker/db";
import { createTestD1, type TestD1 } from "./helpers/d1";
import { endlessResponse, fakeFetch, jsonResponse, type Route, unlimitedResponse, xmlResponse } from "./helpers/fake-fetch";
import { TEST_SOURCES } from "./helpers/test-sources";
import atom from "./fixtures/atom.xml?raw";
import kev from "./fixtures/kev.json?raw";
import rss1 from "./fixtures/rss1.rdf?raw";
import rss2 from "./fixtures/rss2.xml?raw";

/**
 * 収集を、本物の D1（miniflare）と偽の fetch で通しで動かす。
 * 「D1 に入る」「1つ落ちても、ほかが動く」（docs/design.md「PRの順番」PR 3 の完了の条件）を確かめる。
 */

const DAY1 = new Date("2026-12-21T21:00:00Z");
const DAY2 = new Date("2026-12-22T21:00:00Z");

/** 4つの情報源すべてが正常に返る状態。テストごとに一部を差し替える */
function healthyRoutes(): Record<string, Route> {
  return {
    "https://kev.example.com/kev.json": () => jsonResponse(kev, { ETag: '"kev-1"' }),
    "https://rdf.example.com/rss.rdf": () => xmlResponse(rss1, { "Last-Modified": "Mon, 21 Dec 2026 01:00:00 GMT" }),
    "https://atom.example.com/feed.xml": () => xmlResponse(atom, { ETag: '"atom-1"' }),
    "https://rss.example.com/feed": () => xmlResponse(rss2),
  };
}

let d1: TestD1;
beforeEach(async () => {
  d1 = await createTestD1();
});
afterEach(async () => {
  await d1.dispose();
});

async function countRows(table: "items" | "kev_entries"): Promise<number> {
  const row = await d1.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
  return row?.n ?? 0;
}

describe("すべての情報源が正常なとき", () => {
  it("記事と KEV が D1 に入り、情報源ごとに成功が記録される", async () => {
    const f = fakeFetch(healthyRoutes());
    const outcomes = await collectAll(d1.db, { now: DAY1, fetchFn: f.fn, sources: TEST_SOURCES });

    expect(outcomes).toEqual([
      { sourceId: "test-kev", ok: true, notModified: false, saved: 2, rejected: 2 },
      { sourceId: "test-rdf", ok: true, notModified: false, saved: 1, rejected: 0 },
      { sourceId: "test-atom", ok: true, notModified: false, saved: 2, rejected: 0 },
      // rss2.xml の5件：正常2件、広告1件（数えない）、javascript: と壊れた日付で2件を捨てる
      { sourceId: "test-rss", ok: true, notModified: false, saved: 2, rejected: 2 },
    ]);
    expect(await countRows("items")).toBe(5);
    expect(await countRows("kev_entries")).toBe(2);

    const states = await loadSourceStates(d1.db);
    expect(states.get("test-kev")).toMatchObject({
      lastAttemptAt: DAY1.toISOString(),
      lastSuccessAt: DAY1.toISOString(),
      lastError: null,
      etag: '"kev-1"',
    });
    expect(states.get("test-rdf")?.lastModified).toBe("Mon, 21 Dec 2026 01:00:00 GMT");
  });

  it("見出しのタグは、そのままの文字として保存される", async () => {
    const f = fakeFetch(healthyRoutes());
    await collectAll(d1.db, { now: DAY1, fetchFn: f.fn, sources: TEST_SOURCES });
    const row = await d1.db.prepare("SELECT title FROM items WHERE url = ?1").bind("https://rss.example.com/posts/tags-in-title").first<{ title: string }>();
    expect(row?.title).toBe("<script>alert(1)</script><img src=x onerror=alert(2)> 見出しに書かれたタグ");
  });

  it("広告の記事と javascript: のリンクは保存されない", async () => {
    const f = fakeFetch(healthyRoutes());
    await collectAll(d1.db, { now: DAY1, fetchFn: f.fn, sources: TEST_SOURCES });
    const { results } = await d1.db.prepare("SELECT url FROM items WHERE url LIKE '%sponsored%' OR url LIKE 'javascript:%'").all();
    expect(results).toHaveLength(0);
  });
});

describe("情報源が1つ落ちても、ほかは動く", () => {
  it.each([
    ["接続できない", (): Route => () => Promise.reject(new TypeError("fetch failed")), "network_error"],
    ["503 を返す", (): Route => () => new Response("busy", { status: 503 }), "http_error 503"],
    ["本文が終わらない", (): Route => () => endlessResponse(), "timeout"],
    ["DOCTYPE を含む", (): Route => () => xmlResponse(`<!DOCTYPE rss [<!ENTITY x "y">]><rss/>`), "xml_dtd_rejected"],
    ["XML が壊れている", (): Route => () => xmlResponse("<rss><channel>"), "parse_error"],
    ["許可外へ転送する", (): Route => () => new Response(null, { status: 302, headers: { Location: "https://evil.example/" } }), "redirect_not_allowed 302"],
    ["上限（1 MiB）を超える応答を返す", (): Route => () => unlimitedResponse(), "too_large"],
    ["条件付きリクエストを送っていないのに 304 を返す", (): Route => () => new Response(null, { status: 304 }), "http_error 304"],
  ])("Atom の情報源が「%s」とき", async (_label, makeRoute, expectedError) => {
    const routes = healthyRoutes();
    routes["https://atom.example.com/feed.xml"] = makeRoute();
    const f = fakeFetch(routes);

    const outcomes = await collectAll(d1.db, { now: DAY1, fetchFn: f.fn, sources: TEST_SOURCES, timeoutMs: 50 });

    // 落ちた情報源は失敗として記録される
    expect(outcomes.find((o) => o.sourceId === "test-atom")).toEqual({ sourceId: "test-atom", ok: false, error: expectedError });
    const states = await loadSourceStates(d1.db);
    expect(states.get("test-atom")).toMatchObject({ lastError: expectedError, lastSuccessAt: null });

    // ほかの3つは成功し、記事は入っている
    expect(outcomes.filter((o) => o.ok).map((o) => o.sourceId)).toEqual(["test-kev", "test-rdf", "test-rss"]);
    expect(await countRows("items")).toBe(3);
    expect(await countRows("kev_entries")).toBe(2);
  });

  it("KEV が壊れていても、フィードは保存される", async () => {
    const routes = healthyRoutes();
    routes["https://kev.example.com/kev.json"] = () => jsonResponse("{broken");
    const outcomes = await collectAll(d1.db, { now: DAY1, fetchFn: fakeFetch(routes).fn, sources: TEST_SOURCES });
    expect(outcomes[0]).toEqual({ sourceId: "test-kev", ok: false, error: "parse_error" });
    expect(await countRows("items")).toBe(5);
  });

  it("記事が全部壊れているフィードは、成功ではなく no_valid_items として記録する", async () => {
    const routes = healthyRoutes();
    routes["https://rss.example.com/feed"] = () =>
      xmlResponse(`<rss><channel><item><title>x</title><link>javascript:alert(1)</link><pubDate>bad</pubDate></item></channel></rss>`);
    const outcomes = await collectAll(d1.db, { now: DAY1, fetchFn: fakeFetch(routes).fn, sources: TEST_SOURCES });
    expect(outcomes[3]).toEqual({ sourceId: "test-rss", ok: false, error: "no_valid_items" });
  });
});

describe("何度動かしても結果が同じ（冪等）", () => {
  it("同じ内容で2回動かしても行は増えず、2回目に書き換わる行は0", async () => {
    await collectAll(d1.db, { now: DAY1, fetchFn: fakeFetch(healthyRoutes()).fn, sources: TEST_SOURCES });
    const outcomes = await collectAll(d1.db, { now: DAY2, fetchFn: fakeFetch(healthyRoutes()).fn, sources: TEST_SOURCES });

    expect(outcomes.map((o) => (o.ok ? o.saved : -1))).toEqual([0, 0, 0, 0]);
    expect(await countRows("items")).toBe(5);
    expect(await countRows("kev_entries")).toBe(2);
    // 初めて取得した時刻は、最初の値のまま
    const first = await d1.db.prepare("SELECT DISTINCT first_seen_at AS t FROM items").all<{ t: string }>();
    expect(first.results.map((r) => r.t)).toEqual([DAY1.toISOString()]);
  });

  it("見出しが変わった記事だけを書き換える", async () => {
    await collectAll(d1.db, { now: DAY1, fetchFn: fakeFetch(healthyRoutes()).fn, sources: TEST_SOURCES });
    const routes = healthyRoutes();
    routes["https://rdf.example.com/rss.rdf"] = () => xmlResponse(rss1.replace("架空の注意喚起", "【更新】架空の注意喚起"));
    const outcomes = await collectAll(d1.db, { now: DAY2, fetchFn: fakeFetch(routes).fn, sources: TEST_SOURCES });

    expect(outcomes[1]).toMatchObject({ sourceId: "test-rdf", ok: true, saved: 1 });
    const row = await d1.db.prepare("SELECT title, first_seen_at AS firstSeenAt FROM items WHERE source_id = 'test-rdf'").first<{ title: string; firstSeenAt: string }>();
    expect(row?.title.startsWith("【更新】")).toBe(true);
    expect(row?.firstSeenAt).toBe(DAY1.toISOString());
  });
});

describe("条件付きリクエストと、情報源の状態", () => {
  it("前回の ETag を送り、304 なら成功として記録して、記事はそのまま", async () => {
    await collectAll(d1.db, { now: DAY1, fetchFn: fakeFetch(healthyRoutes()).fn, sources: TEST_SOURCES });

    const routes = healthyRoutes();
    routes["https://kev.example.com/kev.json"] = (init) => {
      const sent = (init.headers as Record<string, string>)["If-None-Match"];
      return sent === '"kev-1"' ? new Response(null, { status: 304 }) : jsonResponse(kev);
    };
    const outcomes = await collectAll(d1.db, { now: DAY2, fetchFn: fakeFetch(routes).fn, sources: TEST_SOURCES });

    expect(outcomes[0]).toEqual({ sourceId: "test-kev", ok: true, notModified: true, saved: 0, rejected: 0 });
    const state = (await loadSourceStates(d1.db)).get("test-kev");
    expect(state).toMatchObject({ lastSuccessAt: DAY2.toISOString(), lastError: null, etag: '"kev-1"' });
    expect(await countRows("kev_entries")).toBe(2);
  });

  it("失敗しても、最後に成功した時刻と ETag は残る", async () => {
    await collectAll(d1.db, { now: DAY1, fetchFn: fakeFetch(healthyRoutes()).fn, sources: TEST_SOURCES });

    const routes = healthyRoutes();
    routes["https://atom.example.com/feed.xml"] = () => new Response("down", { status: 500 });
    await collectAll(d1.db, { now: DAY2, fetchFn: fakeFetch(routes).fn, sources: TEST_SOURCES });

    expect((await loadSourceStates(d1.db)).get("test-atom")).toMatchObject({
      lastAttemptAt: DAY2.toISOString(),
      lastSuccessAt: DAY1.toISOString(),
      lastError: "http_error 500",
      etag: '"atom-1"',
    });
  });

  it("解析に失敗したときは、新しい ETag を保存しない（翌日に 304 で直った内容を取り逃さないため）", async () => {
    await collectAll(d1.db, { now: DAY1, fetchFn: fakeFetch(healthyRoutes()).fn, sources: TEST_SOURCES });

    const routes = healthyRoutes();
    routes["https://atom.example.com/feed.xml"] = () => xmlResponse("<feed>", { ETag: '"atom-broken"' });
    await collectAll(d1.db, { now: DAY2, fetchFn: fakeFetch(routes).fn, sources: TEST_SOURCES });

    expect((await loadSourceStates(d1.db)).get("test-atom")?.etag).toBe('"atom-1"');
  });

  it("成功したら、前回の失敗の理由を消す", async () => {
    const routes = healthyRoutes();
    routes["https://atom.example.com/feed.xml"] = () => new Response("down", { status: 500 });
    await collectAll(d1.db, { now: DAY1, fetchFn: fakeFetch(routes).fn, sources: TEST_SOURCES });
    await collectAll(d1.db, { now: DAY2, fetchFn: fakeFetch(healthyRoutes()).fn, sources: TEST_SOURCES });

    expect((await loadSourceStates(d1.db)).get("test-atom")).toMatchObject({ lastError: null, lastSuccessAt: DAY2.toISOString() });
  });
});
