import { app, type Bindings } from "./app";
import { collectAll } from "./collect/collect";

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
   * 予定の時刻（scheduledTime）を「今回の収集の時刻」として使う。
   * waitUntil に渡すと、この関数が戻った後も、収集が終わるまで Worker が動き続ける。
   */
  scheduled(controller, env, ctx) {
    ctx.waitUntil(collectAll(env.DB, { now: new Date(controller.scheduledTime) }));
  },
} satisfies ExportedHandler<Bindings>;
