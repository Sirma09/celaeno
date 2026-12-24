/**
 * wrangler.jsonc で Worker に渡しているもの（Workers は env として渡す）。
 * Hono のアプリ（app.ts）と Cron（index.ts）の両方が使う。
 */
export type Bindings = {
  /** Vite がビルドした dist/ の静的ファイル */
  ASSETS: Fetcher;
  /** 記事、情報源の状態、朝刊、解説、解答を入れるデータベース（migrations/ の表） */
  DB: D1Database;
  /**
   * Claude API のキー。Workers の secret として、人が登録する（`wrangler secret put ANTHROPIC_API_KEY`）。
   * 手元では .dev.vars に書く（.gitignore 済み）。コードと wrangler.jsonc には書かない。
   * ないときは解説を作らず、見出しと原文へのリンクだけになる
   */
  ANTHROPIC_API_KEY?: string;
};
