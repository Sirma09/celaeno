import { allClaims, type GeneratedExplanation } from "./schema";

/**
 * 検査の 5：別の AI 呼び出しが、主張と根拠の食い違いを判定する（docs/security.md「解説の検査」）。
 *
 * 判定する AI には、主張とその根拠の引用、たとえだけを渡す。道具は渡さない。
 * 返事は「consistent（食い違いなし）」か「inconsistent（あり）」と、問題の一覧。
 * consistent で、問題が0件のときだけ合格にする。形が違う返事は不合格（迷ったら出さない）。
 */

export function judgeSchema(): Record<string, unknown> {
  return {
    type: "object",
    properties: {
      verdict: { type: "string", enum: ["consistent", "inconsistent"] },
      problems: {
        type: "array",
        items: {
          type: "object",
          properties: { id: { type: "string" }, reason: { type: "string" } },
          required: ["id", "reason"],
          additionalProperties: false,
        },
      },
    },
    required: ["verdict", "problems"],
    additionalProperties: false,
  };
}

/** 判定する AI への資料。主張には c1、c2…、たとえには a1、a2…の ID を付ける */
export function judgeMessage(e: GeneratedExplanation): string {
  const claims = allClaims(e).map(({ claim }, i) => ({ id: `c${i + 1}`, claim: claim.text, evidence: claim.quote }));
  const analogies = e.analogies.map((text, i) => ({ id: `a${i + 1}`, analogy: text }));
  const conclusions = e.conclusions.map((c) => c.text);
  return `<review>\n${JSON.stringify({ conclusions, claims, analogies })}\n</review>`;
}

/** 判定の返事を読む。合格なら true */
export function judgePassed(text: string): boolean {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return false;
  }
  if (typeof data !== "object" || data === null) return false;
  const r = data as Record<string, unknown>;
  return r.verdict === "consistent" && Array.isArray(r.problems) && r.problems.length === 0;
}
