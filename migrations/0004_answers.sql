-- PR 6：自分の言葉で書く欄（docs/design.md「PRの順番」）。
-- 解答は個人データなので、リポジトリ、ログ、テストの見本に本物を入れない（CLAUDE.md「公開してはいけないもの」）。

-- 事件ごとの解答。1つの事件に1つ。書き直すと上書きする。date は朝刊の日付（日本時間）
CREATE TABLE answers (
  date TEXT NOT NULL,
  incident_key TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (date, incident_key)
);
