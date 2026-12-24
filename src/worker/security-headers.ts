import type { MiddlewareHandler } from "hono";

/**
 * Content-Security-Policy（docs/security.md「3. 表示」）。
 *
 * `default-src 'none'` で全部を禁止してから、いま必要なものだけを自分のドメイン（'self'）に許可する。
 * - script-src / style-src: Vite が出力した JS と CSS を読むため
 * - connect-src: 画面の JS が、同じドメインの /api/ を読み書きするため（PR 3、docs/adr/0007）
 * - font-src: docs/ui.md の書体を、自分のドメイン（dist/assets/ の woff2）から配るため（PR 4、docs/adr/0010）
 * - base-uri / form-action / frame-ancestors: default-src では塞がらないので、個別に 'none' を書く
 *
 * 'unsafe-inline' と 'unsafe-eval' は使わない（テストで確認している）。外部のドメインも足さない。
 * 画像が必要になったら、その PR でここに足す。
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** すべての応答に付けるヘッダー。 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  // 宣言された Content-Type と違う種類として解釈させない
  "X-Content-Type-Options": "nosniff",
  // 外部へのリンクを開いても、どのページから来たかを送らない
  "Referrer-Policy": "no-referrer",
};

/**
 * 応答ができあがった後に、セキュリティヘッダーを付けるミドルウェア。
 *
 * `await next()` の後で処理するので、正常な応答だけでなく
 * notFound（404）と onError（500）が作った応答にも付く。
 */
export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();

  // ASSETS.fetch() などが返す Response のヘッダーは、書き換えられない（immutable）ことがある。
  // 応答が確定した後の c.header() は、Hono が Response を作り直してからヘッダーを足すので、その場合も付けられる。
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    c.header(name, value);
  }
};
