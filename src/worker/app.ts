import { Hono } from "hono";
import { SOURCES } from "../shared/sources";
import { listRecentItems } from "./db";
import type { Bindings } from "./env";
import { answerRoutes } from "./routes/answers";
import { todayRoutes } from "./routes/today";
import { securityHeaders } from "./security-headers";

/*
 * 画面と API のリクエストを受ける Hono のアプリ。
 * Worker の入口（Workers が呼ぶもの）は index.ts にある。
 */

export type { Bindings } from "./env";

/** 一覧の API が返す記事の数の上限 */
export const ITEMS_LIMIT = 100;

export const app = new Hono<{ Bindings: Bindings }>();

// 最初に登録して、すべての応答を通す
app.use("*", securityHeaders);

// 収集した記事の見出し（新しい順）。PR 3 の動作確認用。読むだけで、何も書き換えない。
// 収集を始める URL は作らない。収集は Cron だけが起動する（docs/security.md「4. 利用者と管理」）
app.get("/api/items", async (c) => {
  const names = new Map(SOURCES.map((s) => [s.id, s.name]));
  const items = await listRecentItems(c.env.DB, ITEMS_LIMIT);
  return c.json({
    items: items.map((i) => ({
      source: names.get(i.sourceId) ?? i.sourceId,
      title: i.title,
      url: i.url,
      publishedAt: i.publishedAt,
    })),
  });
});

// 一覧と記事の画面が読む API（PR 4）
app.route("/api", todayRoutes);
// 自分の言葉で書く欄と Coverage（PR 6）
app.route("/api", answerRoutes);

// 画面のファイル（HTML、JS、CSS）は ASSETS から返す。HEAD もここに来る。
// ファイルがなければ ASSETS が 404 を返す。
app.get("*", (c) => c.env.ASSETS.fetch(c.req.raw));

// GET 以外など、どのルートにも当たらないとき
app.notFound((c) => c.text("Not Found", 404));

// 予期しない失敗。原因（エラーの中身）は利用者に見せない
app.onError((_err, c) => c.text("Internal Server Error", 500));
