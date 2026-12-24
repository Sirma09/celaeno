import type { KevFact } from "./cluster";
import type { EpssScore } from "./epss";
import type { RankedIncident, Selection } from "./select";

/**
 * 朝刊の表（migrations/0002_edition.sql）の読み書き。
 * 考え方は src/worker/db.ts と同じ。値は必ずプレースホルダーで渡し、何度実行しても結果が同じになるように書く。
 */

/** その日の記事（items 表の行）。情報源の段は、呼ぶ側が情報源の一覧から付ける */
export type WindowItem = { itemId: number; sourceId: string; title: string; url: string; publishedAt: string };

/**
 * 初めて取得した時刻が (from, to] の記事のうち、公開日が publishedSince 以降のもの。
 * from と to は ISO 8601（UTC）。文字列の順が時刻の順になる。
 */
export async function loadWindowItems(db: D1Database, from: string, to: string, publishedSince: string): Promise<WindowItem[]> {
  const { results } = await db
    .prepare(
      `SELECT id AS itemId, source_id AS sourceId, title, url, published_at AS publishedAt
         FROM items
        WHERE first_seen_at > ?1 AND first_seen_at <= ?2 AND published_at >= ?3
        ORDER BY id`,
    )
    .bind(from, to, publishedSince)
    .all<WindowItem>();
  return results;
}

/**
 * KEV の項目を読む。次のどちらかに当たるもの。
 * - 新しく載った：初めて取得した時刻が (from, to] で、載った日が addedSince 以降
 * - 記事の見出しにある CVE 番号（cves）
 */
export async function loadKevFacts(
  db: D1Database,
  window: { from: string; to: string; addedSince: string },
  cves: readonly string[],
): Promise<Map<string, KevFact>> {
  const { results } = await db
    .prepare(
      `SELECT cve_id AS cveId, vendor, product, name, date_added AS dateAdded, due_date AS dueDate, ransomware,
              (first_seen_at > ?1 AND first_seen_at <= ?2 AND date_added >= ?3) AS isNew
         FROM kev_entries
        WHERE (first_seen_at > ?1 AND first_seen_at <= ?2 AND date_added >= ?3)
           OR cve_id IN (SELECT value FROM json_each(?4))`,
    )
    .bind(window.from, window.to, window.addedSince, JSON.stringify(cves))
    .all<Omit<KevFact, "isNew"> & { isNew: number }>();
  return new Map(results.map((r) => [r.cveId, { ...r, isNew: r.isNew === 1 }]));
}

/** EPSS の値を保存する。同じ CVE 番号は上書きする */
export async function saveEpssScores(db: D1Database, scores: readonly EpssScore[], now: Date): Promise<void> {
  if (scores.length === 0) return;
  await db
    .prepare(
      `INSERT INTO epss_scores (cve_id, epss, percentile, score_date, fetched_at)
       SELECT json_extract(value, '$.cveId'), json_extract(value, '$.epss'), json_extract(value, '$.percentile'),
              json_extract(value, '$.date'), ?1
         FROM json_each(?2) WHERE true
       ON CONFLICT (cve_id) DO UPDATE SET
         epss = excluded.epss, percentile = excluded.percentile,
         score_date = excluded.score_date, fetched_at = excluded.fetched_at`,
    )
    .bind(now.toISOString(), JSON.stringify(scores))
    .run();
}

export async function loadEpssScores(db: D1Database, cves: readonly string[]): Promise<Map<string, EpssScore>> {
  if (cves.length === 0) return new Map();
  const { results } = await db
    .prepare(
      `SELECT cve_id AS cveId, epss, percentile, score_date AS date
         FROM epss_scores
        WHERE cve_id IN (SELECT value FROM json_each(?1))`,
    )
    .bind(JSON.stringify(cves))
    .all<EpssScore>();
  return new Map(results.map((r) => [r.cveId, r]));
}

export type EditionRow = { date: string; cutoffAt: string; status: "draft" | "published"; publishedAt: string | null };

export async function getEdition(db: D1Database, date: string): Promise<EditionRow | null> {
  return db
    .prepare(`SELECT date, cutoff_at AS cutoffAt, status, published_at AS publishedAt FROM editions WHERE date = ?1`)
    .bind(date)
    .first<EditionRow>();
}

/** 画面に出す朝刊：確定したもののうち、いちばん新しいもの */
export async function getLatestPublishedEdition(db: D1Database): Promise<EditionRow | null> {
  return db
    .prepare(
      `SELECT date, cutoff_at AS cutoffAt, status, published_at AS publishedAt
         FROM editions WHERE status = 'published' ORDER BY date DESC LIMIT 1`,
    )
    .first<EditionRow>();
}

/**
 * 選んだ結果を、作成中（draft）の朝刊として保存する。
 * 3つの表への書き込みを db.batch で1回にまとめる。D1 の batch は全部成功するか、全部なかったことになる。
 * 同じ日の朝刊がすでにあれば、主キーの重複で失敗し、何も書き換えない。
 */
export async function saveDraftEdition(
  db: D1Database,
  edition: { date: string; cutoffAt: string; createdAt: string },
  selection: Selection,
  todayExplanation: "none" | "pending",
): Promise<void> {
  const rows = [
    ...selection.today.map((r, i) => toRow(r, "today", i, todayExplanation)),
    ...selection.also.map((r, i) => toRow(r, "also", i, "none")),
  ];
  const links = [...selection.today, ...selection.also].flatMap((r) => r.articles.map((a) => ({ key: r.key, itemId: a.itemId })));

  await db.batch([
    db
      .prepare(`INSERT INTO editions (date, cutoff_at, status, created_at) VALUES (?1, ?2, 'draft', ?3)`)
      .bind(edition.date, edition.cutoffAt, edition.createdAt),
    db
      .prepare(
        `INSERT INTO edition_incidents
           (date, incident_key, section, position, title, primary_item_id, cve_ids, reasons, official, research, explanation)
         SELECT ?1, json_extract(value, '$.key'), json_extract(value, '$.section'), json_extract(value, '$.position'),
                json_extract(value, '$.title'), json_extract(value, '$.primaryItemId'),
                json_extract(value, '$.cveIds'), json_extract(value, '$.reasons'),
                json_extract(value, '$.official'), json_extract(value, '$.research'), json_extract(value, '$.explanation')
           FROM json_each(?2)`,
      )
      .bind(edition.date, JSON.stringify(rows)),
    db
      .prepare(
        `INSERT INTO edition_articles (date, incident_key, item_id)
         SELECT ?1, json_extract(value, '$.key'), json_extract(value, '$.itemId') FROM json_each(?2)`,
      )
      .bind(edition.date, JSON.stringify(links)),
  ]);
}

function toRow(r: RankedIncident, section: "today" | "also", position: number, explanation: "none" | "pending") {
  return {
    key: r.key,
    section,
    position,
    title: r.title,
    primaryItemId: r.primaryItemId,
    cveIds: r.cveIds,
    reasons: r.reasons,
    official: r.official,
    research: r.research,
    explanation,
  };
}

/**
 * 朝刊を確定する（docs/design.md「データの流れ」の 7）。
 * まだ解説を作っていない事件（pending）は failed にする。画面では「見出しと原文へのリンク」だけになる。
 * すでに確定していれば、何も変えない。
 */
export async function publishEdition(db: D1Database, date: string, now: Date): Promise<void> {
  await db.batch([
    db.prepare(`UPDATE edition_incidents SET explanation = 'failed' WHERE date = ?1 AND explanation = 'pending'`).bind(date),
    db
      .prepare(`UPDATE editions SET status = 'published', published_at = ?2 WHERE date = ?1 AND status = 'draft'`)
      .bind(date, now.toISOString()),
  ]);
}

/** 朝刊の事件（edition_incidents 表の1行を読みやすくしたもの） */
export type EditionIncidentRow = {
  key: string;
  section: "today" | "also";
  position: number;
  title: string;
  primaryItemId: number | null;
  cveIds: string[];
  reasons: string[];
  official: boolean;
  research: boolean;
  explanation: "none" | "pending" | "ok" | "failed";
};

type RawIncidentRow = Omit<EditionIncidentRow, "cveIds" | "reasons" | "official" | "research"> & {
  cveIds: string;
  reasons: string;
  official: number;
  research: number;
};

const INCIDENT_COLUMNS = `incident_key AS key, section, position, title, primary_item_id AS primaryItemId,
  cve_ids AS cveIds, reasons, official, research, explanation`;

export async function listEditionIncidents(db: D1Database, date: string): Promise<EditionIncidentRow[]> {
  const { results } = await db
    .prepare(`SELECT ${INCIDENT_COLUMNS} FROM edition_incidents WHERE date = ?1 ORDER BY section DESC, position`)
    .bind(date)
    .all<RawIncidentRow>();
  return results.map(fromRawIncident);
}

export async function getEditionIncident(db: D1Database, date: string, key: string): Promise<EditionIncidentRow | null> {
  const row = await db
    .prepare(`SELECT ${INCIDENT_COLUMNS} FROM edition_incidents WHERE date = ?1 AND incident_key = ?2`)
    .bind(date, key)
    .first<RawIncidentRow>();
  return row === null ? null : fromRawIncident(row);
}

/** JSON の列を配列に戻す。自分で書いた値だが、形が違えば空にする */
function fromRawIncident(r: RawIncidentRow): EditionIncidentRow {
  return { ...r, cveIds: stringArray(r.cveIds), reasons: stringArray(r.reasons), official: r.official === 1, research: r.research === 1 };
}

function stringArray(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** 朝刊の事件に束ねた記事 */
export type EditionArticleRow = { key: string; itemId: number; sourceId: string; title: string; url: string; publishedAt: string };

export async function listEditionArticles(db: D1Database, date: string, key?: string): Promise<EditionArticleRow[]> {
  const { results } = await db
    .prepare(
      `SELECT ea.incident_key AS key, i.id AS itemId, i.source_id AS sourceId, i.title, i.url, i.published_at AS publishedAt
         FROM edition_articles ea JOIN items i ON i.id = ea.item_id
        WHERE ea.date = ?1 AND (?2 IS NULL OR ea.incident_key = ?2)
        ORDER BY i.published_at, i.id`,
    )
    .bind(date, key ?? null)
    .all<EditionArticleRow>();
  return results;
}

/** 記事画面の「事実」に出す KEV の項目 */
export async function listKevEntries(db: D1Database, cves: readonly string[]): Promise<Omit<KevFact, "isNew">[]> {
  if (cves.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT cve_id AS cveId, vendor, product, name, date_added AS dateAdded, due_date AS dueDate, ransomware
         FROM kev_entries WHERE cve_id IN (SELECT value FROM json_each(?1)) ORDER BY cve_id`,
    )
    .bind(JSON.stringify(cves))
    .all<Omit<KevFact, "isNew">>();
  return results;
}
