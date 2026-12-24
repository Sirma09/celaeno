import { SOURCES, type Source } from "../../shared/sources";
import { recordFailure, recordSuccess } from "../db";
import { SETTINGS } from "../config";
import { clusterIncidents, type EditionArticle } from "./cluster";
import { extractCves } from "./cve";
import { fetchEpss, type EpssDeps } from "./epss";
import { selectIncidents } from "./select";
import { getEdition, loadEpssScores, loadKevFacts, loadWindowItems, saveDraftEdition, saveEpssScores } from "./store";

/**
 * 朝刊を作る（docs/design.md「データの流れ」の 2 束ね → 3 付加 → 4 選ぶ）。
 *
 * 冪等にする工夫：
 * - 朝刊は日本時間の日付ごとに1つ。すでにあれば、作り直さずにそのまま使う
 * - 対象の記事は「初めて取得した時刻が、今回の時刻の24時間前から今回の時刻まで」のもの。
 *   今回の時刻は Cron の予定の時刻なので、やり直しても同じ記事が対象になる
 * - 選んだ結果は、1回の db.batch で保存する（途中まで書かれた朝刊は残らない）
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** 日本時間（UTC+9） */
const JST_OFFSET_MS = 9 * HOUR_MS;

export type EditionDeps = {
  /** 今回の時刻（Cron の予定の時刻） */
  now: Date;
  /** 省略すると SOURCES。テストでは example.com の下の情報源を渡す */
  sources?: readonly Source[];
  epss?: EpssDeps;
  /** Today の事件の解説の最初の状態。AI の解説を作るときは pending、作らないときは none */
  todayExplanation: "none" | "pending";
};

export type EditionOutcome = { date: string; created: boolean; today: number; also: number };

/** 日本時間の日付（YYYY-MM-DD） */
export function editionDateOf(now: Date): string {
  return new Date(now.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
}

export async function buildEdition(db: D1Database, deps: EditionDeps): Promise<EditionOutcome> {
  const date = editionDateOf(deps.now);
  if ((await getEdition(db, date)) !== null) return { date, created: false, today: 0, also: 0 };

  const to = deps.now.toISOString();
  const from = new Date(deps.now.getTime() - DAY_MS).toISOString();
  const publishedSince = new Date(deps.now.getTime() - SETTINGS.articleMaxAgeHours * HOUR_MS).toISOString();
  const addedSince = new Date(deps.now.getTime() - SETTINGS.kevNewDays * DAY_MS).toISOString().slice(0, 10);

  // 記事に情報源の段を付ける。一覧にない情報源の記事（外した情報源の古い記事など）は使わない
  const sourceById = new Map((deps.sources ?? SOURCES).map((s) => [s.id, s]));
  const articles: EditionArticle[] = [];
  for (const item of await loadWindowItems(db, from, to, publishedSince)) {
    const source = sourceById.get(item.sourceId);
    if (source === undefined) continue;
    articles.push({ ...item, tier: source.tier, domestic: source.domestic === true });
  }

  // 2 束ね
  const titleCves = [...new Set(articles.flatMap((a) => extractCves(a.title)))];
  const kev = await loadKevFacts(db, { from, to, addedSince }, titleCves);
  const incidents = clusterIncidents(articles, kev);

  // 3 付加（EPSS）。取れなくても、前に保存した値と KEV だけで選ぶ
  const cves = [...new Set(incidents.flatMap((i) => i.cveIds))];
  if (cves.length > 0) await refreshEpss(db, cves, deps);
  const epss = await loadEpssScores(db, cves);

  // 4 選ぶ
  const selection = selectIncidents(incidents, epss);
  await saveDraftEdition(db, { date, cutoffAt: to, createdAt: to }, selection, deps.todayExplanation);

  // ログには件数だけを出す。見出しは出さない
  console.log(JSON.stringify({ event: "edition", date, today: selection.today.length, also: selection.also.length }));
  return { date, created: true, today: selection.today.length, also: selection.also.length };
}

/** EPSS を問い合わせて保存し、情報源の状態（source_state の "epss" の行）に結果を記録する */
async function refreshEpss(db: D1Database, cves: readonly string[], deps: EditionDeps): Promise<void> {
  const sourceId = deps.epss?.source?.id ?? "epss";
  const result = await fetchEpss(cves, deps.epss);
  if (!result.ok) {
    await recordFailure(db, sourceId, deps.now, result.error);
    return;
  }
  await saveEpssScores(db, result.scores, deps.now);
  await recordSuccess(db, sourceId, deps.now, { etag: null, lastModified: null, saved: result.scores.length, rejected: result.rejected });
}
