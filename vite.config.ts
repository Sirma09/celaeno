import { defineConfig } from "vitest/config";

// server.host は設定しない。既定のまま localhost だけで待ち受ける（docs/security.md「6. 部品とCI」）
export default defineConfig({
  build: {
    outDir: "dist",
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // テストから外部に通信しないように、本物の fetch を差し替える
    setupFiles: ["test/setup.ts"],
  },
});
