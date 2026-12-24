import { hostsOf, SOURCES, type Source } from "../../shared/sources";
import { SETTINGS } from "../config";
import { loadSourceStates, recordFailure, recordSuccess, saveItems, saveItemTexts, saveKevEntries, type SourceState } from "../db";
import { htmlToText, truncate } from "../explain/sanitize";
import { FeedParseError, parseFeed } from "./feed";
import { validateFeedItems, type FeedItem } from "./items";
import { KevParseError, parseKev } from "./kev";
import { safeFetch, type FetchFn } from "./safe-fetch";

/**
 * 収集（docs/design.md「データの流れ」の 1）。
 *
 * 情報源ごとに「取得 → 解析 → 検査 → 保存 → 状態の記録」を行う。
 * 1つの情報源で何が起きても、その情報源の失敗として記録するだけで、ほかの情報源は続ける。
 */

export type CollectDeps = {
  /** 今回の収集の時刻。保存する時刻はすべてこれにそろえる */
  now: Date;
  /** 省略すると本物の fetch。テストでは決まった応答を返す関数を渡す */
  fetchFn?: FetchFn;
  /** 省略すると SOURCES 全部。テストでは example.com などの予約済みのホストの情報源を渡す */
  sources?: readonly Source[];
  /** テストで時間制限を短くするためだけに使う */
  timeoutMs?: number;
};

/** 1つの情報源の結果。ログとテストに使う。記事の中身は入れない */
export type SourceOutcome =
  | { sourceId: string; ok: true; notModified: boolean; saved: number; rejected: number }
  | { sourceId: string; ok: false; error: string };

export async function collectAll(db: D1Database, deps: CollectDeps): Promise<SourceOutcome[]> {
  const sources = deps.sources ?? SOURCES;
  // 取得先、転送先、記事の URL として認めるホスト。情報源の一覧から作る
  const allowedHosts = hostsOf(sources);

  let states: Map<string, SourceState>;
  try {
    states = await loadSourceStates(db);
  } catch {
    // 状態が読めなくても、条件付きリクエストを使わずに取得すればよい
    states = new Map();
  }

  // 情報源ごとに並行して動かす。collectSource は例外を投げないので、1つの失敗がほかを止めない
  const outcomes = await Promise.all(sources.map((s) => collectSource(db, s, states.get(s.id), allowedHosts, deps)));

  for (const o of outcomes) {
    // ログには情報源 ID と結果の分類だけを出す。記事の本文や見出しは出さない（docs/security.md「5. 秘密情報と費用」）
    console.log(JSON.stringify({ event: "collect", ...o }));
  }
  return outcomes;
}

/**
 * 解説の資料にする要約。HTML を文字だけにし、見えない文字を消し、長さを切る（src/worker/explain/sanitize.ts）。
 * 朝刊に入りうる新しい記事（公開日が articleMaxAgeHours 以内）だけにして、D1 への書き込みを抑える。
 */
export function textsForExplanation(items: readonly FeedItem[], now: Date): { url: string; text: string }[] {
  const since = new Date(now.getTime() - SETTINGS.articleMaxAgeHours * 60 * 60 * 1000).toISOString();
  return items.flatMap((i) => {
    if (i.summary === undefined || i.publishedAt < since) return [];
    const text = truncate(htmlToText(i.summary), SETTINGS.maxDocumentChars);
    return text === "" ? [] : [{ url: i.url, text }];
  });
}

export async function collectSource(
  db: D1Database,
  source: Source,
  state: SourceState | undefined,
  allowedHosts: ReadonlySet<string>,
  deps: CollectDeps,
): Promise<SourceOutcome> {
  const fail = async (error: string): Promise<SourceOutcome> => {
    try {
      await recordFailure(db, source.id, deps.now, error);
    } catch {
      // 状態の記録にも失敗したときは、ログだけに残る
    }
    return { sourceId: source.id, ok: false, error };
  };

  try {
    // 1. 取得
    const res = await safeFetch(source.url, {
      maxBytes: source.maxBytes,
      allowedHosts,
      etag: state?.etag,
      lastModified: state?.lastModified,
      fetchFn: deps.fetchFn,
      timeoutMs: deps.timeoutMs,
    });
    if (!res.ok) {
      return await fail(res.status === undefined ? res.reason : `${res.reason} ${res.status}`);
    }

    // 前回から変わっていない（304）。保存するものはないが、成功として記録する
    if (res.notModified) {
      const etag = state?.etag ?? null;
      const lastModified = state?.lastModified ?? null;
      await recordSuccess(db, source.id, deps.now, { etag, lastModified, saved: 0, rejected: 0 });
      return { sourceId: source.id, ok: true, notModified: true, saved: 0, rejected: 0 };
    }

    // 2〜4. 解析、検査、保存
    let saved: number;
    let rejected: number;
    if (source.kind === "kev") {
      const kev = parseKev(res.body);
      if (kev.entries.length === 0 && kev.rejected > 0) return await fail("no_valid_items");
      saved = await saveKevEntries(db, kev.entries, deps.now);
      rejected = kev.rejected;
    } else {
      const raw = parseFeed(res.body);
      const checked = validateFeedItems(raw, deps.now, allowedHosts);
      // 記事はあるのに1件も検査に通らないのは、形が変わったか、壊れている。気づけるように失敗にする
      if (checked.items.length === 0 && checked.rejected > 0) return await fail("no_valid_items");
      saved = await saveItems(db, source.id, checked.items, deps.now);
      rejected = checked.rejected;
      // 公式と研究の記事だけ、要約を解説の資料として一時的に保存する。報道は解説の根拠にしない（docs/design.md「情報源」）
      if (source.tier !== "news") await saveItemTexts(db, source.id, textsForExplanation(checked.items, deps.now));
    }

    // 5. 状態の記録。ETag は、保存まで成功したときだけ新しくする。
    //    解析に失敗したのに ETag を新しくすると、翌日 304 が返り、直った内容を取り直せなくなるため
    await recordSuccess(db, source.id, deps.now, { etag: res.etag, lastModified: res.lastModified, saved, rejected });
    return { sourceId: source.id, ok: true, notModified: false, saved, rejected };
  } catch (err) {
    if (err instanceof FeedParseError) return await fail(err.reason);
    if (err instanceof KevParseError) return await fail(err.reason);
    // D1 の失敗など、予期しないもの。中身は記録しない
    return await fail("internal_error");
  }
}
