import { Hono } from "hono";
import {
  DATE_PATTERN,
  INCIDENT_KEY_PATTERN,
  type AlsoEntry,
  type Citation,
  type ExplainedText,
  type ExplanationView,
  type IncidentArticle,
  type IncidentResponse,
  type ReasonCode,
  type SourceStatus,
  type TimelineEntry,
  type TodayEntry,
  type TodayResponse,
} from "../../shared/api";
import { EPSS_SOURCE, SOURCES } from "../../shared/sources";
import { loadSourceStates } from "../db";
import type { Bindings } from "../env";
import {
  getEditionIncident,
  getLatestPublishedEdition,
  listEditionArticles,
  listEditionIncidents,
  listKevEntries,
  loadEpssScores,
  type EditionArticleRow,
} from "../edition/store";
import { loadAnswer } from "../answers/store";
import { REASONS } from "../edition/select";
import type { DocumentRef } from "../explain/documents";
import { parseStoredExplanation, type StoredClaim } from "../explain/schema";
import { dictionaryTerms, loadExplanation } from "../explain/store";

/**
 * 一覧と記事の画面が読む API。読むだけで、何も書き換えない。
 *
 * - GET /api/today                       確定した最新の朝刊（Today、Also today、情報源の状態）
 * - GET /api/incidents/:date/:key        記事の画面（事実、時間軸、原文へのリンク、解説、自分の解答）
 *
 * URL は記事の URL をそのまま返す。リンクにしてよいかは、画面が許可リストで確かめる（docs/security.md「3. 表示」）。
 */
export const todayRoutes = new Hono<{ Bindings: Bindings }>();

const sourceById = new Map(SOURCES.map((s) => [s.id, s]));

function sourceName(sourceId: string): string {
  return sourceById.get(sourceId)?.name ?? sourceId;
}

todayRoutes.get("/today", async (c) => {
  const db = c.env.DB;
  const sources = await sourceStatuses(db);
  const edition = await getLatestPublishedEdition(db);
  if (edition === null || edition.publishedAt === null) {
    return c.json<TodayResponse>({ edition: null, today: [], also: [], sources });
  }

  const incidents = await listEditionIncidents(db, edition.date);
  const byKey = groupByKey(await listEditionArticles(db, edition.date));
  const kevCves = new Set((await listKevEntries(db, [...new Set(incidents.flatMap((i) => i.cveIds))])).map((k) => k.cveId));

  const today: TodayEntry[] = [];
  const also: AlsoEntry[] = [];
  for (const i of incidents) {
    const list = byKey.get(i.key) ?? [];
    const names = namesOf(list, i.cveIds.some((cve) => kevCves.has(cve)));
    if (i.section === "today") {
      today.push({ key: i.key, title: i.title, cveIds: i.cveIds, reasons: reasonCodes(i.reasons), official: i.official, research: i.research, sources: names });
    } else {
      const primary = list.find((a) => a.itemId === i.primaryItemId);
      also.push({
        key: i.key,
        title: i.title,
        url: primary?.url ?? null,
        publishedAt: primary?.publishedAt ?? "",
        sources: names,
        official: i.official,
        research: i.research,
      });
    }
  }
  return c.json<TodayResponse>({ edition: { date: edition.date, publishedAt: edition.publishedAt }, today, also, sources });
});

todayRoutes.get("/incidents/:date/:key", async (c) => {
  const date = c.req.param("date");
  const key = c.req.param("key");
  // URL から来た値は、形を確かめてから使う
  if (!DATE_PATTERN.test(date) || !INCIDENT_KEY_PATTERN.test(key)) return c.json({ error: "not_found" }, 404);

  const db = c.env.DB;
  const incident = await getEditionIncident(db, date, key);
  if (incident === null) return c.json({ error: "not_found" }, 404);

  const rows = await listEditionArticles(db, date, key);
  const articles: IncidentArticle[] = rows.map((a) => ({
    title: a.title,
    url: a.url,
    source: sourceName(a.sourceId),
    tier: sourceById.get(a.sourceId)?.tier ?? "news",
    publishedAt: a.publishedAt,
  }));
  const kev = await listKevEntries(db, incident.cveIds);
  const epss = [...(await loadEpssScores(db, incident.cveIds)).values()];

  const timeline: TimelineEntry[] = [
    ...articles.map((a): TimelineEntry => ({ at: a.publishedAt, kind: "article", label: a.source, text: a.title })),
    ...kev.map((k): TimelineEntry => ({ at: k.dateAdded, kind: "kev_added", label: "Added to CISA KEV", text: k.cveId })),
    ...kev.flatMap((k): TimelineEntry[] => (k.dueDate === null ? [] : [{ at: k.dueDate, kind: "kev_due", label: "CISA due date", text: k.cveId }])),
  ].sort((a, b) => a.at.localeCompare(b.at));

  return c.json<IncidentResponse>({
    date,
    key,
    section: incident.section,
    title: incident.title,
    cveIds: incident.cveIds,
    reasons: reasonCodes(incident.reasons),
    official: incident.official,
    research: incident.research,
    articles,
    facts: { kev, epss },
    timeline,
    explanation: incident.explanation === "ok" ? await explanationView(db, date, key, rows) : null,
    answer: incident.section === "today" ? await loadAnswer(db, date, key) : null,
  });
});

/**
 * 検査に通った解説を、画面に出す形にする。
 * 出典は資料 ID（S1、KEV など）から、データベースの記事の URL を引く。AI が書いた URL は使わない（そもそも書かせない）。
 */
async function explanationView(db: D1Database, date: string, key: string, articles: readonly EditionArticleRow[]): Promise<ExplanationView | null> {
  const row = await loadExplanation(db, date, key);
  if (row === null) return null;
  const body = parseStoredExplanation(row.body);
  const documents = parseDocuments(row.documents);
  if (body === null || documents === null) return null;

  const articleById = new Map(articles.map((a) => [a.itemId, a]));
  const cite = (c: StoredClaim): ExplainedText => {
    const ref = documents.get(c.sourceId);
    let citation: Citation | null = null;
    if (ref?.kind === "kev") citation = { source: "CISA KEV", url: null };
    else if (ref?.kind === "epss") citation = { source: EPSS_SOURCE.name, url: null };
    else if (ref?.kind === "item") {
      const a = articleById.get(ref.itemId);
      if (a !== undefined) citation = { source: sourceName(a.sourceId), url: a.url };
    }
    return { text: c.text, citations: citation === null ? [] : [citation] };
  };

  const inDictionary = await dictionaryTerms(db, body.terms.map((t) => t.term));
  return {
    conclusions: body.conclusions.map(cite),
    levels: { basics: body.levels.basics.map(cite), exam: body.levels.exam.map(cite), field: body.levels.field.map(cite) },
    analogies: body.analogies,
    terms: body.terms.map((t) => ({ term: t.term, description: t.description, inDictionary: inDictionary.has(t.term) })),
    changes: body.changes.map(cite),
    defender: body.defender.map(cite),
  };
}

/** 資料 ID と出典の対応（explanations.documents）を戻す */
function parseDocuments(json: string): Map<string, DocumentRef> | null {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const map = new Map<string, DocumentRef>();
  for (const [id, ref] of Object.entries(v as Record<string, unknown>)) {
    if (typeof ref !== "object" || ref === null) continue;
    const r = ref as Record<string, unknown>;
    if (r.kind === "kev" || r.kind === "epss") map.set(id, { kind: r.kind });
    else if (r.kind === "item" && typeof r.itemId === "number") map.set(id, { kind: "item", itemId: r.itemId });
  }
  return map;
}

/** 情報源（記事のフィードと EPSS）の状態。まだ一度も取得していない情報源は、落ちているとはみなさない */
async function sourceStatuses(db: D1Database): Promise<SourceStatus[]> {
  const states = await loadSourceStates(db);
  return [...SOURCES, EPSS_SOURCE].map((s) => {
    const state = states.get(s.id);
    return { id: s.id, name: s.name, ok: state === undefined || state.lastError === null, lastSuccessAt: state?.lastSuccessAt ?? null };
  });
}

function groupByKey(rows: readonly EditionArticleRow[]): Map<string, EditionArticleRow[]> {
  const map = new Map<string, EditionArticleRow[]>();
  for (const r of rows) {
    const list = map.get(r.key) ?? [];
    list.push(r);
    map.set(r.key, list);
  }
  return map;
}

/** 情報源の名前の一覧（重複なし）。KEV に載っている事件は、CISA KEV を先頭に足す */
function namesOf(rows: readonly EditionArticleRow[], inKev: boolean): string[] {
  const names = [...new Set(rows.map((r) => sourceName(r.sourceId)))];
  return inKev ? ["CISA KEV", ...names] : names;
}

function reasonCodes(list: readonly string[]): ReasonCode[] {
  return list.filter((r): r is ReasonCode => (REASONS as readonly string[]).includes(r));
}
