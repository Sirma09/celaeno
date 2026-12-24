import type {
  AlsoEntry,
  AnswerSaveResponse,
  AnswerView,
  Citation,
  CoverageConcept,
  CoverageResponse,
  EpssView,
  ExplainedText,
  ExplanationView,
  IncidentArticle,
  IncidentResponse,
  KevView,
  ReasonCode,
  SourceStatus,
  TermView,
  TimelineEntry,
  TodayEntry,
  TodayResponse,
} from "../shared/api";
import { arrayOf, bool, nullable, num, oneOf, shape, str, type Check } from "./validate";

/**
 * Worker の API を読む。受け取った JSON は、形を確かめてから使う。形が違えば失敗にする。
 * 中の文字は外から来たものか AI が書いたものなので、画面では必ず textContent で入れる。
 */

const reason = oneOf<ReasonCode>("kev_new", "official_and_research", "epss_high", "domestic", "learning");

const sourceStatus = shape<SourceStatus>({ id: str, name: str, ok: bool, lastSuccessAt: nullable(str) });

const todayEntry = shape<TodayEntry>({
  key: str,
  title: str,
  cveIds: arrayOf(str),
  reasons: arrayOf(reason),
  official: bool,
  research: bool,
  sources: arrayOf(str),
});

const alsoEntry = shape<AlsoEntry>({
  key: str,
  title: str,
  url: nullable(str),
  publishedAt: str,
  sources: arrayOf(str),
  official: bool,
  research: bool,
});

export const isTodayResponse = shape<TodayResponse>({
  edition: nullable(shape<{ date: string; publishedAt: string }>({ date: str, publishedAt: str })),
  today: arrayOf(todayEntry),
  also: arrayOf(alsoEntry),
  sources: arrayOf(sourceStatus),
});

const citation = shape<Citation>({ source: str, url: nullable(str) });
const explained = shape<ExplainedText>({ text: str, citations: arrayOf(citation) });
const explainedList = arrayOf(explained);

const explanation = shape<ExplanationView>({
  conclusions: explainedList,
  levels: shape<ExplanationView["levels"]>({ basics: explainedList, exam: explainedList, field: explainedList }),
  analogies: arrayOf(str),
  terms: arrayOf(shape<TermView>({ term: str, description: str, inDictionary: bool })),
  changes: explainedList,
  defender: explainedList,
});

export const isIncidentResponse = shape<IncidentResponse>({
  date: str,
  key: str,
  section: oneOf("today", "also"),
  title: str,
  cveIds: arrayOf(str),
  reasons: arrayOf(reason),
  official: bool,
  research: bool,
  articles: arrayOf(
    shape<IncidentArticle>({ title: str, url: str, source: str, tier: oneOf("official", "research", "news"), publishedAt: str }),
  ),
  facts: shape<IncidentResponse["facts"]>({
    kev: arrayOf(
      shape<KevView>({
        cveId: str,
        vendor: str,
        product: str,
        name: str,
        dateAdded: str,
        dueDate: nullable(str),
        ransomware: nullable(str),
      }),
    ),
    epss: arrayOf(shape<EpssView>({ cveId: str, epss: num, percentile: num, date: str })),
  }),
  timeline: arrayOf(shape<TimelineEntry>({ at: str, kind: oneOf("article", "kev_added", "kev_due"), label: str, text: str })),
  explanation: nullable(explanation),
  answer: nullable(shape<AnswerView>({ body: str, updatedAt: str })),
});

export const isCoverageResponse = shape<CoverageResponse>({
  fields: arrayOf(
    shape<CoverageResponse["fields"][number]>({
      field: str,
      concepts: arrayOf(shape<CoverageConcept>({ term: str, status: oneOf("not_yet", "seen", "written") })),
    }),
  ),
});

const isAnswerSaveResponse = shape<AnswerSaveResponse>({ answer: nullable(shape<AnswerView>({ body: str, updatedAt: str })) });

/**
 * 解答を保存する。同じドメインへの PUT なので、ブラウザが Origin と Content-Length を付ける（Worker が確かめる）。
 * 送るのは解答の文だけ。
 */
export async function putAnswer(date: string, key: string, body: string): Promise<AnswerView | null> {
  const res = await fetch(`/api/answers/${date}/${encodeURIComponent(key)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ body }),
  });
  if (!res.ok) throw new Error(`status ${res.status}`);
  const data: unknown = await res.json();
  if (!isAnswerSaveResponse(data)) throw new Error("unexpected response");
  return data.answer;
}

/** 同じドメインの API を GET で読み、形を確かめて返す */
export async function getJson<T>(path: string, check: Check<T>): Promise<T> {
  const res = await fetch(path, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`status ${res.status}`);
  const data: unknown = await res.json();
  if (!check(data)) throw new Error("unexpected response");
  return data;
}
