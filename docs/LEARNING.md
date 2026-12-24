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

## PR 4 事件の束ね、EPSS、Today と Also today、一覧と記事の画面

### 増えたもの
- 毎朝の収集のあと、記事を CVE 番号で事件に束ね、EPSS を付け、Today（理由のある事件を最大5件）と Also today（残り、見出しとリンクだけ）に分けた「朝刊」を D1 に作る
- docs/ui.md どおりの一覧（進み具合、情報源の状態）と記事（事実、時間軸、原文）の画面。書体は自分のドメインから配る（CSP に `font-src 'self'`）
- 設定値は `src/worker/config.ts` に1回だけ書く（docs/adr/0009）

### データの流れ
```
Cron → src/worker/index.ts:default.scheduled → src/worker/morning.ts:runMorning
  → src/worker/collect/collect.ts:collectAll                       （PR 3）
  → src/worker/edition/edition.ts:buildEdition                     同じ日付の朝刊があれば何もしない
    → src/worker/edition/store.ts:loadWindowItems                  この24時間に初めて取得し、公開が72時間以内
    → src/worker/edition/cve.ts:extractCves                        見出しから CVE 番号
    → src/worker/edition/store.ts:loadKevFacts                     KEV の項目（新しく載ったか）
    → src/worker/edition/cluster.ts:clusterIncidents               同じ CVE を Union-Find でつなぐ
    → src/worker/edition/epss.ts:fetchEpss                         safeFetch で FIRST EPSS（失敗しても続ける）
    → src/worker/edition/select.ts:selectIncidents / rank          理由の順に Today、残りは Also today
    → src/worker/edition/store.ts:saveDraftEdition                 db.batch で1回に保存（draft）
  → src/worker/edition/store.ts:publishEdition                     published にする

ブラウザ → src/client/main.ts:main → GET /api/today
    → src/worker/routes/today.ts:todayRoutes.get("/today")        確定した最新の朝刊と、情報源の状態
  ← src/client/api.ts:isTodayResponse → src/client/views/list.ts:renderList
ブラウザ → #/i/<日付>/<事件> → src/client/main.ts:showArticle → GET /api/incidents/:date/:key
  ← src/client/views/article.ts:renderArticle                      el() と safeLink だけで組み立てる
```

### 最初に読む3ファイル
1. `src/worker/edition/select.ts`：どの事件を Today にするか。報道だけの事件は、なぜ入らないか
2. `src/worker/edition/edition.ts`：朝刊の窓（どの記事を入れるか）と、やり直しても変わらない理由
3. `src/client/dom.ts`：画面の部品を、どうやって HTML として解釈させずに作るか

### 壊してみる課題
`src/worker/edition/select.ts` の `selectIncidents` で、Today の候補の条件を次のように変えて `npm test` を動かしてください。

```ts
const candidates = ranked.filter((r) => r.reasons.length > 0).sort(compareForToday);
```

どのテストが落ちるでしょうか。この変更で、PR 5（解説）にどんな困りごとが起きるでしょうか。

<details>
<summary>答え</summary>

`test/select.test.ts` の「報道だけの事件は、理由があっても Today に入らない」と、`test/api-today.test.ts` の2つ（国内の報道だけの事件が Today に入り、Today の中身が変わる）が落ちます。

報道だけの事件（例：piyolog だけが取り上げた事件。国内の情報源なので「国内」の理由が付く）が Today に入ります。PR 5 では、報道を解説の資料にしません（docs/design.md「報道は、事件を知るきっかけとリンクに使う」）。資料が1つもないので、その事件は必ず「Explanation unavailable」になり、Today の1枠を無駄にします。公式か研究の裏付けがある事件だけを Today にするのは、解説の根拠を必ず用意するためです。
</details>

## PR 5 解説の生成と検査

### 増えたもの
- Today の事件ごとに、Claude API で解説（結論3つ、Basics / Exam / Field、たとえ、用語、変わったこと、守る側の見方）を作る。AI に道具は渡さない
- 形、URL、出典、引用、CVE・日付・数値、別の AI の判定、の検査に1つでも落ちたら、解説を出さない（見出しと原文へのリンクだけ）
- 公式と研究の記事の要約を一時保存し（無害化して）、毎朝の流れの最後に消す。1日の AI の呼び出しに上限（docs/adr/0011）

### データの流れ
```
src/worker/collect/collect.ts:collectSource
  → src/worker/collect/collect.ts:textsForExplanation             公式と研究だけ。sanitize.ts:htmlToText で文字だけに
  → src/worker/db.ts:saveItemTexts                                item_texts 表（一時）

src/worker/morning.ts:runMorning（buildEdition のあと、draft のとき）
  → src/worker/explain/explain.ts:explainEdition                  プロンプトがなければ何もしない
    → src/worker/explain/explain.ts:explainIncident               pending の Today の事件ごとに
      → src/worker/explain/documents.ts:buildDocuments            S1.. / KEV / EPSS（報道は除く、normalizeText）
      → src/worker/explain/store.ts:reserveAiCall                 1日の上限（D1 の ai_usage）
      → src/worker/explain/model.ts:createAnthropicModel          tools なし、structured outputs
      → src/worker/explain/schema.ts:validateExplanation          検査 1：形と文字数
      → src/worker/explain/checks.ts:checkGrounding               URL、出典、引用、CVE・日付・数値
      → src/worker/explain/judge.ts:judgeMessage / judgePassed    検査 5：別の AI
      → src/worker/explain/store.ts:saveExplanation               合格だけを保存（引用は保存しない）
  → src/worker/edition/store.ts:publishEdition                    残った pending は failed
  → src/worker/db.ts:deleteItemTexts                              finally で原文を全部消す

ブラウザ → GET /api/incidents/:date/:key
  → src/worker/routes/today.ts:explanationView                    資料 ID から、D1 の記事の URL を引く
```

### 最初に読む3ファイル
1. `src/worker/explain/explain.ts`：生成から保存までの順番。どこで落ちたら、どうなるか
2. `src/worker/explain/checks.ts`：AI の出力を、資料とどう照らし合わせるか
3. `src/worker/explain/sanitize.ts`：AI に渡す前に、何を消すか

### コマンド
| コマンド | すること |
|---|---|
| `npx wrangler d1 migrations apply celaeno --local` | 手元の D1 に、増えた表を作る |
| `npx wrangler d1 execute celaeno --local --file examples/prompts.sql` | 見本のプロンプトを入れる（本番用ではない） |
| `npx wrangler d1 execute celaeno --local --file examples/concepts.sql` | 見本の概念辞典を入れる |

API キーは、手元では `.dev.vars`（git の対象外）、本番では `npx wrangler secret put ANTHROPIC_API_KEY` で人が入れる。キーがなければ、解説を作らずに朝刊を確定する。テストは本物の AI を呼ばず、固定の見本を返す偽物を使う（`test/explain.test.ts`）。

### 壊してみる課題
`src/worker/explain/checks.ts` の `URL_LIKE` の最後の正規表現（`.com`、`.net` などで終わる名前）に、大文字と小文字を区別しない `i` フラグを付けて `npm test` を動かしてください。

```ts
/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|...|site)\b/i,
```

どのテストが落ちるでしょうか。この変更は、安全の面では「強くなる」のでしょうか、「弱くなる」のでしょうか。

<details>
<summary>答え</summary>

`test/explain-checks.test.ts` の「製品名（ASP.NET、Node.js）は URL とみなさない」が落ちます。`ASP.NET` が `.NET` で終わる名前として、URL とみなされるからです。

安全の面では「強くなる」側です（落とす解説が増える）。ただし、ASP.NET や .NET Framework の脆弱性は珍しくありません。そのたびに解説がすべて「Explanation unavailable」になり、読む価値が下がります。

大文字の URL（`EVIL.EXAMPLE.COM`）を書かれても、ほかの検査が残っています。出典の ID は渡した資料のものしか選べず、画面のリンクはデータベースの URL だけから作り、判定の AI も見ます。そのため、ここでは小文字だけを見る、という釣り合いにしています（docs/adr/0011）。検査を足すときは「何を止めるか」と同時に「何を誤って止めるか」を考える、という例です。
</details>

## PR 6 自分の言葉で書く欄、Coverage

### 増えたもの
- 記事の下の「In your words」に、自分の言葉で説明を書く。打つのが止まると自動で保存し、Save ボタンでもすぐに保存できる
- 保存の API（`PUT /api/answers/:date/:key`）は、Origin、Content-Type、大きさ、JSON の形、事件の存在を確かめてから書く（docs/adr/0012）
- Coverage の画面で、概念辞典の用語ごとに Not yet / Seen / Written を分野ごとに並べる。Web Push は今回は入れない

### データの流れ
```
ブラウザ（textarea の input、または Save）
  → src/client/views/answer.ts:renderAnswer（saveNow）           1.5 秒待ってから、保存中なら終わるまで待つ
  → src/client/api.ts:putAnswer                                  PUT、JSON。Origin と Content-Length はブラウザが付ける
    → src/worker/routes/answers.ts:checkOrigin                    Origin と Sec-Fetch-Site
    → src/worker/routes/answers.ts:answerRoutes.put               Content-Type、大きさ、parseAnswerBody、事件の確認
    → src/worker/answers/store.ts:saveAnswer                      answers 表（空なら消す）
ブラウザ → GET /api/incidents/:date/:key → src/worker/answers/store.ts:loadAnswer（Today の事件だけ）

ブラウザ → #/coverage → src/client/main.ts:showCoverage → GET /api/coverage
  → src/worker/answers/store.ts:loadCoverage                      concepts × explanation_terms（確定した朝刊）× answers
  ← src/client/views/coverage.ts:renderCoverage
```

### 最初に読む3ファイル
1. `src/worker/routes/answers.ts`：書き込みを受ける前に、何をどの順で確かめるか
2. `src/client/views/answer.ts`：自動保存の待ち方と、保存中にまた書いたときの扱い
3. `src/worker/answers/store.ts`：Coverage の3つの状態を、1つの SQL でどう決めるか

### 壊してみる課題
`src/worker/answers/store.ts` の `loadCoverage` で、`seen` を決める部分から `JOIN editions e ON e.date = t.date AND e.status = 'published'` の行を消して `npm test` を動かしてください（`written` の側は残す）。

どのテストが落ちるでしょうか。確定していない朝刊の用語を数えると、何がおかしくなるでしょうか。

<details>
<summary>答え</summary>

`test/api-answers.test.ts` の「概念辞典の用語ごとに、まだ・見た・書いた を分野ごとに返す」が落ちます。作成中（draft）の朝刊に出た `EPSS` が、`not_yet` ではなく `seen` になるからです。

作成中の朝刊は画面に出ません（`GET /api/today` は published だけを返す）。まだ読めない解説の用語を「見た」と数えると、Coverage が実際に学んだ範囲より広く見えます。たとえば朝の流れが途中で止まって draft のまま残った日の用語が、ずっと「Seen」になります。Coverage は「自分が何を説明できるか」を確かめるための画面なので、利用者が実際に見られたものだけを数えます。
</details>
