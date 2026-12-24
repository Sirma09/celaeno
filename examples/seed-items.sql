-- 手元で一覧の画面を確かめるための、架空の記事（docs/LEARNING.md「PR 3」）。
-- 入れ方: npx wrangler d1 execute celaeno --local --file examples/seed-items.sql
-- URL は example.com なので許可リストのホストではなく、画面ではリンクにならず文字だけで表示される（それが正しい動き）
INSERT OR IGNORE INTO items (source_id, url, title, published_at, first_seen_at) VALUES
  ('jpcert', 'https://www.example.com/fictional/1', '架空の注意喚起：Example Mail Server の脆弱性 (CVE-2099-0001)', '2026-12-21T01:00:00.000Z', '2026-12-21T21:00:00.000Z'),
  ('project-zero', 'https://www.example.com/fictional/2', 'Fictional exploit chain in Example VPN', '2026-12-20T08:00:00.000Z', '2026-12-21T21:00:00.000Z'),
  ('piyolog', 'https://www.example.com/fictional/3', '<script>alert(1)</script> 見出しに書かれたタグは文字として表示される', '2026-12-19T12:00:00.000Z', '2026-12-21T21:00:00.000Z');
