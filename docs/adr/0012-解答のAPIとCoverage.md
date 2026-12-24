# 0012 自分の言葉で書く欄の API と Coverage（PR 6）

## 背景
PR 6 で、記事を読んだあとに自分の言葉で説明を書く欄と、学んだ範囲を示す Coverage を作る。解答の保存は、このアプリで初めての「画面から書き込む API」になる。docs/security.md「4. 利用者と管理」は「書き込みの API は、Origin と入力を検査する。SQL は必ずプレースホルダー」と決めている。

docs/design.md の PR 6 には Web Push もあるが、今回は入れない（利用者の指示。本番に反映するときに行う）。

## 決定
### `PUT /api/answers/:date/:key`（`src/worker/routes/answers.ts`）
上から順に確かめ、1つでも違えば保存しない。
1. `Origin` がこのサイトと同じ。ない、`null`、ほかのサイトなら 403。`Sec-Fetch-Site` があれば `same-origin` だけ
2. `Content-Type` が `application/json`（フォームから送れる形を断る）。違えば 415
3. `Content-Length` があり、上限以下。なければ 411、超えれば 413。実際に読んだ大きさも確かめる
4. 本文は `{"body": 文字列}` だけ。2000字（コードポイント）以下、改行とタブ以外の制御文字なし、正しい UTF-8。違えば 400
5. 日付と事件の ID の形、確定した朝刊の Today の事件であること。違えば 404

- CORS のヘッダーは付けない。ほかのサイトの画面からの PUT は、ブラウザの事前確認で止まる
- 空の解答を送ると消す。ログには「保存した」ことだけを出し、中身は出さない
- 解答を一覧で読む API は作らない。読むのは記事の API（その事件の解答だけ）

### Coverage（`GET /api/coverage`、`src/worker/answers/store.ts:loadCoverage`）
- 概念辞典（`concepts`）の用語ごとに、`written`（その用語が出た事件に解答を書いた）、`seen`（確定した朝刊の解説に出た）、`not_yet` を返す
- 「出た」は、検査に合格した解説の用語（`explanation_terms`）で数える。作成中の朝刊は数えない

### 画面（`src/client/views/answer.ts`、`coverage.ts`）
- 書きかけは、打つのが止まって 1.5 秒後に自動で保存する。Save ボタンでもすぐに保存できる（キーボードだけで保存まで届く）
- 保存中にまた書いたら、終わってから最新の文で保存し直す
- 状態は `role="status"` で読み上げ、失敗は色と文の両方で知らせる
- Coverage の状態は、色だけでなく文（Not yet / Seen / Written）で示す

## 却下した案
| 案 | 却下の理由 |
|---|---|
| CSRF トークンを使う | トークンの発行と保存の仕組みが増える。本番は Cloudflare Access の内側で、利用者は1人。Origin、`Sec-Fetch-Site`、JSON だけを受ける、の3つで、ほかのサイトからの書き込みは止まる |
| POST とフォームで送る | フォームはほかのサイトからも送れる（事前確認なし）。JSON の PUT なら、ブラウザが事前確認を求める |
| 解答を `localStorage` だけに置く | 端末が変わると消える。Coverage の「書いた」をサーバーで数えられない |
| Also today にも書く欄を置く | 解説がないので、説明する材料が見出しだけになる。docs/ui.md の記事の並びとも合わない |
| Coverage を画面だけで計算する | 解答と用語をすべて画面に送ることになる。応答が大きくなり、個人データを余計に流す |

## 残る制約
- Cloudflare Access の JWT の検証（docs/security.md「4」）は、まだ Worker に入れていない。本番に反映する PR で入れる。それまで、この API を Access の外に公開しない
- Origin の検査は、ブラウザ以外（curl など）からの送信を止めない。止めるのは Access の役目
- 解答の自動保存は、書いている途中の文もサーバーに送る
- Web Push は未実装（PR 6 の残り）
