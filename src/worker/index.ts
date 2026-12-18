import { Hono } from "hono";
import { securityHeaders } from "./security-headers";

/** wrangler.jsonc で Worker に渡しているもの。 */
export type Bindings = {
  /** Vite がビルドした dist/ の静的ファイル */
  ASSETS: Fetcher;
};

export const app = new Hono<{ Bindings: Bindings }>();

// 最初に登録して、すべての応答を通す
app.use("*", securityHeaders);

// 画面のファイル（HTML、JS、CSS）は ASSETS から返す。HEAD もここに来る。
// ファイルがなければ ASSETS が 404 を返す。
app.get("*", (c) => c.env.ASSETS.fetch(c.req.raw));

// GET 以外など、どのルートにも当たらないとき
app.notFound((c) => c.text("Not Found", 404));

// 予期しない失敗。原因（エラーの中身）は利用者に見せない
app.onError((_err, c) => c.text("Internal Server Error", 500));

export default app;
