/**
 * すべてのテストの前に読み込む（vite.config.ts の test.setupFiles）。
 *
 * テストから外部に通信しないように、本物の fetch を「呼ばれたら失敗する関数」に差し替える。
 * 収集のテストは、必ず決まった応答を返す偽の fetch（test/helpers/fake-fetch.ts）を渡して動かす。
 * 渡し忘れて本物の fetch に届きそうになったら、ここで失敗するので気づける。
 *
 * 手元の D1 を動かす miniflare は、自分の部品（undici）で workerd と通信するので、この差し替えの影響を受けない。
 */
globalThis.fetch = async (input: RequestInfo | URL) => {
  const url = input instanceof Request ? input.url : String(input);
  throw new Error(`テストから外部への通信は禁止しています: ${url}`);
};

// 一覧画面のテスト（jsdom）には XMLHttpRequest もある。jsdom の resources の設定と関係なく通信できるので、これも塞ぐ
if ("XMLHttpRequest" in globalThis) {
  Object.defineProperty(globalThis, "XMLHttpRequest", {
    configurable: true,
    writable: true,
    value: class {
      constructor() {
        throw new Error("テストから外部への通信は禁止しています: XMLHttpRequest");
      }
    },
  });
}
