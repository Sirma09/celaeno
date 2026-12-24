import type { FeedItem } from "./collect/items";
import type { KevEntry } from "./collect/kev";

/**
 * 収集の D1 の読み書き。表の定義は migrations/0001_collect.sql（item_texts と KEV の概要は 0003_explain.sql）。
 * 朝刊の表は src/worker/edition/store.ts、解説の表は src/worker/explain/store.ts、解答の表は src/worker/answers/store.ts。
 *
 * - SQL の値は、必ずプレースホルダー（?1、?2 …）で渡す。文字列をつなげて SQL を作らない（docs/security.md「4. 利用者と管理」）
 * - 何度実行しても結果が同じになるように書く（冪等。docs/design.md「データの流れ」）。
 *   同じ記事は UNIQUE で1行にまとめ、中身が変わったときだけ書き換える
 */

/** 情報源の状態（source_state 表の1行） */
export type SourceState = {
  sourceId: string;
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  lastError: string | null;
  etag: string | null;
  lastModified: string | null;
  lastSaved: number;
  lastRejected: number;
};

/**
 * 記事を何件ずつ1つの SQL にまとめるか。
 * D1 は1回の呼び出しで使える SQL の数とプレースホルダーの数に上限がある。
 * そこで、記事の配列を JSON の文字列1つにして渡し、SQL の中で json_each を使って1行ずつに戻す。
 */
const ROWS_PER_STATEMENT = 500;

/** すべての情報源の状態を、1回の SQL で読む */
export async function loadSourceStates(db: D1Database): Promise<Map<string, SourceState>> {
  const { results } = await db
    .prepare(
      `SELECT source_id AS sourceId, last_attempt_at AS lastAttemptAt, last_success_at AS lastSuccessAt,
              last_error AS lastError, etag, last_modified AS lastModified,
              last_saved AS lastSaved, last_rejected AS lastRejected
         FROM source_state`,
    )
    .all<SourceState>();
  return new Map(results.map((s) => [s.sourceId, s]));
}

/**
 * 記事を保存する。同じ情報源の同じ URL は1行にまとめる。
 * 見出しか日付が変わったときだけ書き換え、first_seen_at は最初の値のまま残す。
 * 戻り値は、新しく入った行と書き換えた行の数。
 */
export async function saveItems(db: D1Database, sourceId: string, items: FeedItem[], now: Date): Promise<number> {
  let changed = 0;
  for (const chunk of chunks(items, ROWS_PER_STATEMENT)) {
    const result = await db
      .prepare(
        // INSERT ... SELECT に ON CONFLICT を付けるときは、SQLite の決まりで WHERE が必要（WHERE true）
        `INSERT INTO items (source_id, url, title, published_at, first_seen_at)
         SELECT ?1, json_extract(value, '$.url'), json_extract(value, '$.title'), json_extract(value, '$.publishedAt'), ?2
           FROM json_each(?3) WHERE true
         ON CONFLICT (source_id, url) DO UPDATE SET
           title = excluded.title,
           published_at = excluded.published_at
         WHERE items.title IS NOT excluded.title OR items.published_at IS NOT excluded.published_at`,
      )
      // 要約（summary）は items 表に入れないので、送らない
      .bind(sourceId, now.toISOString(), JSON.stringify(chunk.map(({ title, url, publishedAt }) => ({ title, url, publishedAt }))))
      .run();
    changed += result.meta.changes;
  }
  return changed;
}

/**
 * 記事の原文（文字だけにしたフィードの要約）を、解説の資料として一時的に保存する（PR 5、migrations/0003_explain.sql）。
 * 記事は (情報源, URL) で items 表の行を探して結びつける。毎朝の流れの最後に deleteItemTexts で消す。
 */
export async function saveItemTexts(db: D1Database, sourceId: string, texts: { url: string; text: string }[]): Promise<void> {
  for (const chunk of chunks(texts, ROWS_PER_STATEMENT)) {
    await db
      .prepare(
        `INSERT INTO item_texts (item_id, text)
         SELECT items.id, json_extract(value, '$.text')
           FROM json_each(?2) JOIN items ON items.source_id = ?1 AND items.url = json_extract(value, '$.url')
          WHERE true
         ON CONFLICT (item_id) DO UPDATE SET text = excluded.text WHERE item_texts.text IS NOT excluded.text`,
      )
      .bind(sourceId, JSON.stringify(chunk))
      .run();
  }
}

/** 記事の原文をすべて消す（docs/security.md「2. AIによる解説」の「原文は検査が終わったら消す」） */
export async function deleteItemTexts(db: D1Database): Promise<void> {
  await db.prepare(`DELETE FROM item_texts`).run();
}

/** KEV の項目を保存する。考え方は saveItems と同じ */
export async function saveKevEntries(db: D1Database, entries: KevEntry[], now: Date): Promise<number> {
  let changed = 0;
  for (const chunk of chunks(entries, ROWS_PER_STATEMENT)) {
    const result = await db
      .prepare(
        `INSERT INTO kev_entries
           (cve_id, vendor, product, name, date_added, due_date, ransomware, short_description, required_action, first_seen_at)
         SELECT json_extract(value, '$.cveId'), json_extract(value, '$.vendor'), json_extract(value, '$.product'),
                json_extract(value, '$.name'), json_extract(value, '$.dateAdded'), json_extract(value, '$.dueDate'),
                json_extract(value, '$.ransomware'), json_extract(value, '$.shortDescription'),
                json_extract(value, '$.requiredAction'), ?1
           FROM json_each(?2) WHERE true
         ON CONFLICT (cve_id) DO UPDATE SET
           vendor = excluded.vendor, product = excluded.product, name = excluded.name,
           date_added = excluded.date_added, due_date = excluded.due_date, ransomware = excluded.ransomware,
           short_description = excluded.short_description, required_action = excluded.required_action
         WHERE kev_entries.vendor IS NOT excluded.vendor OR kev_entries.product IS NOT excluded.product
            OR kev_entries.name IS NOT excluded.name OR kev_entries.date_added IS NOT excluded.date_added
            OR kev_entries.due_date IS NOT excluded.due_date OR kev_entries.ransomware IS NOT excluded.ransomware
            OR kev_entries.short_description IS NOT excluded.short_description
            OR kev_entries.required_action IS NOT excluded.required_action`,
      )
      .bind(now.toISOString(), JSON.stringify(chunk))
      .run();
    changed += result.meta.changes;
  }
  return changed;
}

/** 成功を記録する。失敗の理由を消し、条件付きリクエスト用の値を新しくする */
export async function recordSuccess(
  db: D1Database,
  sourceId: string,
  now: Date,
  info: { etag: string | null; lastModified: string | null; saved: number; rejected: number },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO source_state (source_id, last_attempt_at, last_success_at, last_error, etag, last_modified, last_saved, last_rejected)
       VALUES (?1, ?2, ?2, NULL, ?3, ?4, ?5, ?6)
       ON CONFLICT (source_id) DO UPDATE SET
         last_attempt_at = excluded.last_attempt_at,
         last_success_at = excluded.last_success_at,
         last_error = NULL,
         etag = excluded.etag,
         last_modified = excluded.last_modified,
         last_saved = excluded.last_saved,
         last_rejected = excluded.last_rejected`,
    )
    .bind(sourceId, now.toISOString(), info.etag, info.lastModified, info.saved, info.rejected)
    .run();
}

/**
 * 失敗を記録する。最後に成功した時刻と、条件付きリクエスト用の値は残す。
 * error には理由の分類（"timeout" など）だけを入れ、応答の中身は入れない。
 */
export async function recordFailure(db: D1Database, sourceId: string, now: Date, error: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO source_state (source_id, last_attempt_at, last_error)
       VALUES (?1, ?2, ?3)
       ON CONFLICT (source_id) DO UPDATE SET
         last_attempt_at = excluded.last_attempt_at,
         last_error = excluded.last_error`,
    )
    .bind(sourceId, now.toISOString(), error)
    .run();
}

/** 一覧の画面に出す記事（新しい順） */
export type ListedItem = { sourceId: string; title: string; url: string; publishedAt: string };

export async function listRecentItems(db: D1Database, limit: number): Promise<ListedItem[]> {
  const { results } = await db
    .prepare(
      `SELECT source_id AS sourceId, title, url, published_at AS publishedAt
         FROM items
        ORDER BY published_at DESC, id DESC
        LIMIT ?1`,
    )
    .bind(limit)
    .all<ListedItem>();
  return results;
}

/** 配列を size 件ずつに分ける */
function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
