import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SOURCES } from "../src/shared/sources";
import { loadSourceStates, saveItems } from "../src/worker/db";
import { app, type Bindings, ITEMS_LIMIT } from "../src/worker/app";
import * as main from "../src/worker/index";
import { createTestD1, type TestD1 } from "./helpers/d1";

/** Worker の入口（一覧の API と Cron）を、本物の D1（miniflare）で確かめる */

describe("Worker の main（src/worker/index.ts）", () => {
  it("default だけを export する（ほかを export すると、Workers が入口とみなして起動に失敗する）", () => {
    expect(Object.keys(main)).toEqual(["default"]);
  });
});

let d1: TestD1;
let env: Bindings;
beforeEach(async () => {
  d1 = await createTestD1();
  // このテストの道筋は ASSETS を使わないので、空のものを入れておく
  env = { ASSETS: {} as Fetcher, DB: d1.db };
});
afterEach(async () => {
  await d1.dispose();
});

describe("GET /api/items", () => {
  it("新しい順に、情報源名、見出し、URL、日付を返す", async () => {
    // 本番の情報源 ID で保存し、名前に置き換わることを確かめる。URL は架空のもの
    await saveItems(
      d1.db,
      "jpcert",
      [
        { title: "古い記事", url: "https://www.example.com/old", publishedAt: "2026-12-19T00:00:00.000Z" },
        { title: "新しい記事", url: "https://www.example.com/new", publishedAt: "2026-12-21T00:00:00.000Z" },
      ],
      new Date("2026-12-21T21:00:00Z"),
    );

    const res = await app.request("/api/items", {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    // API の応答にもセキュリティヘッダーが付く
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");

    expect(await res.json()).toEqual({
      items: [
        { source: "JPCERT/CC", title: "新しい記事", url: "https://www.example.com/new", publishedAt: "2026-12-21T00:00:00.000Z" },
        { source: "JPCERT/CC", title: "古い記事", url: "https://www.example.com/old", publishedAt: "2026-12-19T00:00:00.000Z" },
      ],
    });
  });

  it(`返す件数は ${ITEMS_LIMIT} 件まで`, async () => {
    const many = Array.from({ length: ITEMS_LIMIT + 3 }, (_, i) => ({
      title: `記事 ${i}`,
      url: `https://www.example.com/${i}`,
      publishedAt: new Date(Date.UTC(2026, 11, 1) + i * 60_000).toISOString(),
    }));
    await saveItems(d1.db, "jpcert", many, new Date("2026-12-21T21:00:00Z"));
    const body = (await (await app.request("/api/items", {}, env)).json()) as { items: unknown[] };
    expect(body.items).toHaveLength(ITEMS_LIMIT);
  });

  it("記事がなければ空の配列", async () => {
    expect(await (await app.request("/api/items", {}, env)).json()).toEqual({ items: [] });
  });

  it("書き込みや収集の開始はできない（POST は 404）", async () => {
    const res = await app.request("/api/items", { method: "POST" }, env);
    expect(res.status).toBe(404);
  });
});

describe("scheduled（Cron）", () => {
  it("本物の情報源すべてについて収集を試み、結果を状態に記録する", async () => {
    // テストでは本物の fetch を「失敗する関数」に差し替えている（test/setup.ts）。
    // そのため外部には通信せず、すべての情報源が network_error として記録される。
    // ここでは「Cron から収集が動き、情報源ごとに記録される」というつながりだけを確かめる
    const waits: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => waits.push(p), passThroughOnException: () => {} } as unknown as ExecutionContext;
    const controller = { scheduledTime: Date.UTC(2026, 11, 21, 21, 0, 0), cron: "0 21 * * *", noRetry: () => {} } as ScheduledController;

    await main.default.scheduled(controller, env, ctx);
    await Promise.all(waits);

    const states = await loadSourceStates(d1.db);
    expect([...states.keys()].sort()).toEqual(SOURCES.map((s) => s.id).sort());
    for (const s of states.values()) {
      expect(s).toMatchObject({ lastAttemptAt: "2026-12-21T21:00:00.000Z", lastError: "network_error", lastSuccessAt: null });
    }
  });
});
