import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CoverageResponse, IncidentResponse } from "../src/shared/api";
import { app, type Bindings } from "../src/worker/app";
import { SETTINGS } from "../src/worker/config";
import { saveItems } from "../src/worker/db";
import { buildEdition } from "../src/worker/edition/edition";
import { publishEdition } from "../src/worker/edition/store";
import { ANSWER_MAX_BYTES } from "../src/worker/routes/answers";
import { createTestD1, type TestD1 } from "./helpers/d1";
import { fakeFetch } from "./helpers/fake-fetch";
import { TEST_EPSS } from "./helpers/test-sources";

/**
 * 自分の言葉で書く欄（PUT /api/answers/:date/:key）と Coverage（GET /api/coverage）。
 * 書き込みの API は「Origin と入力を検査する」（docs/security.md「4. 利用者と管理」）。その攻撃テストを含む。
 * 解答の文はすべて架空。
 */

const NOW = new Date("2026-12-23T21:00:00Z");
const DATE = "2026-12-24";
const TODAY_KEY = "cve:CVE-2099-0001";
const ALSO_KEY = "item:3";
const ORIGIN = "http://localhost";

let d1: TestD1;
let env: Bindings;
beforeEach(async () => {
  d1 = await createTestD1();
  env = { ASSETS: {} as Fetcher, DB: d1.db };
});
afterEach(async () => {
  await d1.dispose();
});

/** Today に1件（公式と研究）、Also today に1件（報道）の朝刊を作る。publish しなければ draft のまま */
async function seedEdition(publish = true): Promise<void> {
  await saveItems(d1.db, "jpcert", [{ title: "架空の注意喚起 (CVE-2099-0001)", url: "https://www.jpcert.or.jp/fictional/1.html", publishedAt: "2026-12-23T01:00:00.000Z" }], NOW);
  await saveItems(d1.db, "talos", [{ title: "Fictional analysis of CVE-2099-0001", url: "https://blog.talosintelligence.com/fictional-1/", publishedAt: "2026-12-23T02:00:00.000Z" }], NOW);
  await saveItems(d1.db, "piyolog", [{ title: "架空の報道", url: "https://piyolog.hatenadiary.jp/entry/fictional", publishedAt: "2026-12-23T03:00:00.000Z" }], NOW);
  await buildEdition(d1.db, { now: NOW, epss: { fetchFn: fakeFetch({}).fn, source: TEST_EPSS }, todayExplanation: "pending" });
  if (publish) await publishEdition(d1.db, DATE, NOW);
}

type PutOptions = { body?: string | Uint8Array; headers?: Record<string, string>; omit?: string[] };

/** ブラウザが同じサイトから送るのと同じ形の PUT。options で一部を壊す */
async function put(path: string, options: PutOptions = {}): Promise<Response> {
  const body = options.body ?? JSON.stringify({ body: "自分の言葉で書いた架空の解答" });
  const length = typeof body === "string" ? new TextEncoder().encode(body).byteLength : body.byteLength;
  const headers: Record<string, string> = {
    Origin: ORIGIN,
    "Sec-Fetch-Site": "same-origin",
    "Content-Type": "application/json",
    "Content-Length": String(length),
    ...options.headers,
  };
  for (const h of options.omit ?? []) delete headers[h];
  return app.request(path, { method: "PUT", headers, body }, env);
}

const PATH = `/api/answers/${DATE}/${TODAY_KEY}`;

async function answerCount(): Promise<number> {
  return (await d1.db.prepare(`SELECT COUNT(*) AS n FROM answers`).first<{ n: number }>())?.n ?? 0;
}

async function incident(key = TODAY_KEY): Promise<IncidentResponse> {
  return (await (await app.request(`/api/incidents/${DATE}/${key}`, {}, env)).json()) as IncidentResponse;
}

describe("PUT /api/answers（保存できる場合）", () => {
  it("保存し、記事の API が解答を返す。書き直すと上書きし、空にすると消す", async () => {
    await seedEdition();
    const res = await put(PATH);
    expect(res.status).toBe(200);
    expect((await incident()).answer).toMatchObject({ body: "自分の言葉で書いた架空の解答" });

    await put(PATH, { body: JSON.stringify({ body: "書き直した架空の解答" }) });
    expect((await incident()).answer?.body).toBe("書き直した架空の解答");
    expect(await answerCount()).toBe(1);

    await put(PATH, { body: JSON.stringify({ body: "  \n" }) });
    expect((await incident()).answer).toBeNull();
    expect(await answerCount()).toBe(0);
  });

  it("Content-Type に charset が付いていてもよい。Sec-Fetch-Site がなくても、Origin が同じならよい", async () => {
    await seedEdition();
    expect((await put(PATH, { headers: { "Content-Type": "application/json; charset=utf-8" }, omit: ["Sec-Fetch-Site"] })).status).toBe(200);
  });

  it("上限ちょうどの文字数（絵文字も1文字）は保存できる。改行とタブも使える", async () => {
    await seedEdition();
    const text = "😀".repeat(SETTINGS.answerMaxChars - 2) + "\n\t";
    expect((await put(PATH, { body: JSON.stringify({ body: text }) })).status).toBe(200);
    expect((await incident()).answer?.body).toBe(text);
  });

  it("SQL やタグに見える文字は、そのままの文字として保存する（攻撃テスト）", async () => {
    await seedEdition();
    const text = `'); DROP TABLE answers; -- <img src=x onerror=alert(1)>`;
    expect((await put(PATH, { body: JSON.stringify({ body: text }) })).status).toBe(200);
    expect((await incident()).answer?.body).toBe(text);
    expect(await answerCount()).toBe(1);
  });
});

describe("PUT /api/answers（Origin の検査：攻撃テスト）", () => {
  it.each<[string, PutOptions]>([
    ["Origin がない", { omit: ["Origin"] }],
    ["ほかのサイトの Origin", { headers: { Origin: "https://evil.example.com" } }],
    ["よく似たホストの Origin", { headers: { Origin: "http://localhost.evil.example" } }],
    ["Origin が null（サンドボックスなど）", { headers: { Origin: "null" } }],
    ["ほかのサイトからの送信（Sec-Fetch-Site）", { headers: { "Sec-Fetch-Site": "cross-site" } }],
    ["同じサイトの別のオリジン（Sec-Fetch-Site）", { headers: { "Sec-Fetch-Site": "same-site" } }],
  ])("%s なら 403 で、保存しない", async (_label, options) => {
    await seedEdition();
    const res = await put(PATH, options);
    expect(res.status).toBe(403);
    expect(await answerCount()).toBe(0);
  });

  it("事前確認（OPTIONS）に、ほかのサイトを許すヘッダーを返さない", async () => {
    const res = await app.request(PATH, { method: "OPTIONS", headers: { Origin: "https://evil.example.com", "Access-Control-Request-Method": "PUT" } }, env);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(res.headers.get("Access-Control-Allow-Methods")).toBeNull();
  });
});

describe("PUT /api/answers（入力の検査：攻撃テスト）", () => {
  it.each<[string, PutOptions, number]>([
    ["フォームの形（text/plain）", { headers: { "Content-Type": "text/plain" } }, 415],
    ["フォームの形（urlencoded）", { headers: { "Content-Type": "application/x-www-form-urlencoded" } }, 415],
    ["Content-Length がない", { omit: ["Content-Length"] }, 411],
    ["Content-Length が上限を超える", { headers: { "Content-Length": String(ANSWER_MAX_BYTES + 1) } }, 413],
    ["Content-Length より実際の本文が大きい", { body: JSON.stringify({ body: "a".repeat(ANSWER_MAX_BYTES) }), headers: { "Content-Length": "10" } }, 413],
    ["JSON でない", { body: "body=x" }, 400],
    ["文字列でない", { body: JSON.stringify({ body: 1 }) }, 400],
    ["配列", { body: JSON.stringify(["x"]) }, 400],
    ["余分な項目", { body: JSON.stringify({ body: "x", date: "2026-01-01" }) }, 400],
    ["文字数の上限を超える", { body: JSON.stringify({ body: "あ".repeat(SETTINGS.answerMaxChars + 1) }) }, 400],
    ["制御文字", { body: JSON.stringify({ body: "a\u0000b" }) }, 400],
    ["UTF-8 として正しくないバイト", { body: new Uint8Array([0x7b, 0x22, 0x62, 0x6f, 0x64, 0x79, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]) }, 400],
  ])("%s なら %i で、保存しない", async (_label, options, status) => {
    await seedEdition();
    expect((await put(PATH, options)).status).toBe(status);
    expect(await answerCount()).toBe(0);
  });

  it.each<[string, string]>([
    ["日付の形が違う", `/api/answers/2026-1-1/${TODAY_KEY}`],
    ["ID の形が違う", `/api/answers/${DATE}/${encodeURIComponent("cve:CVE-2099-0001' OR '1'='1")}`],
    ["ない事件", `/api/answers/${DATE}/item:999`],
    ["Also today の事件", `/api/answers/${DATE}/${ALSO_KEY}`],
  ])("%s なら 404", async (_label, path) => {
    await seedEdition();
    expect((await put(path)).status).toBe(404);
    expect(await answerCount()).toBe(0);
  });

  it("確定する前（draft）の朝刊には書けない", async () => {
    await seedEdition(false);
    expect((await put(PATH)).status).toBe(404);
  });

  it("解答を一覧で読む API はない", async () => {
    await seedEdition();
    await put(PATH);
    // API にない GET は ASSETS（画面のファイル）に回る。本番の ASSETS は、ないファイルに 404 を返す（wrangler.jsonc）
    env.ASSETS = { fetch: async () => new Response("Not Found", { status: 404 }) } as unknown as Fetcher;
    const res = await app.request(`/api/answers/${DATE}/${TODAY_KEY}`, {}, env);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("架空の解答");
  });

  it("Also today の記事の API は、解答を返さない", async () => {
    await seedEdition();
    expect((await incident(ALSO_KEY)).answer).toBeNull();
  });
});

describe("GET /api/coverage", () => {
  async function addTerms(date: string, key: string, terms: string[]): Promise<void> {
    for (const t of terms) {
      await d1.db.prepare(`INSERT INTO explanation_terms (date, incident_key, term) VALUES (?1, ?2, ?3)`).bind(date, key, t).run();
    }
  }

  it("概念辞典の用語ごとに、まだ・見た・書いた を分野ごとに返す", async () => {
    await d1.db
      .prepare(`INSERT INTO concepts (term, field) VALUES ('認証回避', '脆弱性の種類'), ('SQL インジェクション', '脆弱性の種類'), ('KEV', '情報源と指標'), ('EPSS', '情報源と指標')`)
      .run();
    await seedEdition();
    await addTerms(DATE, TODAY_KEY, ["認証回避", "KEV", "辞典にない用語"]);
    // 確定していない朝刊の用語は数えない
    await d1.db.prepare(`INSERT INTO editions (date, cutoff_at, status, created_at) VALUES ('2026-12-25', ?1, 'draft', ?1)`).bind(NOW.toISOString()).run();
    await addTerms("2026-12-25", TODAY_KEY, ["EPSS"]);

    let body = (await (await app.request("/api/coverage", {}, env)).json()) as CoverageResponse;
    expect(body).toEqual({
      fields: [
        { field: "情報源と指標", concepts: [{ term: "EPSS", status: "not_yet" }, { term: "KEV", status: "seen" }] },
        { field: "脆弱性の種類", concepts: [{ term: "SQL インジェクション", status: "not_yet" }, { term: "認証回避", status: "seen" }] },
      ],
    });

    await put(PATH);
    body = (await (await app.request("/api/coverage", {}, env)).json()) as CoverageResponse;
    expect(body.fields.flatMap((f) => f.concepts).filter((c) => c.status === "written").map((c) => c.term).sort()).toEqual(["KEV", "認証回避"]);
  });

  it("概念辞典が空なら、分野も空", async () => {
    expect(await (await app.request("/api/coverage", {}, env)).json()).toEqual({ fields: [] });
  });
});
