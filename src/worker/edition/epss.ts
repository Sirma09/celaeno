import { EPSS_SOURCE, hostsOf } from "../../shared/sources";
import { safeFetch, type FetchFn } from "../collect/safe-fetch";
import { SETTINGS } from "../config";
import { compareCves, isCveId } from "./cve";

/**
 * EPSS の付加（docs/design.md「データの流れ」の 3）。
 *
 * EPSS は「この脆弱性が30日以内に悪用される確率の見込み」（0〜1）。FIRST が毎日計算して公開している。
 * その日の事件の CVE 番号だけを問い合わせる。
 *
 * - 問い合わせ先は EPSS_SOURCE の URL だけ。URL に付けるのは、形を確かめた CVE 番号だけ
 * - 取得は収集と同じ safeFetch を通す（許可ホスト、https:、転送、大きさ、時間の制限）
 * - 応答の JSON も信用しない。頼んだ CVE 番号で、値が 0〜1 のものだけを使う
 */

export type EpssScore = {
  cveId: string;
  /** 30日以内に悪用される確率の見込み（0〜1） */
  epss: number;
  /** すべての CVE の中での順位（0〜1。0.99 なら上位1%） */
  percentile: number;
  /** FIRST が計算した日（YYYY-MM-DD） */
  date: string;
};

export type EpssSource = { id: string; url: string; maxBytes: number };

export type EpssDeps = {
  fetchFn?: FetchFn;
  /** 省略すると EPSS_SOURCE。テストでは example.com の下のホストを渡す */
  source?: EpssSource;
  timeoutMs?: number;
};

export type EpssResult = { ok: true; scores: EpssScore[]; rejected: number } | { ok: false; error: string };

/**
 * 問い合わせの URL を作る。CVE 番号は形を確かめ、重複を除いて並べ、上限までにする。
 * 1つの URL に入れるのは epssBatchSize 件まで（URL が長くなりすぎないように）。
 */
export function buildEpssUrls(cves: readonly string[], baseUrl: string = EPSS_SOURCE.url): string[] {
  const valid = [...new Set(cves.filter(isCveId))].sort(compareCves).slice(0, SETTINGS.epssMaxCves);
  const urls: string[] = [];
  for (let i = 0; i < valid.length; i += SETTINGS.epssBatchSize) {
    const url = new URL(baseUrl);
    url.searchParams.set("cve", valid.slice(i, i + SETTINGS.epssBatchSize).join(","));
    urls.push(url.href);
  }
  return urls;
}

/** EPSS の JSON を読み、頼んだ CVE 番号の値だけを返す */
export function parseEpss(jsonText: string, requested: ReadonlySet<string>): { scores: EpssScore[]; rejected: number } | null {
  let data: unknown;
  try {
    data = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null || !("data" in data) || !Array.isArray(data.data)) return null;

  const scores: EpssScore[] = [];
  let rejected = 0;
  for (const row of data.data as unknown[]) {
    const score = toScore(row, requested);
    if (score === null) rejected++;
    else scores.push(score);
  }
  return { scores, rejected };
}

function toScore(row: unknown, requested: ReadonlySet<string>): EpssScore | null {
  if (typeof row !== "object" || row === null) return null;
  const r = row as Record<string, unknown>;
  if (typeof r.cve !== "string" || !requested.has(r.cve)) return null;
  const epss = toProbability(r.epss);
  const percentile = toProbability(r.percentile);
  if (epss === null || percentile === null) return null;
  if (typeof r.date !== "string" || !isRealDate(r.date)) return null;
  return { cveId: r.cve, epss, percentile, date: r.date };
}

/** "0.002240000" のような文字列か数値で、0〜1 のもの */
function toProbability(v: unknown): number | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  if (typeof v === "string" && !/^\d{1,2}(\.\d{1,12})?$/.test(v)) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1) return null;
  return n;
}

function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
}

/** EPSS を問い合わせる。1つでも失敗したら全体を失敗にする（その日は EPSS なしで選ぶ） */
export async function fetchEpss(cves: readonly string[], deps: EpssDeps = {}): Promise<EpssResult> {
  const source = deps.source ?? EPSS_SOURCE;
  const allowedHosts = hostsOf([{ url: source.url }]);
  const scores: EpssScore[] = [];
  let rejected = 0;

  for (const url of buildEpssUrls(cves, source.url)) {
    const requested = new Set(new URL(url).searchParams.get("cve")?.split(",") ?? []);
    const res = await safeFetch(url, { maxBytes: source.maxBytes, allowedHosts, fetchFn: deps.fetchFn, timeoutMs: deps.timeoutMs });
    if (!res.ok) return { ok: false, error: res.status === undefined ? res.reason : `${res.reason} ${res.status}` };
    // 条件付きリクエストは送っていないので、304 は来ない（来たら safeFetch が http_error にする）
    if (res.notModified) return { ok: false, error: "http_error 304" };
    const parsed = parseEpss(res.body, requested);
    if (parsed === null) return { ok: false, error: "parse_error" };
    scores.push(...parsed.scores);
    rejected += parsed.rejected;
  }
  return { ok: true, scores, rejected };
}
