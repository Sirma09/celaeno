import { convertV4MiniflareOptions, Miniflare } from "miniflare";
// Vite の ?raw で、SQL ファイルの中身を文字列として読み込む（型は test/raw.d.ts）。
// migrations/ にファイルを足したら、ここにも足す（番号の順に実行する）
import migration0001 from "../../migrations/0001_collect.sql?raw";
import migration0002 from "../../migrations/0002_edition.sql?raw";
import migration0003 from "../../migrations/0003_explain.sql?raw";
import migration0004 from "../../migrations/0004_answers.sql?raw";

const MIGRATIONS = [migration0001, migration0002, migration0003, migration0004];

/**
 * テスト用の D1。miniflare が手元で workerd（Workers の実行環境）を起動し、その中の本物の D1 を使う。
 * 外部には通信しない。データは一時フォルダに置かれ、dispose() で消える。
 *
 * 使い方：
 *   const d1 = await createTestD1();   // 表だけがある空の D1
 *   ... d1.db を使う ...
 *   await d1.dispose();                // 終わったら workerd を止める
 */
export type TestD1 = { db: D1Database; dispose: () => Promise<void> };

export async function createTestD1(): Promise<TestD1> {
  // miniflare 5 の新しい設定の形は、既定で「dev registry」をリポジトリの外（利用者の設定フォルダ）に書く。
  // 旧い（v4 の）形で書いて convertV4MiniflareOptions で変換すると、registry は使われない（docs/adr/0005）。
  // resourcePersistencePath を書かないので、データは保存されない
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      // D1 を使うためだけに起動するので、Worker の中身は空でよい
      script: "export default {}",
      d1Databases: ["DB"],
    }),
  );
  // miniflare の D1 の型は、miniflare が持っている workers-types の版のもの。使い方は同じなので、こちらの型として扱う
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const m of MIGRATIONS) await applyMigration(db, m);
  return { db, dispose: () => mf.dispose() };
}

/**
 * マイグレーションの SQL を1文ずつ実行する。
 * `--` で始まる行（コメント）を除き、`;` で区切る。
 * migrations/ の SQL には、コメントや文字列の中に `;` を書かないこと。
 */
async function applyMigration(db: D1Database, sql: string): Promise<void> {
  const statements = sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  await db.batch(statements.map((s) => db.prepare(s)));
}
