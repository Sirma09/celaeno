import { ALLOWED_HOSTS, toAllowedUrl } from "../../shared/sources";

/**
 * 安全な取得処理（docs/security.md「1. 収集」）。
 *
 * fetch() をそのまま使わず、必ずこの関数を通す。ここで次のことを守る。
 * 1. 取得先は許可リストのホストだけ。https: だけ（toAllowedUrl）
 * 2. リダイレクトは自動で追わない。転送先も許可リストと照合し、最大 MAX_REDIRECTS 回まで
 * 3. 応答は読み込みながらバイト数を数え、上限を超えたら打ち切る
 * 4. リダイレクト、本文の読み込み、使わない応答の破棄を含めた全体に、TIMEOUT_MS の時間制限をかける。
 *    転送のたびに時間を戻さない。1つの期限（AbortController）を最後まで使う
 */

/** 転送（リダイレクト）を追う回数の上限 */
export const MAX_REDIRECTS = 2;

/** 1つの情報源の取得全体（転送、本文の読み込み、応答の破棄を含む）にかける時間の上限 */
export const TIMEOUT_MS = 10_000;

/**
 * 失敗の理由。D1 の情報源の状態（last_error）に、この文字列がそのまま入る。
 * 応答の中身（攻撃者が書けるもの）は入れない。
 */
export type FetchFailure =
  | "url_not_allowed" // 許可リストにない、https: でない、など
  | "redirect_not_allowed" // 転送先が許可リストにない
  | "too_many_redirects"
  | "http_error" // 200、転送以外の状態コード。条件付きリクエストを送っていないのに来た 304 も含む
  | "too_large"
  | "timeout"
  | "network_error";

export type FetchResult =
  | { ok: true; notModified: false; body: string; etag: string | null; lastModified: string | null }
  | { ok: true; notModified: true }
  | { ok: false; reason: FetchFailure; status?: number };

/** テストでは本物の fetch の代わりに、決まった応答を返す関数を渡す */
export type FetchFn = (input: string, init: RequestInit) => Promise<Response>;

export type SafeFetchOptions = {
  maxBytes: number;
  /** 省略すると ALLOWED_HOSTS。テストでは予約済みのホストを渡す */
  allowedHosts?: ReadonlySet<string>;
  /** 前回の取得で受け取った ETag。あれば If-None-Match を付ける（条件付きリクエスト） */
  etag?: string | null;
  /** 前回の取得で受け取った Last-Modified。あれば If-Modified-Since を付ける */
  lastModified?: string | null;
  fetchFn?: FetchFn;
  /** テストで短くするためだけに変える */
  timeoutMs?: number;
};

/** 取得の途中で失敗したことを表す。理由を持って safeFetch の外側まで戻る */
class SafeFetchError extends Error {
  constructor(
    readonly reason: FetchFailure,
    readonly status?: number,
  ) {
    super(reason);
  }
}

export async function safeFetch(url: string, options: SafeFetchOptions): Promise<FetchResult> {
  const fetchFn = options.fetchFn ?? fetch;
  const allowedHosts = options.allowedHosts ?? ALLOWED_HOSTS;

  // 時間制限。時間が来たら controller.abort() で、fetch と本文の読み込みを止める
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? TIMEOUT_MS);

  try {
    const first = toAllowedUrl(url, allowedHosts);
    if (first === null) throw new SafeFetchError("url_not_allowed");
    let current: string = first;

    const headers: Record<string, string> = { "User-Agent": "CELAENO feed reader" };
    if (options.etag) headers["If-None-Match"] = options.etag;
    if (options.lastModified) headers["If-Modified-Since"] = options.lastModified;
    // 304（変わっていない）は、条件付きリクエストを送ったときだけ意味がある
    const conditional = Boolean(options.etag || options.lastModified);
    const signal = controller.signal;

    // 最初の1回 + 転送を最大 MAX_REDIRECTS 回
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await callFetch(fetchFn, current, { headers, redirect: "manual", signal });

      if (isRedirect(res.status)) {
        await discardBody(res, signal);
        const location = res.headers.get("Location");
        // 相対 URL の転送先もあるので、今の URL を基準に組み立ててから照合する
        const next = location === null ? null : toAllowedUrl(location, allowedHosts, current);
        if (next === null) throw new SafeFetchError("redirect_not_allowed", res.status);
        current = next;
        continue;
      }

      if (res.status === 304 && conditional) {
        await discardBody(res, signal);
        return { ok: true, notModified: true };
      }

      // 200 以外は失敗。結果はもう決まっているので、破棄の待ちが時間切れになっても、この理由で返す
      if (res.status !== 200) {
        await discardBody(res, signal);
        throw new SafeFetchError("http_error", res.status);
      }

      const body = await readLimited(res, options.maxBytes, signal);
      return {
        ok: true,
        notModified: false,
        body,
        etag: res.headers.get("ETag"),
        lastModified: res.headers.get("Last-Modified"),
      };
    }
    throw new SafeFetchError("too_many_redirects");
  } catch (err) {
    if (err instanceof SafeFetchError) {
      return err.status === undefined ? { ok: false, reason: err.reason } : { ok: false, reason: err.reason, status: err.status };
    }
    // fetch が投げた例外（接続できない、時間切れで中断された、など）。中身は記録しない
    return { ok: false, reason: controller.signal.aborted ? "timeout" : "network_error" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * fetch を呼ぶ。時間切れで中断されたときは、例外の種類によらず timeout にする。
 * fetch が signal を無視して返ってこなくても、期限が来たらそこで待つのをやめる。
 */
async function callFetch(fetchFn: FetchFn, url: string, init: RequestInit & { signal: AbortSignal }): Promise<Response> {
  // 前の段階（応答の破棄など）で、すでに期限が来ていることがある
  if (init.signal.aborted) throw new SafeFetchError("timeout");
  let res: Response | undefined;
  try {
    res = await untilAborted(fetchFn(url, init), init.signal);
  } catch {
    throw new SafeFetchError(init.signal.aborted ? "timeout" : "network_error");
  }
  if (res === undefined) throw new SafeFetchError("timeout");
  return res;
}

/**
 * promise が終わるのを待つ。ただし期限（signal の中断）が来たら、そこで待つのをやめて undefined を返す。
 * promise が失敗したときは、その例外をそのまま投げる。
 */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);
  return new Promise<T | undefined>((resolve, reject) => {
    const onAbort = () => resolve(undefined);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/**
 * 使わない本文は読まずに捨てる（cancel）。接続を早く返すため。
 * cancel は相手のストリームしだいで終わらないことがあるので、待つのは期限までにする。
 */
async function discardBody(res: Response, signal: AbortSignal): Promise<void> {
  if (res.body === null) return;
  await cancelUntilAborted(() => res.body?.cancel(), signal);
}

/** 取り消し（cancel）を呼び、期限までだけ終わるのを待つ。失敗しても気にしない（捨てるだけなので） */
async function cancelUntilAborted(cancel: () => Promise<void> | undefined, signal: AbortSignal): Promise<void> {
  try {
    await untilAborted(cancel() ?? Promise.resolve(), signal);
  } catch {
    // 捨てるだけなので、失敗しても気にしない
  }
}

/**
 * 本文を、上限のバイト数まで読み込みながら受け取る。
 *
 * res.text() は全部を読み終えるまで返らず、途中で大きさを確かめられない。
 * そこで、ストリームから少しずつ読み、合計が上限を超えたらその場でやめる。
 */
async function readLimited(res: Response, maxBytes: number, signal: AbortSignal): Promise<string> {
  // Content-Length が上限を超えていれば、読む前にやめる。ただし偽ることもできるので、下でも数える
  const declared = Number(res.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discardBody(res, signal);
    throw new SafeFetchError("too_large");
  }
  if (res.body === null) return "";

  const reader = res.body.getReader();
  // 時間切れになったら読み込みを取り消す。待っている read() は done: true で返ってくる。
  // ここでは取り消しが終わるのを待たない（終わらないことがあるため）
  const onAbort = () => {
    reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", onAbort, { once: true });

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch {
        throw new SafeFetchError(signal.aborted ? "timeout" : "network_error");
      }
      // 取り消しによる終わりを、正常な終わりと取り違えないように、先に確かめる
      if (signal.aborted) throw new SafeFetchError("timeout");
      if (chunk.done) break;

      total += chunk.value.byteLength;
      if (total > maxBytes) {
        await cancelUntilAborted(() => reader.cancel(), signal);
        throw new SafeFetchError("too_large");
      }
      chunks.push(chunk.value);
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
  }

  // 受け取ったバイト列をつなげて、UTF-8 の文字列にする。読めないバイトは U+FFFD に置き換わる
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8").decode(bytes);
}
