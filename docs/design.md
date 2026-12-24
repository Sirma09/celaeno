# 設計

## 考え方
- 名前の CELAENO は、プレアデス星団の青白い星。クトゥルフ神話では、秘密を集めた大図書館がある場所とされる。難しい情報を集め、読める形にするという役割を表す
- 記事ではなく**事件**を単位にする。1つの事件に、公式・研究・報道の記事を束ねる
- 結論、かみくだいた解説、用語、自分の言葉での説明、の順に進む
- 取得は全件。解説をつけるのは1日最大5事件（Today's 5）。読み終わりがある
- Today's 5 に入らなかった事件は、見出しとリンクだけを「Also today」に並べる。AIは使わない
- 概念の説明は短く。詳しく知りたい人は、GoogleかAI検索へ送る

## 方針
- 広告は入れない
- CSP に外部のドメイン、`unsafe-inline`、`unsafe-eval` を足さない。`'self'` の追加（`font-src`、`connect-src`、`manifest-src` など）は、必要になった PR で理由を書いて行う（docs/security.md「3. 表示」）
- Today's 5 の件数（既定は 5）は設定値として1か所で定義する。コードに 5 を直接書かない

## データの流れ
```
Cron（毎朝 6:00 JST）
  1 収集    許可リストのフィードを全件取得し、検査して保存
  2 束ね    CVE番号が一致する記事を1つの事件にまとめる
  3 付加    KEVとEPSSを付ける
  4 選ぶ    Today's 5（設定値、既定 5）を選ぶ。残りは Also today（見出しとリンクだけ）
  5 解説    Today's 5 だけを Claude API で作る（道具なし、1回に1事件）。Also today には使わない
  6 検査    docs/security.md の5段階。落ちたら見出しとリンクだけ
  7 公開    朝刊として確定
Cron（毎朝 7:00 JST）
  8 通知
```
各段階は、途中で失敗してやり直しても結果が変わらないようにする（冪等）。

## 選び方
点数を画面に出さない。並べる理由を言葉で残す。
1. KEVに新しく載った
2. 公式と研究の両方が取り上げた
3. EPSSが高い
4. 国内で影響が出ている
5. 学ぶ価値が高い研究（1日1件まで）

## 情報源
| 段 | 名前 | 取得先 |
|---|---|---|
| 公式 | CISA KEV | `https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json` |
| 公式 | JPCERT/CC | `https://www.jpcert.or.jp/rss/jpcert.rdf` |
| 研究 | Project Zero | `https://projectzero.google/feed.xml` |
| 研究 | watchTowr Labs | `https://labs.watchtowr.com/rss/` |
| 研究 | Cisco Talos | `https://blog.talosintelligence.com/rss/` |
| 報道 | The Record | `https://therecord.media/feed` |
| 報道 | Security NEXT | `https://www.security-next.com/feed` |
| 報道 | piyolog | `https://piyolog.hatenadiary.jp/rss` |
| 付加 | FIRST EPSS | `https://api.first.org/data/v1/epss` |

- 著者欄が「Sponsored by」で始まる記事は除く
- 報道は、事件を知るきっかけとリンクに使う。解説の根拠は公式と研究の原文に置く。公式も研究もない事件は「No official confirmation yet」と表示する
- 取得は1日1回。条件付きリクエスト（ETag など）を使い、相手に負担をかけない
- 1つのフィードから保存するのは、先頭から最大200件。超えた分は捨て、捨てた件数として記録する（D1 への書き込み量を抑えるため）
- 実装の前に、各サイトの利用規約とrobots.txtを確認し、結果を `docs/adr/` に残す（PR 3 で確認。Unit 42 と BleepingComputer は外した。docs/adr/0006）

## 公開と非公開
| 公開リポジトリ | 非公開 |
|---|---|
| アプリのコード、テスト、設計文書、架空データ | 本番用プロンプト、概念辞典（非公開リポジトリで管理し、D1に入れる） |
| `examples/` に、動作に必要な最小限の見本 | 秘密情報（どのリポジトリにも置かない） |

## PRの順番
| PR | 内容 | 完了の条件 |
|---|---|---|
| 1 | この文書一式と `.gitignore` | 内容を本人が確認 |
| 2 | 雛形、CI、セキュリティヘッダー | 手元で画面が開き、CIが通る |
| 3 | 安全な取得処理、KEVとRSSの収集、情報源の状態の記録、Cron、動作確認用の最小の一覧画面 | 収集の攻撃テストが通り、D1に入る。1つ落ちても、ほかが動く |
| 4 | 事件の束ね、EPSS、Today's 5 の選択と Also today、一覧と記事の画面、情報源の状態表示 | 同じCVEの記事が1件にまとまる。`docs/ui.md` の確認項目を満たす |
| 5 | 解説の生成と検査 | AIの攻撃テストが通る |
| 6 | 自分の言葉で書く欄、Coverage、Web Push | 解答が保存される。実機に届く |
| 7 | 公開デモとREADME、本番からの取得確認、CPU時間の実測 | 架空データだけで動く。本番の Cron で各情報源から取れ、CPU時間が無料枠に収まる |

PR 4 が終わったら、AIの解説がないまま1週間使い、選び方を直す。

## 先に確かめること
- Workersの無料枠にはCPU時間の制限がある。KEVのJSONは約2MBあるので、PR 7 で実測する（PR 3 では手元とテストだけで動かし、本番に反映しないため）
- 情報源によっては、クラウドからの取得を拒否することがある。PR 7 で本番環境から確かめる。拒否されても回避策は取らず、その情報源を外す
