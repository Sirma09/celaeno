import { SETTINGS } from "../config";
import type { Incident } from "./cluster";
import type { EpssScore } from "./epss";

/**
 * 選ぶ（docs/design.md「データの流れ」の 4、「選び方」）。
 *
 * 点数は画面に出さない。並べる理由を、言葉（理由のコード）で残す。
 * 理由は次の順に強い。
 *   1. kev_new                KEV に新しく載った
 *   2. official_and_research  公式と研究の両方が取り上げた
 *   3. epss_high              EPSS が高い
 *   4. domestic               国内の情報源が取り上げた（国内で影響が出ていることの目安。docs/adr/0009）
 *   5. learning               学ぶ価値が高い研究（ほかの理由がない研究記事。1日 learningPerDay 件まで）
 *
 * Today に入れるのは、理由が1つ以上あり、公式か研究の裏付けがある事件だけ。
 * 解説の根拠は公式と研究の原文に置く（docs/design.md「情報源」）ので、報道だけの事件は解説できないため。
 * Today は最大 SETTINGS.todayLimit 件。残りは Also today（見出しとリンクだけ）に、新しい順に並べる。
 */

export const REASONS = ["kev_new", "official_and_research", "epss_high", "domestic", "learning"] as const;
export type Reason = (typeof REASONS)[number];

export type RankedIncident = Incident & {
  title: string;
  /** 見出しに使った記事の ID。一覧ではこの記事にリンクする。KEV だけの事件は null */
  primaryItemId: number | null;
  reasons: Reason[];
  /** 公式の情報源（KEV を含む）が取り上げたか */
  official: boolean;
  /** 研究の情報源が取り上げたか */
  research: boolean;
  /** この事件の CVE 番号の EPSS のうち、いちばん高いもの。なければ null */
  maxEpss: number | null;
  /** いちばん新しい日付（記事の公開日か、KEV に載った日）。ISO 8601 */
  latestAt: string;
};

export type Selection = { today: RankedIncident[]; also: RankedIncident[] };

export function selectIncidents(incidents: readonly Incident[], epss: ReadonlyMap<string, EpssScore>): Selection {
  const ranked = incidents.map((i) => rank(i, epss));

  // Today の候補を、理由の強い順に並べる
  const candidates = ranked.filter((r) => r.reasons.length > 0 && (r.official || r.research)).sort(compareForToday);

  const today: RankedIncident[] = [];
  let learning = 0;
  for (const c of candidates) {
    if (today.length >= SETTINGS.todayLimit) break;
    // ほかの理由がない研究記事は、1日の上限まで
    if (c.reasons.length === 1 && c.reasons[0] === "learning") {
      if (learning >= SETTINGS.learningPerDay) continue;
      learning++;
    }
    today.push(c);
  }

  const picked = new Set(today.map((t) => t.key));
  const also = ranked
    .filter((r) => !picked.has(r.key))
    .sort((a, b) => b.latestAt.localeCompare(a.latestAt) || a.key.localeCompare(b.key))
    .slice(0, SETTINGS.alsoTodayLimit);

  return { today, also };
}

/** 事件に理由、裏付けの有無、見出しなどを付ける */
export function rank(incident: Incident, epss: ReadonlyMap<string, EpssScore>): RankedIncident {
  const official = incident.kev.length > 0 || incident.articles.some((a) => a.tier === "official");
  const research = incident.articles.some((a) => a.tier === "research");
  const scores = incident.cveIds.map((c) => epss.get(c)?.epss).filter((e): e is number => e !== undefined);
  const maxEpss = scores.length > 0 ? Math.max(...scores) : null;

  const reasons: Reason[] = [];
  if (incident.kev.some((k) => k.isNew)) reasons.push("kev_new");
  if (official && research) reasons.push("official_and_research");
  if (maxEpss !== null && maxEpss >= SETTINGS.epssHighThreshold) reasons.push("epss_high");
  if (incident.articles.some((a) => a.domestic)) reasons.push("domestic");
  if (reasons.length === 0 && research) reasons.push("learning");

  return { ...incident, ...headlineOf(incident), reasons, official, research, maxEpss, latestAt: latestOf(incident) };
}

/**
 * 理由の強い順。同じなら、理由の数、情報源の数、EPSS、新しさ、ID の順に比べる。
 * 最後に ID で比べるので、同じ入力からは必ず同じ順になる（冪等）。
 */
function compareForToday(a: RankedIncident, b: RankedIncident): number {
  return (
    strongest(a) - strongest(b) ||
    b.reasons.length - a.reasons.length ||
    sourceCount(b) - sourceCount(a) ||
    (b.maxEpss ?? -1) - (a.maxEpss ?? -1) ||
    b.latestAt.localeCompare(a.latestAt) ||
    a.key.localeCompare(b.key)
  );
}

function strongest(r: RankedIncident): number {
  const first = r.reasons[0];
  return first === undefined ? REASONS.length : REASONS.indexOf(first);
}

function sourceCount(r: RankedIncident): number {
  return new Set(r.articles.map((a) => a.sourceId)).size + (r.kev.length > 0 ? 1 : 0);
}

const TIER_ORDER = { official: 0, research: 1, news: 2 } as const;

/**
 * 事件の見出しと、その見出しの記事（一覧でリンクにする記事）。
 * 公式、研究、報道の順に、いちばん古い記事を選ぶ。記事がなければ KEV の脆弱性名で、リンクはない
 */
function headlineOf(incident: Incident): { title: string; primaryItemId: number | null } {
  const best = [...incident.articles].sort(
    (a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || a.publishedAt.localeCompare(b.publishedAt) || a.itemId - b.itemId,
  )[0];
  if (best !== undefined) return { title: best.title, primaryItemId: best.itemId };
  return { title: incident.kev[0]?.name ?? incident.key, primaryItemId: null };
}

function latestOf(incident: Incident): string {
  const dates = [...incident.articles.map((a) => a.publishedAt), ...incident.kev.map((k) => `${k.dateAdded}T00:00:00.000Z`)];
  return dates.sort().at(-1) ?? "";
}
