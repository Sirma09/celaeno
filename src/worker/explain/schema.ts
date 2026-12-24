/**
 * AI が返す解説の形（JSON スキーマ）と、その検査（docs/security.md「解説の検査」の 1）。
 *
 * AI には、この形の JSON だけを返させる（Claude API の structured outputs）。
 * それでも、受け取った JSON は信用せず、型、件数、文字数をここで確かめる。
 *
 * 主張（Claim）は、本文、出典の資料 ID、根拠の引用の3つで1組。
 * 出典は資料 ID（S1、KEV など）で返させ、URL は書かせない。URL はデータベースから引く。
 */

export type Claim = { text: string; sourceId: string; quote: string };

/** AI が返す解説 */
export type GeneratedExplanation = {
  conclusions: Claim[];
  basics: Claim[];
  exam: Claim[];
  field: Claim[];
  /** たとえ。原文に根拠がないので、出典と引用はない（検査の 3 と 4 の対象外で、5 で確かめる） */
  analogies: string[];
  terms: { term: string; description: string }[];
  changes: Claim[];
  defender: Claim[];
};

/** 件数と文字数の上限。文字数はコードポイントで数える */
export const LIMITS = {
  conclusions: { min: 3, max: 3, chars: 120 },
  level: { min: 1, max: 5, chars: 300 },
  analogies: { min: 0, max: 2, chars: 200 },
  terms: { min: 0, max: 8, termChars: 40, descriptionChars: 160 },
  changes: { min: 0, max: 4, chars: 300 },
  defender: { min: 0, max: 4, chars: 300 },
  /** 根拠の引用。短すぎる引用（「の」など）はどこにでもあるので、根拠にならない */
  quote: { minChars: 8, maxChars: 300 },
} as const;

export const CLAIM_LISTS = ["conclusions", "basics", "exam", "field", "changes", "defender"] as const;
export type ClaimList = (typeof CLAIM_LISTS)[number];

/**
 * Claude API の structured outputs に渡す JSON スキーマ。
 * sourceId は、その回に渡した資料の ID だけを選べるようにする（enum）。
 * 件数や文字数の制限は、ここではなく validateExplanation で確かめる。
 */
export function explanationSchema(documentIds: readonly string[]): Record<string, unknown> {
  const claim = {
    type: "object",
    properties: {
      text: { type: "string" },
      sourceId: { type: "string", enum: [...documentIds] },
      quote: { type: "string" },
    },
    required: ["text", "sourceId", "quote"],
    additionalProperties: false,
  };
  const claims = { type: "array", items: claim };
  return {
    type: "object",
    properties: {
      conclusions: claims,
      basics: claims,
      exam: claims,
      field: claims,
      analogies: { type: "array", items: { type: "string" } },
      terms: {
        type: "array",
        items: {
          type: "object",
          properties: { term: { type: "string" }, description: { type: "string" } },
          required: ["term", "description"],
          additionalProperties: false,
        },
      },
      changes: claims,
      defender: claims,
    },
    required: ["conclusions", "basics", "exam", "field", "analogies", "terms", "changes", "defender"],
    additionalProperties: false,
  };
}

/** 文字数（コードポイントの数）。絵文字などのサロゲートペアも1文字に数える */
function length(s: string): number {
  return [...s].length;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function nonEmptyWithin(v: unknown, max: number): v is string {
  return typeof v === "string" && v.trim() !== "" && length(v) <= max;
}

function claimsWithin(v: unknown, limit: { min: number; max: number; chars: number }): v is Claim[] {
  if (!Array.isArray(v) || v.length < limit.min || v.length > limit.max) return false;
  return v.every(
    (c) =>
      isRecord(c) &&
      nonEmptyWithin(c.text, limit.chars) &&
      typeof c.sourceId === "string" &&
      typeof c.quote === "string" &&
      length(c.quote) >= LIMITS.quote.minChars &&
      length(c.quote) <= LIMITS.quote.maxChars,
  );
}

/**
 * 検査の 1：決めた形と文字数に合っているか。
 * 合っていれば GeneratedExplanation を返す（余分な項目は捨てる）。合っていなければ null。
 */
export function validateExplanation(data: unknown): GeneratedExplanation | null {
  if (!isRecord(data)) return null;
  const { conclusions, basics, exam, field, analogies, terms, changes, defender } = data;
  if (!claimsWithin(conclusions, LIMITS.conclusions)) return null;
  if (!claimsWithin(basics, LIMITS.level) || !claimsWithin(exam, LIMITS.level) || !claimsWithin(field, LIMITS.level)) return null;
  if (!claimsWithin(changes, LIMITS.changes) || !claimsWithin(defender, LIMITS.defender)) return null;

  if (!Array.isArray(analogies) || analogies.length > LIMITS.analogies.max) return null;
  if (!analogies.every((a) => nonEmptyWithin(a, LIMITS.analogies.chars))) return null;

  if (!Array.isArray(terms) || terms.length > LIMITS.terms.max) return null;
  if (!terms.every((t) => isRecord(t) && nonEmptyWithin(t.term, LIMITS.terms.termChars) && nonEmptyWithin(t.description, LIMITS.terms.descriptionChars))) {
    return null;
  }

  const pick = (list: Claim[]): Claim[] => list.map((c) => ({ text: c.text, sourceId: c.sourceId, quote: c.quote }));
  return {
    conclusions: pick(conclusions),
    basics: pick(basics),
    exam: pick(exam),
    field: pick(field),
    analogies: [...(analogies as string[])],
    terms: (terms as { term: string; description: string }[]).map((t) => ({ term: t.term, description: t.description })),
    changes: pick(changes),
    defender: pick(defender),
  };
}

/** 保存する解説の1文。根拠の引用は入れない（検査用で、画面には出さない） */
export type StoredClaim = { text: string; sourceId: string };

/** D1 の explanations.body に入れる形 */
export type StoredExplanation = {
  conclusions: StoredClaim[];
  levels: { basics: StoredClaim[]; exam: StoredClaim[]; field: StoredClaim[] };
  analogies: string[];
  terms: { term: string; description: string }[];
  changes: StoredClaim[];
  defender: StoredClaim[];
};

export function toStored(e: GeneratedExplanation): StoredExplanation {
  const strip = (list: Claim[]): StoredClaim[] => list.map((c) => ({ text: c.text, sourceId: c.sourceId }));
  return {
    conclusions: strip(e.conclusions),
    levels: { basics: strip(e.basics), exam: strip(e.exam), field: strip(e.field) },
    analogies: e.analogies,
    terms: e.terms,
    changes: strip(e.changes),
    defender: strip(e.defender),
  };
}

/** D1 から読んだ解説の JSON を戻す。自分で書いたものだが、形が違えば null（画面には出さない） */
export function parseStoredExplanation(json: string): StoredExplanation | null {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return null;
  }
  const claims = (x: unknown): x is StoredClaim[] =>
    Array.isArray(x) && x.every((c) => isRecord(c) && typeof c.text === "string" && typeof c.sourceId === "string");
  if (!isRecord(v) || !isRecord(v.levels)) return null;
  const { conclusions, levels, analogies, terms, changes, defender } = v as Record<string, unknown> & { levels: Record<string, unknown> };
  if (!claims(conclusions) || !claims(levels.basics) || !claims(levels.exam) || !claims(levels.field) || !claims(changes) || !claims(defender)) return null;
  if (!Array.isArray(analogies) || !analogies.every((a) => typeof a === "string")) return null;
  if (!Array.isArray(terms) || !terms.every((t) => isRecord(t) && typeof t.term === "string" && typeof t.description === "string")) return null;
  return {
    conclusions,
    levels: { basics: levels.basics, exam: levels.exam, field: levels.field },
    analogies: analogies as string[],
    terms: terms as { term: string; description: string }[],
    changes,
    defender,
  };
}

/** すべての主張を、どの欄のものかと一緒に並べる */
export function allClaims(e: GeneratedExplanation): { list: ClaimList; claim: Claim }[] {
  return CLAIM_LISTS.flatMap((list) => e[list].map((claim) => ({ list, claim })));
}
