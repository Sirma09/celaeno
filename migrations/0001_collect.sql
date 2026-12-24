-- PR 3 収集の表。手元では npx wrangler d1 migrations apply celaeno --local で作る
-- テスト（test/helpers/d1.ts）も、このファイルを読んで同じ表を作る

-- 情報源ごとの状態。1つの情報源につき1行
CREATE TABLE source_state (
  source_id TEXT PRIMARY KEY,
  -- 最後に取得を試みた時刻（ISO 8601、UTC）
  last_attempt_at TEXT NOT NULL,
  -- 最後に成功した時刻。一度も成功していなければ NULL
  last_success_at TEXT,
  -- 最後の試みが失敗したときの理由（例 timeout、http_error 503）。成功したら NULL に戻す
  last_error TEXT,
  -- 条件付きリクエストに使う。成功したときだけ書き換える
  etag TEXT,
  last_modified TEXT,
  -- 最後に成功したときの件数。新しく入った、または変わった行の数と、捨てた件数
  last_saved INTEGER NOT NULL DEFAULT 0,
  last_rejected INTEGER NOT NULL DEFAULT 0
);

-- フィードの記事。本文は保存しない
CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  published_at TEXT NOT NULL,
  -- 初めて取得した時刻。同じ記事を取り直しても変えない
  first_seen_at TEXT NOT NULL,
  UNIQUE (source_id, url)
);

CREATE INDEX items_by_published_at ON items (published_at DESC);

-- CISA KEV の項目
CREATE TABLE kev_entries (
  cve_id TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  product TEXT NOT NULL,
  name TEXT NOT NULL,
  date_added TEXT NOT NULL,
  due_date TEXT,
  ransomware TEXT,
  first_seen_at TEXT NOT NULL
);
