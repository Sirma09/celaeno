import { describe, expect, it } from "vitest";
import { createAnthropicModel, toMessageParams, type ModelRequest } from "../src/worker/explain/model";

/**
 * Claude API の呼び出し（src/worker/explain/model.ts）。
 * 本物の API には通信しない。SDK に偽の fetch を渡し、送る中身と、返事の読み方を確かめる。
 * API キーはテスト用の架空の文字列。
 */

const FAKE_KEY = "test-key-not-a-real-secret";

const REQ: ModelRequest = {
  model: "claude-sonnet-5-5",
  system: ["本番用の指示（見本）", "コードの決まり"],
  user: "<documents>\n{}\n</documents>",
  schema: { type: "object", properties: {}, additionalProperties: false },
  maxTokens: 1000,
};

type Captured = { url: string; headers: Headers; body: Record<string, unknown> };

function message(stopReason: string, text = '{"ok":true}'): Response {
  const body = {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: REQ.model,
    content: text === "" ? [] : [{ type: "text", text }],
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  };
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

function fakeApi(respond: () => Response | Promise<Response>) {
  const calls: Captured[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return respond();
  }) as typeof fetch;
  return { fn, calls };
}

describe("toMessageParams（AI に道具を渡さない）", () => {
  it("モデル名、上限、指示、資料、返す形だけを送る", () => {
    const params = toMessageParams(REQ);
    expect(Object.keys(params).sort()).toEqual(["max_tokens", "messages", "model", "output_config", "system"]);
    expect(params).not.toHaveProperty("tools");
    expect(params).not.toHaveProperty("tool_choice");
    expect(params).not.toHaveProperty("mcp_servers");
    expect(params).not.toHaveProperty("container");
    expect(params.messages).toEqual([{ role: "user", content: REQ.user }]);
    expect(params.system).toEqual([
      { type: "text", text: "本番用の指示（見本）" },
      { type: "text", text: "コードの決まり" },
    ]);
  });
});

describe("createAnthropicModel", () => {
  it("api.anthropic.com に送り、API キーはヘッダーにだけ入れる。本文に道具はない。URL にキーを入れない", async () => {
    const api = fakeApi(() => message("end_turn"));
    const result = await createAnthropicModel(FAKE_KEY, api.fn)(REQ);
    expect(result).toEqual({ ok: true, text: '{"ok":true}' });

    expect(api.calls).toHaveLength(1);
    const call = api.calls[0]!;
    expect(new URL(call.url).origin).toBe("https://api.anthropic.com");
    expect(new URL(call.url).pathname).toBe("/v1/messages");
    // SDK 1.x は API キーを Authorization ヘッダーで送る
    expect(call.headers.get("authorization")).toBe(`Bearer ${FAKE_KEY}`);
    expect(JSON.stringify(call.body)).not.toContain(FAKE_KEY);
    expect(call.url).not.toContain(FAKE_KEY);
    expect(Object.keys(call.body).sort()).toEqual(["max_tokens", "messages", "model", "output_config", "system"]);
    expect(call.body.model).toBe("claude-sonnet-5-5");
  });

  it.each([
    ["refusal", "refusal"],
    ["max_tokens", "max_tokens"],
    ["tool_use", "unexpected_stop"],
    ["pause_turn", "unexpected_stop"],
  ])("止まった理由が %s なら失敗（%s）", async (stop, reason) => {
    const api = fakeApi(() => message(stop));
    expect(await createAnthropicModel(FAKE_KEY, api.fn)(REQ)).toEqual({ ok: false, reason });
  });

  it("文字の返事がなければ失敗", async () => {
    const api = fakeApi(() => message("end_turn", ""));
    expect(await createAnthropicModel(FAKE_KEY, api.fn)(REQ)).toEqual({ ok: false, reason: "no_text" });
  });

  it("認証の失敗は auth_error。やり直さない。エラーの中身は返さない", async () => {
    const api = fakeApi(
      () => new Response(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "secret detail" } }), { status: 401, headers: { "Content-Type": "application/json" } }),
    );
    const result = await createAnthropicModel(FAKE_KEY, api.fn)(REQ);
    expect(result).toEqual({ ok: false, reason: "auth_error" });
    expect(JSON.stringify(result)).not.toContain("secret detail");
    expect(api.calls).toHaveLength(1);
  });

  it("回数の制限（429）は、決めた回数だけやり直して rate_limited", async () => {
    const api = fakeApi(
      () =>
        new Response(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "x" } }), {
          status: 429,
          headers: { "Content-Type": "application/json", "retry-after-ms": "0" },
        }),
    );
    expect(await createAnthropicModel(FAKE_KEY, api.fn)(REQ)).toEqual({ ok: false, reason: "rate_limited" });
    // 最初の1回 + やり直し1回（SETTINGS.aiMaxRetries）
    expect(api.calls).toHaveLength(2);
  });
});
