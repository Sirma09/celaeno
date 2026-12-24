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

## PR 2.5（GitHub #4） Today's 5 / Also today、PR のまとめ直し

### 増えたもの
- 取得は全件。解説は最大5事件（Today's 5、件数は設定値）。残りは見出しとリンクだけの Also today（AI なし、読み終わりに数えない）
- 方針「広告は入れない。CSP に外部のドメイン、`unsafe-inline`、`unsafe-eval` を足さない」。PR は10段階から7段階へ
- README と、Claude Code の権限設定（`.claude/settings.json`）

### データの流れ
コードはまだない。予定は docs/design.md「データの流れ」の 4 選ぶ → 5 解説。Today's 5 だけが 5 解説 → 6 検査へ進み、Also today は 4 から 7 公開へそのまま進む。関数名は PR 4 で決まる。

### 最初に読む3ファイル
1. `docs/adr/0004-解説する件数とPRのまとめ直し.md`：なぜ全件に解説をつけないのか
2. `docs/design.md`：「データの流れ」と「PRの順番」
3. `.claude/settings.json`：エージェントに何を許し、何を禁じているか

### 壊してみる課題
`.claude/settings.json` の `deny` には `Bash(git commit *)` があります。では、エージェントが `git -c user.name=x commit -m "..."` と書いたら止まるでしょうか。

<details>
<summary>答え</summary>

deny では止まりません。ただし、黙って実行されることもありません。確認画面が出て、人が判断します。

1. 権限の規則は、コマンドの文字列の先頭から照合します。`git` と `commit` の間に `-c user.name=x` が入ると、`git commit *` に一致しません。つまり deny には一致しません
2. allow にも一致しません。allow にある git は `status`、`diff`、`log` だけです
3. deny にも allow にも一致しない操作は、確認画面が出ます。人が許可するまで実行されません

つまり、deny は「確実に断る」もので、それ以外の操作は「人に聞く」になります。ただし、確認を飛ばすモードで動かしているときや、人が深く考えずに許可したときは、そのまま実行されます。本当に守りたいもの（main への push など）は、GitHub のブランチ保護のように、エージェントの外側でも止めます。
</details>

## PR 3 安全な取得処理、KEV と RSS の収集、Cron、最小の一覧

### 増えたもの
- 毎朝 6:00 JST の Cron で、許可リストの8つの情報源（KEV と7つのフィード）を取りに行き、検査して D1 に保存する。情報源ごとに、最後の成功と失敗の理由を記録する
- 取得はすべて `safeFetch` を通す。許可外のホスト、`http:`、許可外への転送、巨大な応答、終わらない応答、DOCTYPE や ENTITY を含む XML を拒否し、1つ落ちても、ほかの情報源は続ける
- 動作確認用の最小の一覧画面（`/api/items` の見出しを新しい順に）。Hono のアプリは `src/worker/index.ts` から `src/worker/app.ts` に移った

### データの流れ
```
Cron（wrangler.jsonc の triggers.crons "0 21 * * *"）
  → src/worker/index.ts:default.scheduled          予定の時刻を「今回の時刻」にして waitUntil
    → src/worker/collect/collect.ts:collectAll       状態を1回で読み、情報源ごとに並行して動かす
      → src/worker/db.ts:loadSourceStates            前回の ETag と Last-Modified
      → src/worker/collect/collect.ts:collectSource  （情報源ごとに。例外を外に出さない）
        → src/worker/collect/safe-fetch.ts:safeFetch
            src/shared/sources.ts:toAllowedUrl       https:、ホスト名の完全一致など
            fetch(redirect: "manual") → 転送なら Location を toAllowedUrl で照合（最大2回）
            safe-fetch.ts:readLimited                読みながら数え、上限で打ち切る
            （転送、読み込み、使わない応答の破棄を含め、全体で10秒。転送のたびに時間を戻さない）
        → KEV：src/worker/collect/kev.ts:parseKev → src/worker/db.ts:saveKevEntries
          フィード：src/worker/collect/feed.ts:parseFeed（最初に rejectDtd）
                    → src/worker/collect/items.ts:validateFeedItems（同じ URL は1件に） → src/worker/db.ts:saveItems
        → src/worker/db.ts:recordSuccess / recordFailure   source_state 表

ブラウザ → GET /
  → src/client/main.ts:main → fetch("/api/items")
    → src/worker/app.ts:app.get("/api/items") → src/worker/db.ts:listRecentItems
  ← src/client/headlines.ts:renderHeadline   textContent で入れ、toAllowedUrl を通った URL だけを <a> にする
```

### 最初に読む3ファイル
1. `src/shared/sources.ts`：どこから取ってよいか。`toAllowedUrl` が、なぜ `endsWith` を使わないのか
2. `src/worker/collect/safe-fetch.ts`：転送、大きさ、時間を、どこで止めているか
3. `src/worker/collect/collect.ts`：1つの情報源の失敗が、なぜほかに広がらないか。ETag を、いつ書き換えるか

### コマンド
| コマンド | すること |
|---|---|
| `npx wrangler d1 migrations apply celaeno --local` | 手元の D1（`.wrangler/state/`）に表を作る |
| `npx wrangler d1 execute celaeno --local --file examples/seed-items.sql` | 架空の記事を3件入れる |
| `npm run preview` | http://localhost:8787 で一覧を見る。`curl http://localhost:8787/api/items` で API も見られる |

`examples/seed-items.sql` は、本物の情報源から取得せずに、架空のデータだけで一覧の画面を確かめるための見本。URL はすべて予約済みの `www.example.com` で、許可リストのホストではないので、画面ではリンクにならず文字だけで出る（それが正しい動き）。見出しの1件は `<script>` を含み、文字として表示されることを目で確かめられる。

一覧画面のテスト（`test/client/headlines.test.ts`）だけは jsdom の環境で動く。ほかのテストは Node のまま（docs/adr/0008）。

wrangler はログを、既定ではリポジトリの外（macOS では `~/Library/Preferences/.wrangler/logs`）に書く。`WRANGLER_LOG_PATH=.wrangler/logs` を付けると、リポジトリの中（git の対象外）に書く。

### 壊してみる課題
`src/shared/sources.ts` の `toAllowedUrl` で、`if (!allowedHosts.has(url.hostname)) return null;` を、次のように「末尾が一致すればよい」に変えて `npm test` を動かしてください。

```ts
if (![...allowedHosts].some((h) => url.hostname.endsWith(h))) return null;
```

どのテストが落ちるでしょうか。逆に、この変更で通ってしまう、危険な URL の例を1つ考えてください。

<details>
<summary>答え</summary>

`test/sources.test.ts` の2つが落ちます。
- 「前に別の名前を足した紛らわしいホスト」（`https://evilfeeds.example.com/rss`）：`evilfeeds.example.com` は `feeds.example.com` で**終わる**ので、末尾一致では通ってしまいます
- 「サブドメイン」（`https://a.feeds.example.com/rss`）：これも `feeds.example.com` で終わります

許可ホストが `example.com` のように、ドメインそのもの（サブドメインなし）だったとします。末尾一致では、`example.com` の前に文字を足しただけの別のドメインも通ります。実際のインターネットでは、そうした別のドメインは誰でも登録できることがあります。転送先や記事のリンクにそれを書けば、許可リストを通り抜けます。

なお、`feeds.example.com.evil.example.com` 型（許可ホストの**後ろ**に足す）は、末尾一致では通りません。そのため、この変更では落ちないテストもあります。前に足す型と後ろに足す型の両方を試しているのは、このためです。完全一致（`Set.has`）なら、どちらも通りません。
</details>
