-- PR 5 解説の表。手元では npx wrangler d1 migrations apply celaeno --local で作る
-- コメントと文字列の中に、文の区切りの記号を書かないこと（テストの読み込みが、そこで文を区切るため）

-- KEV の概要と、求められる対応。AI に渡す資料に使う（公式の公開データ）
ALTER TABLE kev_entries ADD COLUMN short_description TEXT;
ALTER TABLE kev_entries ADD COLUMN required_action TEXT;

-- 記事の原文（フィードの要約を文字だけにしたもの）。公式と研究の記事だけ。
-- 解説の検査が終わったら、毎朝の流れの最後に消す（docs/security.md「2. AIによる解説」）
CREATE TABLE item_texts (
  item_id INTEGER PRIMARY KEY,
  text TEXT NOT NULL
);

-- 本番用のプロンプト（name は explain と judge）。中身は非公開で、人が D1 に入れる。
-- リポジトリには examples/prompts.sql の見本だけを置く
CREATE TABLE prompts (
  name TEXT PRIMARY KEY,
  body TEXT NOT NULL
);

-- 概念辞典。辞典にある用語だけに、検索へのリンクを付ける。field は分野（Coverage の分け方）。
-- 中身は非公開で、人が D1 に入れる。リポジトリには examples/concepts.sql の見本だけを置く
CREATE TABLE concepts (
  term TEXT PRIMARY KEY,
  field TEXT NOT NULL
);

-- 1日に AI を呼んだ回数（docs/security.md「5. 秘密情報と費用」）。date は日本時間の日付
CREATE TABLE ai_usage (
  date TEXT PRIMARY KEY,
  calls INTEGER NOT NULL
);

-- 検査に通った解説。根拠の引用は入れない（検査用で、画面には出さない）
CREATE TABLE explanations (
  date TEXT NOT NULL,
  incident_key TEXT NOT NULL,
  -- 解説の JSON（src/worker/explain/schema.ts の StoredExplanation）
  body TEXT NOT NULL,
  -- 資料の ID と、出典（記事の items.id、または kev、epss）の対応の JSON
  documents TEXT NOT NULL,
  model TEXT NOT NULL,
  judge_model TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (date, incident_key)
);

-- 解説に出てきた用語。Coverage で、概念辞典の用語に会ったかを数えるのに使う
CREATE TABLE explanation_terms (
  date TEXT NOT NULL,
  incident_key TEXT NOT NULL,
  term TEXT NOT NULL,
  PRIMARY KEY (date, incident_key, term)
);
