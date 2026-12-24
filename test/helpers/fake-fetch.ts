import type { FetchFn } from "../../src/worker/collect/safe-fetch";

/**
 * 本物の fetch の代わり。URL ごとに、決まった応答を返す。外部には通信しない。
 *
 *   const f = fakeFetch({ "https://feeds.example.com/rss": () => xmlResponse(RSS) });
 *   await safeFetch("https://feeds.example.com/rss", { fetchFn: f.fn, ... });
 *   f.calls  // 呼ばれた URL と、渡された設定（ヘッダーなど）の記録
 *
 * 登録していない URL が呼ばれたら、接続できなかったときと同じように例外を投げる。
 */
export type Route = (init: RequestInit) => Response | Promise<Response>;

export function fakeFetch(routes: Record<string, Route>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn: FetchFn = async (url, init) => {
    calls.push({ url, init });
    const route = routes[url];
    if (route === undefined) throw new TypeError(`fetch failed (fake: no route for ${url})`);
    return route(init);
  };
  return { fn, calls };
}

export function xmlResponse(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { status: 200, headers: { "Content-Type": "application/xml", ...headers } });
}

export function jsonResponse(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { status: 200, headers: { "Content-Type": "application/json", ...headers } });
}

/** 転送の応答。Location に転送先を入れる */
export function redirectResponse(location: string, status = 302): Response {
  return new Response(null, { status, headers: { Location: location } });
}

/**
 * 応答が返ってこない fetch。signal が中断されたときだけ、本物の fetch と同じように AbortError で失敗する。
 */
export const hangingFetch: Route = (init) =>
  new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });

/** ヘッダーまでは返るが、本文が最初の少しだけで、いつまでも終わらない応答 */
export function endlessResponse(): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("<rss>"));
      // close() を呼ばないので、続きを待ち続ける
    },
  });
  return new Response(body, { status: 200 });
}

/**
 * 読むたびに chunkBytes ずつ、終わりなく本文を送り続ける応答。
 * Content-Length は付けない（大きさを前もって知らせない相手を想定する）。
 */
export function unlimitedResponse(chunkBytes = 64 * 1024): Response {
  const chunk = new Uint8Array(chunkBytes).fill(0x61); // "a"
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(chunk);
    },
  });
  return new Response(body, { status: 200 });
}

/**
 * ms ミリ秒たってから make() の応答を返す fetch。遅い相手の代わり。
 * 途中で signal が中断されたら、本物の fetch と同じように AbortError で失敗する。
 * 仮想タイマー（vi.useFakeTimers）と組み合わせると、実際には待たずに時間を進められる。
 */
export function delayed(ms: number, make: () => Response): Route {
  return (init) =>
    new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(make()), ms);
      init.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new DOMException("aborted", "AbortError"));
      });
    });
}

/**
 * 本文の取り消し（cancel）が、いつまでも終わらない応答。
 * 使わない応答を捨てるときに、cancel を待ち続けて止まらないかを確かめる。
 * chunks を渡さなければ、本文は空のまま閉じない。
 */
export function neverCancelResponse(status: number, headers: Record<string, string> = {}, chunks: Uint8Array[] = []): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
    },
    cancel() {
      // 終わらない Promise を返すので、cancel() を await するといつまでも返らない
      return new Promise<void>(() => {});
    },
  });
  return new Response(body, { status, headers });
}

/**
 * ちょうど totalBytes バイトの本文を、chunkBytes ずつに分けて送り、最後に閉じる応答。
 * Content-Length は付けない（読みながら数える処理だけで上限を確かめるため）。
 */
export function finiteResponse(totalBytes: number, chunkBytes = 100): Response {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) {
        controller.close();
        return;
      }
      const size = Math.min(chunkBytes, totalBytes - sent);
      controller.enqueue(new Uint8Array(size).fill(0x61)); // "a"
      sent += size;
    },
  });
  return new Response(body, { status: 200 });
}
