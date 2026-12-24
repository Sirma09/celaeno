import { describe, expect, it } from "vitest";
import { app, type Bindings } from "../src/worker/app";

/**
 * 期待する CSP の全文。実装の定数は使わず、ここに直接書く。
 * 実装を書き換えたとき、テストも同じように書き換わってしまうと、誤りに気づけないため。
 * CSP を変えるときは、実装（src/worker/security-headers.ts）とこの文字列の両方を、意図して書き換える。
 */
const EXPECTED_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * 本物の ASSETS の代わり。渡した関数で応答を決める。
 * Fetcher には fetch 以外のメソッドもあるが、この Worker は fetch しか使わない。
 */
function fakeEnv(fetch: (req: Request) => Promise<Response>): Bindings {
  // このテストの道筋は DB を使わないので、空のものを入れておく
  return { ASSETS: { fetch } as unknown as Fetcher, DB: {} as D1Database };
}

const okAssets = fakeEnv(async () =>
  new Response("<!doctype html><title>CELAENO</title>", {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  }),
);

const missingAssets = fakeEnv(async () => new Response("Not Found", { status: 404 }));

const brokenAssets = fakeEnv(async () => {
  throw new Error("assets failed");
});

// Response.redirect() のヘッダーは、仕様で書き換え不可（immutable）と決まっている。
// 本物の ASSETS が書き換えられない応答を返した場合の代わりに使う。
const immutableAssets = fakeEnv(async () => Response.redirect("https://example.com/", 302));

// 本文のない応答（ブラウザのキャッシュが新しいとき）
const notModifiedAssets = fakeEnv(async () => new Response(null, { status: 304 }));

/** 付いていなければならないヘッダーをまとめて確かめる。CSP は全文の完全一致で比べる */
function expectSecurityHeaders(res: Response) {
  expect(res.headers.get("Content-Security-Policy")).toBe(EXPECTED_CSP);
  expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
}

describe("実際の応答の CSP", () => {
  it("unsafe-inline と unsafe-eval を含まない", async () => {
    const res = await app.request("/", {}, okAssets);
    const csp = res.headers.get("Content-Security-Policy");
    expect(csp).not.toBeNull();
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
  });

  it("外部のドメインを許可しない（許可する先は 'self' と 'none' だけ）", async () => {
    const res = await app.request("/", {}, okAssets);
    const sources = (res.headers.get("Content-Security-Policy") ?? "").split(";").flatMap((d) => d.trim().split(/\s+/).slice(1));
    expect(sources.length).toBeGreaterThan(0);
    for (const s of sources) expect(["'self'", "'none'"]).toContain(s);
  });
});

describe("すべての応答にセキュリティヘッダーが付く", () => {
  it("200: 画面のファイルを返したとき", async () => {
    const res = await app.request("/", {}, okAssets);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("CELAENO");
    expectSecurityHeaders(res);
  });

  it("200: HEAD でも付く", async () => {
    const res = await app.request("/", { method: "HEAD" }, okAssets);
    expect(res.status).toBe(200);
    expectSecurityHeaders(res);
  });

  it("書き換えられないヘッダーの応答でも付き、状態は変わらない", async () => {
    const res = await app.request("/", {}, immutableAssets);
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://example.com/");
    expectSecurityHeaders(res);
  });

  it("304: 本文のない応答でも付く", async () => {
    const res = await app.request("/", {}, notModifiedAssets);
    expect(res.status).toBe(304);
    expectSecurityHeaders(res);
  });

  it("404: ASSETS にファイルがないとき", async () => {
    const res = await app.request("/no-such-file", {}, missingAssets);
    expect(res.status).toBe(404);
    expectSecurityHeaders(res);
  });

  it("404: どのルートにも当たらないとき（POST）", async () => {
    const res = await app.request("/", { method: "POST" }, okAssets);
    expect(res.status).toBe(404);
    expectSecurityHeaders(res);
  });

  it("500: 処理の途中で失敗したとき", async () => {
    const res = await app.request("/", {}, brokenAssets);
    expect(res.status).toBe(500);
    expectSecurityHeaders(res);
  });

  it("500: エラーの中身を利用者に見せない", async () => {
    const res = await app.request("/", {}, brokenAssets);
    expect(await res.text()).not.toContain("assets failed");
  });
});
