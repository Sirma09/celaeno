-- 概念辞典の「見本」（docs/LEARNING.md「PR 5」「PR 6」）。本番用ではない。
-- 本番用の概念辞典は公開しない（CLAUDE.md「公開してはいけないもの」）。
-- 解説の用語が辞典にあれば、画面に検索リンクを出し、Coverage（学んだ範囲）に数える。
-- 入れ方（手元）: npx wrangler d1 execute celaeno --local --file examples/concepts.sql
INSERT INTO concepts (term, field) VALUES
  ('認証回避', '脆弱性の種類'),
  ('リモートコード実行', '脆弱性の種類'),
  ('SQL インジェクション', '脆弱性の種類'),
  ('KEV', '情報源と指標'),
  ('EPSS', '情報源と指標'),
  ('CVSS', '情報源と指標'),
  ('パッチ', '対応'),
  ('回避策', '対応')
ON CONFLICT (term) DO UPDATE SET field = excluded.field;
