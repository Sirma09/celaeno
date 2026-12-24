import type { AnswerView, CoverageConcept, CoverageResponse } from "../../shared/api";

/**
 * 自分の言葉で書いた解答（migrations/0004_answers.sql）と、Coverage（学んだ範囲）。
 * 値は必ずプレースホルダーで渡す（docs/security.md「4. 利用者と管理」）。
 */

/** 解答を保存する。空なら消す（書いた文を全部消したとき） */
export async function saveAnswer(db: D1Database, date: string, key: string, body: string, now: Date): Promise<AnswerView | null> {
  if (body.trim() === "") {
    await db.prepare(`DELETE FROM answers WHERE date = ?1 AND incident_key = ?2`).bind(date, key).run();
    return null;
  }
  const updatedAt = now.toISOString();
  await db
    .prepare(
      `INSERT INTO answers (date, incident_key, body, updated_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (date, incident_key) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
    )
    .bind(date, key, body, updatedAt)
    .run();
  return { body, updatedAt };
}

export async function loadAnswer(db: D1Database, date: string, key: string): Promise<AnswerView | null> {
  return db
    .prepare(`SELECT body, updated_at AS updatedAt FROM answers WHERE date = ?1 AND incident_key = ?2`)
    .bind(date, key)
    .first<AnswerView>();
}

/**
 * Coverage。概念辞典の用語ごとに、状態を決める。
 * - written：その用語が出た事件に、解答を書いた
 * - seen：確定した朝刊の解説に、その用語が出た
 * - not_yet：まだ出ていない
 * 分野と用語は、名前の順に並べる。
 */
export async function loadCoverage(db: D1Database): Promise<CoverageResponse> {
  const { results } = await db
    .prepare(
      `SELECT c.field, c.term,
              EXISTS (
                SELECT 1 FROM explanation_terms t
                  JOIN editions e ON e.date = t.date AND e.status = 'published'
                  JOIN answers a ON a.date = t.date AND a.incident_key = t.incident_key
                 WHERE t.term = c.term
              ) AS written,
              EXISTS (
                SELECT 1 FROM explanation_terms t
                  JOIN editions e ON e.date = t.date AND e.status = 'published'
                 WHERE t.term = c.term
              ) AS seen
         FROM concepts c
        ORDER BY c.field, c.term`,
    )
    .all<{ field: string; term: string; written: number; seen: number }>();

  const fields: CoverageResponse["fields"] = [];
  for (const r of results) {
    const status: CoverageConcept["status"] = r.written ? "written" : r.seen ? "seen" : "not_yet";
    let group = fields[fields.length - 1];
    if (group === undefined || group.field !== r.field) {
      group = { field: r.field, concepts: [] };
      fields.push(group);
    }
    group.concepts.push({ term: r.term, status });
  }
  return { fields };
}
