/**
 * Worker の API が返す JSON の形。Worker（作る側）と画面（読む側）の両方が読む。
 *
 * 型は約束にすぎない。画面は受け取った JSON を、この形どおりかを確かめてから使う（src/client/api.ts）。
 * 文字はすべて、外から来たものか AI が書いたものとして扱い、画面では textContent で入れる。
 */

/** 選んだ理由（src/worker/edition/select.ts の REASONS と同じ） */
export type ReasonCode = "kev_new" | "official_and_research" | "epss_high" | "domestic" | "learning";

/** 情報源の状態。ok が false なら、最後の取得に失敗している */
export type SourceStatus = { id: string; name: string; ok: boolean; lastSuccessAt: string | null };

/** 一覧の Today の1件 */
export type TodayEntry = {
  key: string;
  title: string;
  cveIds: string[];
  reasons: ReasonCode[];
  official: boolean;
  research: boolean;
  /** 情報源の名前（重複なし） */
  sources: string[];
};

/** 一覧の Also today の1件。見出しとリンクだけ */
export type AlsoEntry = {
  key: string;
  title: string;
  /** 見出しの記事の URL。KEV だけの事件は null */
  url: string | null;
  /** 見出しの記事の公開日（ISO 8601）。KEV だけの事件は空文字 */
  publishedAt: string;
  sources: string[];
  official: boolean;
  research: boolean;
};

export type TodayResponse = {
  /** 確定した朝刊がまだなければ null */
  edition: { date: string; publishedAt: string } | null;
  today: TodayEntry[];
  also: AlsoEntry[];
  sources: SourceStatus[];
};

export type IncidentArticle = { title: string; url: string; source: string; tier: "official" | "research" | "news"; publishedAt: string };

export type KevView = {
  cveId: string;
  vendor: string;
  product: string;
  name: string;
  dateAdded: string;
  dueDate: string | null;
  ransomware: string | null;
};

export type EpssView = { cveId: string; epss: number; percentile: number; date: string };

/** 時間軸の1点。at は ISO 8601 の日時か、YYYY-MM-DD */
export type TimelineEntry = { at: string; kind: "article" | "kev_added" | "kev_due"; label: string; text: string };

/** 出典。URL は AI ではなくデータベースから引いたもの。KEV と EPSS は記事ではないので null */
export type Citation = { source: string; url: string | null };

/** 検査に通った解説の1文と、その出典 */
export type ExplainedText = { text: string; citations: Citation[] };

export type TermView = {
  term: string;
  description: string;
  /** 概念辞典にある用語か。辞典にある用語だけに、検索へのリンクを付ける */
  inDictionary: boolean;
};

export type ExplanationView = {
  conclusions: ExplainedText[];
  levels: { basics: ExplainedText[]; exam: ExplainedText[]; field: ExplainedText[] };
  /** たとえ。原文に根拠がないので出典はない */
  analogies: string[];
  terms: TermView[];
  changes: ExplainedText[];
  defender: ExplainedText[];
};

export type AnswerView = { body: string; updatedAt: string };

/** 解答の文字数の上限（コードポイントで数える）。画面と Worker の両方で使う */
export const ANSWER_MAX_CHARS = 2000;

/** PUT /api/answers/:date/:key の応答。空の解答を送ると消して null を返す */
export type AnswerSaveResponse = { answer: AnswerView | null };

export type IncidentResponse = {
  date: string;
  key: string;
  section: "today" | "also";
  title: string;
  cveIds: string[];
  reasons: ReasonCode[];
  official: boolean;
  research: boolean;
  articles: IncidentArticle[];
  facts: { kev: KevView[]; epss: EpssView[] };
  timeline: TimelineEntry[];
  /** 検査に通った解説。なければ null（画面は「見出しと原文へのリンク」だけにする） */
  explanation: ExplanationView | null;
  /** 自分の言葉で書いた解答。まだなければ null */
  answer: AnswerView | null;
};

export type CoverageConcept = { term: string; status: "not_yet" | "seen" | "written" };
export type CoverageResponse = { fields: { field: string; concepts: CoverageConcept[] }[] };

/** 朝刊の日付（YYYY-MM-DD）と、事件の ID の形。URL の一部として受け取ったときに確かめる */
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const INCIDENT_KEY_PATTERN = /^(?:cve:CVE-\d{4}-\d{4,7}|item:\d{1,15})$/;
