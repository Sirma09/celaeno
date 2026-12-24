# 0008 一覧画面のテストと jsdom（PR 3 のレビュー対応）

## 背景
レビューで、一覧画面の `renderHeadline()` のテストを求められた。確かめることは3つ。タグを含む見出しが文字として出ること、許可外の URL と `javascript:` がリンクにならないこと、正常なリンクに `noopener noreferrer` が付くこと。テストは Node の環境で動いていて、DOM がない。

## 決定
- devDependency に **jsdom 31.3.0** を入れる（公開 2026-12-13、間接の依存を含めて32部品が増える）。`npm install --ignore-scripts --save-dev --save-exact` で入れた
- jsdom を使うのは `test/client/headlines.test.ts` だけ。ファイルの先頭の `@vitest-environment jsdom` で切り替える。ほかのテスト（Worker）は Node のまま
- 同じ先頭で `runScripts: "outside-only"` を渡し、ページの中のスクリプトを動かさない。`resources` と `userAgent` は指定しない
- 型の検査は、`test/client` を `tsconfig.client.json`（DOM の型あり）で行い、`tsconfig.worker.json` からは外す
- `renderHeadline` を `src/client/headlines.ts` に分け、許可するホストを引数で受け取れるようにした（本番では常に `ALLOWED_HOSTS`、テストでは example.com のホスト）

## 外部のリソースを読み込まないことの確認
- Vitest 5.1.2 は、`resources` を指定しなければ `undefined` のまま jsdom に渡す（`node_modules/vitest/dist/chunks/index.C7Nn66Gy.js:getResourceOptions`）
- jsdom 31.3.0 は、`resources` が `undefined` なら `loadSubresources: false` にする（`node_modules/jsdom/lib/api.js:createResourceSettings`）。スクリプト、CSS、画像、iframe は、この値を見て読み込まない
- テストでも `window._settings.loadSubresources === false` と `runScripts === "outside-only"` を確かめる（jsdom の内部の値。jsdom を上げて壊れたら、設定を確かめ直す）
- `XMLHttpRequest` は、この設定と関係なく通信できる（jsdom の注記）。`test/setup.ts` で、`fetch` と同じく、呼ばれたら失敗するものに差し替える

## 既知の脆弱性の確認（2026-12-24）
- GitHub Advisory Database：jsdom の勧告は、2022年に撤回された1件だけ
- インストール後の `npm audit`：`found 0 vulnerabilities`

## 却下した案
| 案 | 却下の理由 |
|---|---|
| happy-dom 21.0.4 | 増える部品は6つと少ないが、2026年に high の勧告が5件出ている（21.0.4 は修正版） |
| linkedom 0.18.15 | 勧告はないが、Vitest の環境として使えず、document を引数で渡す形に変える必要がある |
| 偽の document を自分で書く | 依存は0だが、`textContent` が HTML として解釈されないことまでは確かめられない |
| すべてのテストを jsdom で動かす | Worker は DOM のない環境で動く。テストも本番に近い Node のままにする |

## 残る制約
- **Vitest の設定で `userAgent` を指定すると、`resources` にオブジェクトが入り、jsdom が外部のリソースを読み込むようになる。** 指定しないこと
- jsdom はブラウザそのものではない。見た目や、本物のブラウザでの動きは確かめていない
