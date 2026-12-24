import { afterEach, describe, expect, it, vi } from "vitest";
import { safeFetch, type SafeFetchOptions } from "../src/worker/collect/safe-fetch";
import {
  delayed,
  endlessResponse,
  fakeFetch,
  finiteResponse,
  hangingFetch,
  neverCancelResponse,
  redirectResponse,
  unlimitedResponse,
  xmlResponse,
} from "./helpers/fake-fetch";

/**
 * docs/security.md「必須の攻撃テスト」のうち、取得に関するもの。
 * すべて偽の fetch で動かし、外部には通信しない。
 */

const HOSTS: ReadonlySet<string> = new Set(["feeds.example.com", "cdn.example.com"]);
const FEED = "https://feeds.example.com/rss";

function options(fetchFn: SafeFetchOptions["fetchFn"], extra: Partial<SafeFetchOptions> = {}): SafeFetchOptions {
  return { maxBytes: 1024, allowedHosts: HOSTS, fetchFn, ...extra };
}

describe("取得先の検査：許可外は取得しない（fetch を呼ばない）", () => {
  it.each([
    ["許可リストにないホスト", "https://other.example.com/rss"],
    ["http:", "http://feeds.example.com/rss"],
    ["example.com.evil.example 型の紛らわしいホスト", "https://feeds.example.com.evil.example/rss"],
    ["ユーザー名で許可ホストに見せかける", "https://feeds.example.com@evil.example/rss"],
  ])("%s", async (_label, url) => {
    const f = fakeFetch({ [url]: () => xmlResponse("<rss/>") });
    const res = await safeFetch(url, options(f.fn));
    expect(res).toEqual({ ok: false, reason: "url_not_allowed" });
    expect(f.calls).toHaveLength(0);
  });
});

describe("正常な取得", () => {
  it("本文と ETag、Last-Modified を返す", async () => {
    const f = fakeFetch({
      [FEED]: () => xmlResponse("<rss/>", { ETag: '"v1"', "Last-Modified": "Sun, 20 Dec 2026 00:00:00 GMT" }),
    });
    const res = await safeFetch(FEED, options(f.fn));
    expect(res).toEqual({ ok: true, notModified: false, body: "<rss/>", etag: '"v1"', lastModified: "Sun, 20 Dec 2026 00:00:00 GMT" });
  });

  it("リダイレクトを自動で追わせない（redirect: manual）", async () => {
    const f = fakeFetch({ [FEED]: () => xmlResponse("<rss/>") });
    await safeFetch(FEED, options(f.fn));
    expect(f.calls[0]?.init.redirect).toBe("manual");
  });

  it("前回の ETag と Last-Modified を、条件付きリクエストのヘッダーとして送る", async () => {
    const f = fakeFetch({ [FEED]: () => new Response(null, { status: 304 }) });
    const res = await safeFetch(FEED, options(f.fn, { etag: '"v1"', lastModified: "Sun, 20 Dec 2026 00:00:00 GMT" }));
    expect(res).toEqual({ ok: true, notModified: true });
    const headers = f.calls[0]?.init.headers as Record<string, string>;
    expect(headers["If-None-Match"]).toBe('"v1"');
    expect(headers["If-Modified-Since"]).toBe("Sun, 20 Dec 2026 00:00:00 GMT");
  });

  it("条件付きリクエストを送っていないのに 304 が来たら、成功にしない", async () => {
    const f = fakeFetch({ [FEED]: () => new Response(null, { status: 304 }) });
    expect(await safeFetch(FEED, options(f.fn))).toEqual({ ok: false, reason: "http_error", status: 304 });
  });

  it("200 と 304 以外の状態コードは失敗", async () => {
    const f = fakeFetch({ [FEED]: () => new Response("busy", { status: 503 }) });
    expect(await safeFetch(FEED, options(f.fn))).toEqual({ ok: false, reason: "http_error", status: 503 });
  });

  it("接続できないときは network_error。例外の中身は返さない", async () => {
    const f = fakeFetch({});
    expect(await safeFetch(FEED, options(f.fn))).toEqual({ ok: false, reason: "network_error" });
  });
});

describe("リダイレクト", () => {
  it("許可リストのホストへの転送は追う", async () => {
    const moved = "https://cdn.example.com/rss";
    const f = fakeFetch({ [FEED]: () => redirectResponse(moved, 301), [moved]: () => xmlResponse("<rss/>") });
    const res = await safeFetch(FEED, options(f.fn));
    expect(res.ok).toBe(true);
    expect(f.calls.map((c) => c.url)).toEqual([FEED, moved]);
  });

  it("相対 URL の転送先も、組み立ててから照合して追う", async () => {
    const f = fakeFetch({ [FEED]: () => redirectResponse("/rss2"), "https://feeds.example.com/rss2": () => xmlResponse("<rss/>") });
    expect((await safeFetch(FEED, options(f.fn))).ok).toBe(true);
  });

  it.each([
    ["許可外のホスト", "https://evil.example/rss"],
    ["紛らわしいホスト", "https://feeds.example.com.evil.example/rss"],
    ["同じホストの http:", "http://feeds.example.com/rss"],
    ["内部の宛先（IP アドレス）", "https://192.0.2.10/rss"],
    ["プロトコル相対で別のホスト", "//evil.example/rss"],
  ])("%s への転送は追わない", async (_label, location) => {
    const f = fakeFetch({ [FEED]: () => redirectResponse(location) });
    const res = await safeFetch(FEED, options(f.fn));
    expect(res).toEqual({ ok: false, reason: "redirect_not_allowed", status: 302 });
    // 転送先には一度も取りに行っていない
    expect(f.calls.map((c) => c.url)).toEqual([FEED]);
  });

  it("Location のない転送は失敗", async () => {
    const f = fakeFetch({ [FEED]: () => new Response(null, { status: 302 }) });
    expect(await safeFetch(FEED, options(f.fn))).toEqual({ ok: false, reason: "redirect_not_allowed", status: 302 });
  });

  it("転送は2回まで。3回目は追わない", async () => {
    const f = fakeFetch({
      [FEED]: () => redirectResponse("https://feeds.example.com/1"),
      "https://feeds.example.com/1": () => redirectResponse("https://feeds.example.com/2"),
      "https://feeds.example.com/2": () => redirectResponse("https://feeds.example.com/3"),
      "https://feeds.example.com/3": () => xmlResponse("<rss/>"),
    });
    expect(await safeFetch(FEED, options(f.fn))).toEqual({ ok: false, reason: "too_many_redirects" });
    expect(f.calls).toHaveLength(3);
  });

  it("転送2回なら追う", async () => {
    const f = fakeFetch({
      [FEED]: () => redirectResponse("https://feeds.example.com/1"),
      "https://feeds.example.com/1": () => redirectResponse("https://feeds.example.com/2"),
      "https://feeds.example.com/2": () => xmlResponse("<rss/>"),
    });
    expect((await safeFetch(FEED, options(f.fn))).ok).toBe(true);
  });
});

describe("巨大な応答、終わらない応答は打ち切る", () => {
  it("Content-Length が上限を超えていれば、読む前にやめる", async () => {
    const f = fakeFetch({ [FEED]: () => xmlResponse("x", { "Content-Length": "999999" }) });
    expect(await safeFetch(FEED, options(f.fn))).toEqual({ ok: false, reason: "too_large" });
  });

  it("Content-Length がなくても、読みながら数えて上限で打ち切る", async () => {
    const f = fakeFetch({ [FEED]: () => unlimitedResponse(256) });
    expect(await safeFetch(FEED, options(f.fn, { maxBytes: 4096 }))).toEqual({ ok: false, reason: "too_large" });
  });

  it("Content-Length を小さく偽っても、実際のバイト数で打ち切る", async () => {
    const f = fakeFetch({
      [FEED]: () => {
        const res = unlimitedResponse(256);
        return new Response(res.body, { status: 200, headers: { "Content-Length": "10" } });
      },
    });
    expect(await safeFetch(FEED, options(f.fn, { maxBytes: 4096 }))).toEqual({ ok: false, reason: "too_large" });
  });

  it("上限を1バイトだけ超える、終わりのある応答も打ち切る（Content-Length なし）", async () => {
    const f = fakeFetch({ [FEED]: () => finiteResponse(1025) });
    expect(await safeFetch(FEED, options(f.fn, { maxBytes: 1024 }))).toEqual({ ok: false, reason: "too_large" });
  });

  it("上限ちょうどの、終わりのある応答は読める（Content-Length なし）", async () => {
    const f = fakeFetch({ [FEED]: () => finiteResponse(1024) });
    const res = await safeFetch(FEED, options(f.fn, { maxBytes: 1024 }));
    expect(res.ok && !res.notModified && res.body.length).toBe(1024);
  });

  it("上限ちょうどの大きさは読める", async () => {
    const body = "a".repeat(1024);
    const f = fakeFetch({ [FEED]: () => xmlResponse(body) });
    const res = await safeFetch(FEED, options(f.fn, { maxBytes: 1024 }));
    expect(res.ok && !res.notModified && res.body.length).toBe(1024);
  });

  it("本文が終わらない応答は、時間制限で打ち切る", async () => {
    const f = fakeFetch({ [FEED]: () => endlessResponse() });
    expect(await safeFetch(FEED, options(f.fn, { timeoutMs: 50 }))).toEqual({ ok: false, reason: "timeout" });
  });

  it("応答のヘッダーすら返ってこないときも、時間制限で打ち切る", async () => {
    const f = fakeFetch({ [FEED]: hangingFetch });
    expect(await safeFetch(FEED, options(f.fn, { timeoutMs: 50 }))).toEqual({ ok: false, reason: "timeout" });
  });

  it("時間制限は転送を含めた全体にかかる", async () => {
    const moved = "https://cdn.example.com/rss";
    const f = fakeFetch({ [FEED]: () => redirectResponse(moved), [moved]: hangingFetch });
    expect(await safeFetch(FEED, options(f.fn, { timeoutMs: 50 }))).toEqual({ ok: false, reason: "timeout" });
  });
});

describe("時間制限は、既定で全体10秒（仮想タイマーで確かめる）", () => {
  // 仮想タイマーでは、setTimeout が実際の時間ではなく vi.advanceTimersByTimeAsync で進む。
  // そのため、10秒のテストを一瞬で動かせる
  afterEach(() => {
    vi.useRealTimers();
  });

  /** safeFetch を始め、終わったかどうかを外から見られるようにする */
  function start(fetchFn: SafeFetchOptions["fetchFn"]) {
    const state: { done: boolean; result?: Awaited<ReturnType<typeof safeFetch>> } = { done: false };
    // timeoutMs を渡さないので、既定の時間制限が使われる
    void safeFetch(FEED, { maxBytes: 1024, allowedHosts: HOSTS, fetchFn }).then((r) => {
      state.done = true;
      state.result = r;
    });
    return state;
  }

  it("返ってこない相手は、ちょうど 10,000 ミリ秒で打ち切る", async () => {
    vi.useFakeTimers();
    const state = start(fakeFetch({ [FEED]: hangingFetch }).fn);

    // 既定の値は、実装の定数を使わず、ここに直接書く（定数を書き換えたときに気づけるように）
    await vi.advanceTimersByTimeAsync(9_999);
    expect(state.done).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(state.done).toBe(true);
    expect(state.result).toEqual({ ok: false, reason: "timeout" });
  });

  it("転送の前と後で時間を分けて使っても、合計が10秒を超えたら打ち切る（転送ごとに時間を戻さない）", async () => {
    vi.useFakeTimers();
    const moved = "https://cdn.example.com/rss";
    const f = fakeFetch({
      // 1回目：6秒かけて転送を返す。2回目：6秒かけて本文を返す。合計12秒
      [FEED]: delayed(6_000, () => redirectResponse(moved)),
      [moved]: delayed(6_000, () => xmlResponse("<rss/>")),
    });
    const state = start(f.fn);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(state.done).toBe(true);
    expect(state.result).toEqual({ ok: false, reason: "timeout" });
    // 転送先には取りに行っている（転送の後の4秒で打ち切られた）
    expect(f.calls.map((c) => c.url)).toEqual([FEED, moved]);
  });

  it("転送の前後の合計が10秒に収まれば成功する", async () => {
    vi.useFakeTimers();
    const moved = "https://cdn.example.com/rss";
    const f = fakeFetch({
      [FEED]: delayed(4_000, () => redirectResponse(moved)),
      [moved]: delayed(4_000, () => xmlResponse("<rss/>")),
    });
    const state = start(f.fn);

    await vi.advanceTimersByTimeAsync(8_000);
    expect(state.done).toBe(true);
    expect(state.result?.ok).toBe(true);
  });

  it("signal を無視して返ってこない fetch も、10秒で待つのをやめる", async () => {
    vi.useFakeTimers();
    const ignoresSignal = () => new Promise<Response>(() => {});
    const state = start(fakeFetch({ [FEED]: ignoresSignal }).fn);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(state.result).toEqual({ ok: false, reason: "timeout" });
  });
});

describe("応答の破棄（cancel）が終わらなくても、期限までしか待たない", () => {
  // どのテストも timeoutMs を 50 ミリ秒にしている。cancel を待ち続けると、テスト自体が終わらずに失敗する
  it("503 の本文の破棄が終わらなくても、http_error 503 を返す", async () => {
    const f = fakeFetch({ [FEED]: () => neverCancelResponse(503) });
    expect(await safeFetch(FEED, options(f.fn, { timeoutMs: 50 }))).toEqual({ ok: false, reason: "http_error", status: 503 });
  });

  // 304 は仕様で本文を持てない（new Response(本文, { status: 304 }) は例外になる）ので、このケースはない

  it("転送の本文の破棄が終わらないときは、時間切れにして転送先へは行かない", async () => {
    const moved = "https://cdn.example.com/rss";
    const f = fakeFetch({ [FEED]: () => neverCancelResponse(302, { Location: moved }), [moved]: () => xmlResponse("<rss/>") });
    expect(await safeFetch(FEED, options(f.fn, { timeoutMs: 50 }))).toEqual({ ok: false, reason: "timeout" });
    expect(f.calls.map((c) => c.url)).toEqual([FEED]);
  });

  it("Content-Length が大きすぎる応答の破棄が終わらなくても、too_large を返す", async () => {
    const f = fakeFetch({ [FEED]: () => neverCancelResponse(200, { "Content-Length": "999999" }) });
    expect(await safeFetch(FEED, options(f.fn, { timeoutMs: 50 }))).toEqual({ ok: false, reason: "too_large" });
  });

  it("読みながら上限を超えた応答の破棄が終わらなくても、too_large を返す", async () => {
    const f = fakeFetch({ [FEED]: () => neverCancelResponse(200, {}, [new Uint8Array(2048)]) });
    expect(await safeFetch(FEED, options(f.fn, { timeoutMs: 50 }))).toEqual({ ok: false, reason: "too_large" });
  });

  it("本文が終わらず、破棄も終わらない応答は、時間切れで打ち切る", async () => {
    const f = fakeFetch({ [FEED]: () => neverCancelResponse(200, {}, [new Uint8Array(10)]) });
    expect(await safeFetch(FEED, options(f.fn, { timeoutMs: 50 }))).toEqual({ ok: false, reason: "timeout" });
  });
});
