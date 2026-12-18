# LEARNING

PRごとに、何が増え、データがどう流れ、どこから読めばよいかを残す。

## PR 2 雛形、CI、セキュリティヘッダー

### 増えたもの
- Cloudflare Worker（Hono）で、Vite がビルドした「CELAENO」とタグラインだけの画面を返す
- すべての応答に、CSP、`nosniff`、`no-referrer` を付ける。Vitest と `curl -I` で確かめる
- GitHub Actions（型検査、テスト、ビルド）、Dependabot、7日の待機（`.npmrc`、cooldown）

### データの流れ
```
ブラウザ → GET /
  wrangler.jsonc の run_worker_first: true により、静的ファイルの前に Worker を通る
  → src/worker/index.ts:default（app。Workers は app.fetch を呼ぶ）
    → src/worker/security-headers.ts:securityHeaders   await next() で先に進む
      → src/worker/index.ts:app.get("*")                env.ASSETS.fetch() が dist/ のファイルを返す
         （ルートがない → src/worker/index.ts:app.notFound で 404、
           途中で失敗 → src/worker/index.ts:app.onError で 500）
    ← src/worker/security-headers.ts:securityHeaders   戻ってきた応答に c.header() でヘッダーを付ける
ブラウザ ← HTML（CSP に従い、/assets/ の JS と CSS だけを読む）
```

ビルドの流れ：`index.html` → `src/client/main.ts` → `src/client/style.css`。`vite build` により `dist/` へ出力され、CSS は `<link>` として HTML に入る。

### 最初に読む3ファイル
1. `src/worker/security-headers.ts`：何を許可し、何を禁止しているか
2. `src/worker/index.ts`：リクエストがどこへ行くか
3. `wrangler.jsonc`：`run_worker_first` が、なぜ必要か

### コマンド
| コマンド | すること |
|---|---|
| `npm ci --ignore-scripts` | lockfile どおりに入れる（スクリプトは動かさない） |
| `npm run dev` | Vite だけで画面を見る。**ヘッダーは付かない** |
| `npm run preview` | ビルドして `wrangler dev`。http://localhost:8787 で本番と同じヘッダーを確かめる |
| `npm run typecheck` / `npm test` / `npm run build` | CI と同じ確認 |

### 壊してみる課題
`wrangler.jsonc` の `"run_worker_first": true` を `false` にして `npm run preview` を動かし、`curl -I http://localhost:8787/` を見てください。`npm test` は通るでしょうか。それはなぜでしょうか。

<details>
<summary>答え</summary>

`curl -I` の結果から `Content-Security-Policy` などが消えます。`/` には `dist/index.html` があるので、Static Assets が Worker を通さずに直接返すためです。一方、存在しないパスの 404 は Worker を通るので、ヘッダーが付いたままになります。

`npm test` は通ってしまいます。テストは `app.request()` で Worker を直接呼んでいて、`wrangler.jsonc` の設定を通らないからです。これが、偽の ASSETS を使うテストに加えて `curl -I` でも確かめる理由です（docs/adr/0003）。
</details>
