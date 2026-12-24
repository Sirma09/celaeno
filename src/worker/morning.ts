import type { Source } from "../shared/sources";
import { collectAll, type CollectDeps } from "./collect/collect";
import { deleteItemTexts } from "./db";
import { buildEdition, type EditionDeps } from "./edition/edition";
import { getEdition, publishEdition } from "./edition/store";
import { explainEdition } from "./explain/explain";
import type { ModelClient } from "./explain/model";

/**
 * 毎朝の流れ（docs/design.md「データの流れ」の 1〜7）。Cron から呼ばれる。
 *
 *   1 収集 → 2 束ね → 3 付加 → 4 選ぶ → 5 解説 → 6 検査 → 7 公開 → 原文を消す
 *
 * どの段階も、やり直しても結果が変わらないように書いてある（冪等）。
 * 途中の段階が失敗しても、作れたところまでで朝刊を確定する。解説がない事件は、見出しと原文へのリンクだけになる。
 */

export type MorningDeps = {
  now: Date;
  /** AI を呼ぶ関数。API キーがないときは null（解説を作らない） */
  model?: ModelClient | null;
  /** テストでだけ渡す。省略すると本物の情報源と fetch */
  sources?: readonly Source[];
  fetchFn?: CollectDeps["fetchFn"];
  epss?: EditionDeps["epss"];
};

export async function runMorning(db: D1Database, deps: MorningDeps): Promise<void> {
  try {
    // 1 収集。情報源ごとの失敗は collectAll の中で記録され、ここまで例外は来ない
    await collectAll(db, { now: deps.now, fetchFn: deps.fetchFn, sources: deps.sources });

    // 2〜4 束ね、付加、選ぶ。Today の事件は、解説を作る前（pending）として保存する
    let date: string;
    try {
      ({ date } = await buildEdition(db, { now: deps.now, sources: deps.sources, epss: deps.epss, todayExplanation: "pending" }));
    } catch {
      // 朝刊を作れなかった。中身はログに出さない。前の日の朝刊が表示されたままになる
      console.log(JSON.stringify({ event: "edition", ok: false }));
      return;
    }

    // 5〜6 解説と検査。確定する前の朝刊だけ。失敗しても、解説なしで確定に進む
    const edition = await getEdition(db, date);
    if (edition?.status === "draft" && deps.model) {
      try {
        await explainEdition(db, date, { now: deps.now, model: deps.model, sources: deps.sources });
      } catch {
        console.log(JSON.stringify({ event: "explain", date, ok: false }));
      }
    }

    // 7 公開
    await publishEdition(db, date, deps.now);
  } finally {
    // 原文は、検査が終わったら消す（docs/security.md「2. AIによる解説」）。途中で失敗しても消す
    await deleteItemTexts(db).catch(() => console.log(JSON.stringify({ event: "delete_texts", ok: false })));
  }
}
