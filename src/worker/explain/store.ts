import { DAILY_AI_CALL_LIMIT } from "../config";
import type { DocumentRef } from "./documents";
import type { StoredExplanation } from "./schema";

/**
 * 解説の表（migrations/0003_explain.sql）の読み書き。値は必ずプレースホルダーで渡す。
 */

export type Prompts = { explain: string; judge: string };

/** 本番用のプロンプトを読む。どちらかがなければ null（解説を作らない） */
export async function loadPrompts(db: D1Database): Promise<Prompts | null> {
  const { results } = await db.prepare(`SELECT name, body FROM prompts WHERE name IN ('explain', 'judge')`).all<{ name: string; body: string }>();
  const byName = new Map(results.map((r) => [r.name, r.body]));
  const explain = byName.get("explain");
  const judge = byName.get("judge");
  if (explain === undefined || judge === undefined || explain.trim() === "" || judge.trim() === "") return null;
  return { explain, judge };
}

/**
 * AI を1回呼ぶ前に、その日の回数を1つ増やす。上限に達していれば増やさずに false を返す。
 * 1つの SQL で「数える」と「増やす」を同時に行うので、並んで動いても上限を超えない。
 */
export async function reserveAiCall(db: D1Database, date: string, limit: number = DAILY_AI_CALL_LIMIT): Promise<boolean> {
  if (limit <= 0) return false;
  const row = await db
    .prepare(
      `INSERT INTO ai_usage (date, calls) VALUES (?1, 1)
       ON CONFLICT (date) DO UPDATE SET calls = calls + 1 WHERE ai_usage.calls < ?2
       RETURNING calls`,
    )
    .bind(date, limit)
    .first<{ calls: number }>();
  return row !== null;
}

export async function aiCallsOn(db: D1Database, date: string): Promise<number> {
  const row = await db.prepare(`SELECT calls FROM ai_usage WHERE date = ?1`).bind(date).first<{ calls: number }>();
  return row?.calls ?? 0;
}

/** 事件に束ねた記事のうち、原文（item_texts）があるもの */
export type IncidentText = { itemId: number; sourceId: string; title: string; publishedAt: string; text: string };

export async function loadIncidentTexts(db: D1Database, date: string, key: string): Promise<IncidentText[]> {
  const { results } = await db
    .prepare(
      `SELECT i.id AS itemId, i.source_id AS sourceId, i.title, i.published_at AS publishedAt, t.text
         FROM edition_articles ea
         JOIN items i ON i.id = ea.item_id
         JOIN item_texts t ON t.item_id = i.id
        WHERE ea.date = ?1 AND ea.incident_key = ?2
        ORDER BY i.id`,
    )
    .bind(date, key)
    .all<IncidentText>();
  return results;
}

/** 資料に使う KEV の項目（概要と、求められる対応を含む） */
export type KevDetail = {
  cveId: string;
  vendor: string;
  product: string;
  name: string;
  dateAdded: string;
  dueDate: string | null;
  ransomware: string | null;
  shortDescription: string | null;
  requiredAction: string | null;
};

export async function loadKevDetails(db: D1Database, cves: readonly string[]): Promise<KevDetail[]> {
  if (cves.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT cve_id AS cveId, vendor, product, name, date_added AS dateAdded, due_date AS dueDate, ransomware,
              short_description AS shortDescription, required_action AS requiredAction
         FROM kev_entries WHERE cve_id IN (SELECT value FROM json_each(?1)) ORDER BY cve_id`,
    )
    .bind(JSON.stringify(cves))
    .all<KevDetail>();
  return results;
}

/**
 * 検査に通った解説を保存し、事件の状態を ok にする。1回の db.batch で行う。
 * 同じ事件の解説がすでにあれば、上書きしない（冪等）。
 */
export async function saveExplanation(
  db: D1Database,
  row: { date: string; key: string; body: StoredExplanation; documents: Record<string, DocumentRef>; model: string; judgeModel: string; createdAt: string },
): Promise<void> {
  await db.batch([
    db
      .prepare(
        `INSERT INTO explanations (date, incident_key, body, documents, model, judge_model, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (date, incident_key) DO NOTHING`,
      )
      .bind(row.date, row.key, JSON.stringify(row.body), JSON.stringify(row.documents), row.model, row.judgeModel, row.createdAt),
    db
      .prepare(
        `INSERT INTO explanation_terms (date, incident_key, term)
         SELECT ?1, ?2, value FROM json_each(?3) WHERE true
         ON CONFLICT (date, incident_key, term) DO NOTHING`,
      )
      .bind(row.date, row.key, JSON.stringify([...new Set(row.body.terms.map((t) => t.term))])),
    db
      .prepare(`UPDATE edition_incidents SET explanation = 'ok' WHERE date = ?1 AND incident_key = ?2 AND explanation = 'pending'`)
      .bind(row.date, row.key),
  ]);
}

/** 解説を作れなかった、または検査に落ちた事件を failed にする */
export async function markExplanationFailed(db: D1Database, date: string, key: string): Promise<void> {
  await db
    .prepare(`UPDATE edition_incidents SET explanation = 'failed' WHERE date = ?1 AND incident_key = ?2 AND explanation = 'pending'`)
    .bind(date, key)
    .run();
}

export async function loadExplanation(
  db: D1Database,
  date: string,
  key: string,
): Promise<{ body: string; documents: string } | null> {
  return db
    .prepare(`SELECT body, documents FROM explanations WHERE date = ?1 AND incident_key = ?2`)
    .bind(date, key)
    .first<{ body: string; documents: string }>();
}

/** 渡した用語のうち、概念辞典にあるもの */
export async function dictionaryTerms(db: D1Database, terms: readonly string[]): Promise<Set<string>> {
  if (terms.length === 0) return new Set();
  const { results } = await db
    .prepare(`SELECT term FROM concepts WHERE term IN (SELECT value FROM json_each(?1))`)
    .bind(JSON.stringify(terms))
    .all<{ term: string }>();
  return new Set(results.map((r) => r.term));
}
