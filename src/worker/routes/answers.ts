import { Hono, type Context } from "hono";
import { DATE_PATTERN, INCIDENT_KEY_PATTERN, type CoverageResponse } from "../../shared/api";
import { loadCoverage, saveAnswer } from "../answers/store";
import { SETTINGS } from "../config";
import { getEdition, getEditionIncident } from "../edition/store";
import type { Bindings } from "../env";

/**
 * 自分の言葉で書く欄と Coverage の API（PR 6）。
 *
 * - PUT /api/answers/:date/:key   解答を保存する（このアプリで唯一の書き込み）
 * - GET /api/coverage             分野ごとの概念と、その状態
 *
 * 書き込みは、docs/security.md「4. 利用者と管理」のとおり、Origin と入力を検査する。上から順に：
 *   1. Origin がこのサイトと同じ（ない、または違えば 403）。Sec-Fetch-Site があれば same-origin だけ
 *   2. Content-Type が application/json（違えば 415）
 *   3. Content-Length があり、上限以下（なければ 411、超えれば 413）
 *   4. 本文が {"body": 文字列} だけで、文字数が上限以下、制御文字なし（違えば 400）
 *   5. 日付と事件の ID の形、確定した朝刊の Today の事件であること（違えば 404）
 *
 * CORS のヘッダーは付けない。ほかのサイトの画面からの PUT は、ブラウザが事前確認（OPTIONS）で止める。
 * それでも届いた場合（ブラウザ以外から）に備えて、1 の検査を必ず行う。
 */
export const answerRoutes = new Hono<{ Bindings: Bindings }>();

/** 本文の上限（バイト）。JSON では1文字が最大12バイト（\ud83d\ude00 のような書き方）になるので、その分を見込む */
export const ANSWER_MAX_BYTES = SETTINGS.answerMaxChars * 12 + 64;

/** 改行とタブ以外の制御文字 */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

type Rejection = { status: 400 | 403 | 404 | 411 | 413 | 415; error: string };

function reject(c: Context, r: Rejection): Response {
  return c.json({ error: r.error }, r.status);
}

/** 1：同じサイトの画面から送られたか */
export function checkOrigin(req: Request): Rejection | null {
  const origin = req.headers.get("Origin");
  if (origin === null || origin !== new URL(req.url).origin) return { status: 403, error: "forbidden_origin" };
  const site = req.headers.get("Sec-Fetch-Site");
  if (site !== null && site !== "same-origin") return { status: 403, error: "forbidden_origin" };
  return null;
}

/** 2、3：本文を読む前の検査 */
function checkHeaders(req: Request): Rejection | null {
  const type = (req.headers.get("Content-Type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (type !== "application/json") return { status: 415, error: "unsupported_media_type" };
  const length = req.headers.get("Content-Length");
  if (length === null || !/^\d{1,9}$/.test(length)) return { status: 411, error: "length_required" };
  if (Number(length) > ANSWER_MAX_BYTES) return { status: 413, error: "too_large" };
  return null;
}

/** 4：本文の形。{"body": 文字列} だけを認める */
export function parseAnswerBody(raw: string): string | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const keys = Object.keys(data);
  if (keys.length !== 1 || keys[0] !== "body") return null;
  const body = (data as { body: unknown }).body;
  if (typeof body !== "string") return null;
  if ([...body].length > SETTINGS.answerMaxChars || CONTROL.test(body)) return null;
  return body;
}

answerRoutes.put("/answers/:date/:key", async (c) => {
  const req = c.req.raw;
  const early = checkOrigin(req) ?? checkHeaders(req);
  if (early !== null) return reject(c, early);

  // Content-Length を信じきらず、実際に読んだ大きさも確かめる
  const bytes = await req.arrayBuffer();
  if (bytes.byteLength > ANSWER_MAX_BYTES) return reject(c, { status: 413, error: "too_large" });
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return reject(c, { status: 400, error: "invalid_body" });
  }
  const body = parseAnswerBody(text);
  if (body === null) return reject(c, { status: 400, error: "invalid_body" });

  const date = c.req.param("date");
  const key = c.req.param("key");
  if (!DATE_PATTERN.test(date) || !INCIDENT_KEY_PATTERN.test(key)) return reject(c, { status: 404, error: "not_found" });
  const db = c.env.DB;
  const edition = await getEdition(db, date);
  const incident = await getEditionIncident(db, date, key);
  // 解答を書けるのは、確定した朝刊の Today の事件だけ（Also today には書く欄がない）
  if (edition?.status !== "published" || incident === null || incident.section !== "today") {
    return reject(c, { status: 404, error: "not_found" });
  }

  const saved = await saveAnswer(db, date, key, body, new Date());
  // ログには、保存したことだけを出す。解答の中身は出さない（個人データ）
  console.log(JSON.stringify({ event: "answer", date, key, saved: saved !== null }));
  return c.json({ answer: saved });
});

answerRoutes.get("/coverage", async (c) => c.json<CoverageResponse>(await loadCoverage(c.env.DB)));
