import { ANSWER_MAX_CHARS } from "../shared/api";

/**
 * 設定値（docs/design.md「方針」、docs/adr/0009）。
 *
 * 件数やしきい値、モデル名は、すべてここで1回だけ定義する。ほかのファイルに数を直接書かない。
 * 変えるときはここを書き換えてデプロイする（Workers の環境変数にはしない。理由は docs/adr/0009）。
 *
 * 秘密情報（API キーなど）は、ここに書かない。API キーは Workers の secret（env.ANTHROPIC_API_KEY）から読む。
 */
export const SETTINGS = {
  /** Today（解説つき）の最大の件数。文書では Today's 5 と呼ぶ。画面の分母は、この値ではなくその日の実際の件数 */
  todayLimit: 5,

  /** Also today（見出しとリンクだけ）に並べる最大の件数。応答が大きくなりすぎないための上限 */
  alsoTodayLimit: 100,

  /** 公開日がこれより古い記事は、その日の事件に入れない（時間）。初めて取得したフィードの古い記事が並ばないように */
  articleMaxAgeHours: 72,

  /** KEV に載った日（date_added）が、これより前のものは「新しく載った」とみなさない（日） */
  kevNewDays: 3,

  /** EPSS（30日以内に悪用される確率の見込み、0〜1）が、この値以上なら「EPSS が高い」 */
  epssHighThreshold: 0.1,

  /** 1日に EPSS を問い合わせる CVE 番号の最大数と、1回の問い合わせに入れる数 */
  epssMaxCves: 100,
  epssBatchSize: 50,

  /** 学ぶ価値が高い研究（ほかの理由がない研究記事）を、Today に入れる最大の件数（docs/design.md「選び方」の 5） */
  learningPerDay: 1,

  /** 解説を作るモデルと、検査（主張と根拠の食い違いの判定）をするモデル */
  models: {
    explain: "claude-sonnet-5-5",
    judge: "claude-haiku-5-5",
  },

  /** 1回の呼び出しで、AI が返してよいトークン数の上限 */
  maxTokens: {
    explain: 16_000,
    judge: 4_000,
  },

  /** AI の1回の呼び出しを待つ時間の上限（ミリ秒）と、失敗したときにやり直す回数 */
  aiTimeoutMs: 120_000,
  aiMaxRetries: 1,

  /** 1つの事件について AI に渡す資料の最大数と、資料1つの最大の文字数 */
  maxDocumentsPerIncident: 6,
  maxDocumentChars: 4_000,

  /** 自分の言葉で書く欄の最大の文字数。画面でも使うので、値は src/shared/api.ts に置く */
  answerMaxChars: ANSWER_MAX_CHARS,
} as const;

/**
 * 1日に AI を呼んでよい回数の上限（docs/security.md「5. 秘密情報と費用」）。
 * 1つの事件につき、解説の生成と検査で2回。超えたら、その日はもう呼ばない。
 */
export const DAILY_AI_CALL_LIMIT = SETTINGS.todayLimit * 2;
