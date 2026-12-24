import { app, type Bindings } from "./app";
import { createAnthropicModel } from "./explain/model";
import { runMorning } from "./morning";

/**
 * Worker の入口（wrangler.jsonc の main）。
 * Workers は、画面などのリクエストでは fetch を、Cron Triggers（wrangler.jsonc の triggers.crons）では scheduled を呼ぶ。
 *
 * 注意：このファイルからは default だけを export する。
 * main のファイルが export したものは、Workers がすべて「入口」として扱う。
 * 定数などを export すると、Worker が起動しない（PR 3 で実際に起きた。test/worker.test.ts で確かめている）。
 */
export default {
  fetch: app.fetch,

  /**
   * 予定の時刻（scheduledTime）を「今回の時刻」として使う。収集、朝刊、解説の時刻はすべてこれにそろえる。
   * waitUntil に渡すと、この関数が戻った後も、毎朝の流れが終わるまで Worker が動き続ける。
   */
  scheduled(controller, env, ctx) {
    // API キーは Workers の secret から読む。なければ解説を作らない
    const model = env.ANTHROPIC_API_KEY ? createAnthropicModel(env.ANTHROPIC_API_KEY) : null;
    ctx.waitUntil(runMorning(env.DB, { now: new Date(controller.scheduledTime), model }));
  },
} satisfies ExportedHandler<Bindings>;
