import Anthropic from "@anthropic-ai/sdk";
import { SETTINGS } from "../config";

/**
 * Claude API の呼び出し（docs/security.md「2. AIによる解説」）。
 *
 * - AI に道具を渡さない。リクエストに入れるのは、モデル名、上限のトークン数、指示（system）、資料（messages）、
 *   返す JSON の形（output_config.format）だけ。tools、tool_choice、mcp_servers、container は入れない
 * - API キーは Workers の secret（env.ANTHROPIC_API_KEY）から受け取る。コードと設定ファイルには書かない
 * - SDK のログと OpenTelemetry は切る。AI の入出力をログに残さない
 * - 拒否（refusal）されたら失敗にする。別のモデルでやり直す機能（fallbacks）は使わない（docs/adr/0011）
 *
 * テストでは ModelClient を偽物に差し替え、外部に通信しない（CI では AI の応答を固定の見本にする）。
 */

export type ModelRequest = {
  model: string;
  /** 指示。先に本番用のプロンプト（D1 の prompts 表）、後にコードに書いた決まりを置く */
  system: readonly string[];
  /** 資料（documents.ts の documentsMessage） */
  user: string;
  /** 返させる JSON の形 */
  schema: Record<string, unknown>;
  maxTokens: number;
};

export type ModelFailure =
  | "refusal" // 安全のために断られた
  | "max_tokens" // 上限で途中まで
  | "unexpected_stop" // それ以外の理由で止まった
  | "no_text" // 文字の返事がない
  | "rate_limited"
  | "auth_error"
  | "api_error"
  | "connection_error";

export type ModelResult = { ok: true; text: string } | { ok: false; reason: ModelFailure };

/** AI を1回呼ぶ関数。本番は createAnthropicModel、テストは固定の見本を返す偽物 */
export type ModelClient = (req: ModelRequest) => Promise<ModelResult>;

/** SDK に渡すリクエスト。ここに書いたもの以外は送らない（テストで、道具がないことを確かめる） */
export function toMessageParams(req: ModelRequest): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model: req.model,
    max_tokens: req.maxTokens,
    system: req.system.map((text) => ({ type: "text", text })),
    messages: [{ role: "user", content: req.user }],
    output_config: { format: { type: "json_schema", schema: req.schema } },
  };
}

/** 返事から、JSON の文字を取り出す。最後まで書き終えた（end_turn）ときだけ使う */
export function fromMessage(msg: Anthropic.Message): ModelResult {
  if (msg.stop_reason === "refusal") return { ok: false, reason: "refusal" };
  if (msg.stop_reason === "max_tokens") return { ok: false, reason: "max_tokens" };
  if (msg.stop_reason !== "end_turn") return { ok: false, reason: "unexpected_stop" };
  const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  return text.trim() === "" ? { ok: false, reason: "no_text" } : { ok: true, text };
}

/**
 * @param fetchFn テストでだけ渡す（偽の fetch で、送る中身を確かめる）。省略すると Workers の fetch
 */
export function createAnthropicModel(apiKey: string, fetchFn?: typeof fetch): ModelClient {
  const client = new Anthropic({
    apiKey,
    // 環境変数の値（ANTHROPIC_AUTH_TOKEN、ANTHROPIC_BASE_URL）を読まないように、明示する
    authToken: null,
    baseURL: "https://api.anthropic.com",
    maxRetries: SETTINGS.aiMaxRetries,
    timeout: SETTINGS.aiTimeoutMs,
    logLevel: "off",
    openTelemetry: false,
    ...(fetchFn === undefined ? {} : { fetch: fetchFn }),
  });

  return async (req) => {
    try {
      return fromMessage(await client.messages.create(toMessageParams(req)));
    } catch (err) {
      // 失敗の種類だけを返す。エラーの中身（AI の入出力を含むことがある）は返さない
      if (err instanceof Anthropic.RateLimitError) return { ok: false, reason: "rate_limited" };
      if (err instanceof Anthropic.AuthenticationError) return { ok: false, reason: "auth_error" };
      if (err instanceof Anthropic.APIConnectionError) return { ok: false, reason: "connection_error" };
      return { ok: false, reason: "api_error" };
    }
  };
}
