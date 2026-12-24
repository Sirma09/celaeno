-- PR 4 朝刊の表。手元では npx wrangler d1 migrations apply celaeno --local で作る
-- テスト（test/helpers/d1.ts）も、このファイルを読んで同じ表を作る
-- コメントと文字列の中に、文の区切りの記号を書かないこと（テストの読み込みが、そこで文を区切るため）

-- EPSS の値。CVE 番号ごとに最新の1行
CREATE TABLE epss_scores (
  cve_id TEXT PRIMARY KEY,
  epss REAL NOT NULL,
  percentile REAL NOT NULL,
  -- FIRST が計算した日（YYYY-MM-DD）
  score_date TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);

-- 朝刊。日本時間の日付ごとに1行
CREATE TABLE editions (
  date TEXT PRIMARY KEY,
  -- この朝刊の収集の時刻（Cron の予定の時刻、ISO 8601、UTC）
  cutoff_at TEXT NOT NULL,
  -- draft は作成中、published は確定。画面には published だけを出す
  status TEXT NOT NULL CHECK (status IN ('draft', 'published')),
  created_at TEXT NOT NULL,
  published_at TEXT
);

-- 朝刊の事件。section が today なら解説つき、also なら見出しとリンクだけ
CREATE TABLE edition_incidents (
  date TEXT NOT NULL,
  incident_key TEXT NOT NULL,
  section TEXT NOT NULL CHECK (section IN ('today', 'also')),
  -- section の中での順番（0 から）
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  -- 見出しに使った記事（items.id）。一覧ではこの記事にリンクする。KEV だけの事件は NULL
  primary_item_id INTEGER,
  -- CVE 番号の JSON 配列
  cve_ids TEXT NOT NULL,
  -- 選んだ理由のコードの JSON 配列（src/worker/edition/select.ts の REASONS）
  reasons TEXT NOT NULL,
  official INTEGER NOT NULL,
  research INTEGER NOT NULL,
  -- 解説の状態。none は作らない（Also today）、pending は作る前、ok は検査に通った、failed は作れなかったか検査に落ちた
  explanation TEXT NOT NULL CHECK (explanation IN ('none', 'pending', 'ok', 'failed')),
  PRIMARY KEY (date, incident_key)
);

-- 事件に束ねた記事
CREATE TABLE edition_articles (
  date TEXT NOT NULL,
  incident_key TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  PRIMARY KEY (date, incident_key, item_id)
);
