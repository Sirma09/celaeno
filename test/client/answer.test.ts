/**
 * @vitest-environment jsdom
 * @vitest-environment-options {"runScripts":"outside-only"}
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWER_MAX_CHARS, type AnswerView } from "../../src/shared/api";
import { handleKey, type KeyHandlers } from "../../src/client/keyboard";
import { renderAnswer, SAVE_MESSAGES } from "../../src/client/views/answer";
import { renderCoverage, STATUS_LABELS } from "../../src/client/views/coverage";

/** 自分の言葉で書く欄と Coverage の画面（docs/ui.md「画面」「操作」）。解答はすべて架空 */

const XSS = `<img src=x onerror=alert(1)>`;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

function setup(answer: AnswerView | null = null, save?: (body: string) => Promise<AnswerView | null>) {
  const calls: string[] = [];
  const saved: (AnswerView | null)[] = [];
  const root = renderAnswer({
    answer,
    autosaveMs: 1000,
    save: save ?? (async (body) => (calls.push(body), body.trim() === "" ? null : { body, updatedAt: "2026-12-23T21:30:00.000Z" })),
    onSaved: (a) => saved.push(a),
  });
  document.body.append(root);
  const textarea = root.querySelector("textarea")!;
  const button = root.querySelector("button")!;
  const status = root.querySelector(".save-status")!;
  const type = (text: string) => {
    textarea.value = text;
    textarea.dispatchEvent(new Event("input"));
  };
  return { root, textarea, button, status, type, calls, saved };
}

describe("renderAnswer", () => {
  it("書いた解答を textarea の値として入れる。タグは HTML として解釈しない（攻撃テスト）", () => {
    const { root, textarea, status } = setup({ body: XSS, updatedAt: "2026-12-23T21:00:00.000Z" });
    expect(textarea.value).toBe(XSS);
    expect(root.querySelector("img")).toBeNull();
    expect(status.textContent).toBe(SAVE_MESSAGES.saved("2026-12-23T21:00:00.000Z"));
  });

  it("見出しのラベルで textarea を読み上げ、状態は role=status で知らせる", () => {
    const { root, textarea, status } = setup();
    expect(root.querySelector(`label[for="${textarea.id}"]`)?.textContent).toBe("In your words");
    expect(status.getAttribute("role")).toBe("status");
    expect(textarea.maxLength).toBe(ANSWER_MAX_CHARS);
  });

  it("打つのが止まってから自動で保存する。打ち続けている間は送らない", async () => {
    const { type, calls, status, saved } = setup();
    type("架空の");
    await vi.advanceTimersByTimeAsync(500);
    type("架空の解答");
    expect(status.textContent).toBe(SAVE_MESSAGES.unsaved);
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual(["架空の解答"]);
    expect(status.textContent).toBe(SAVE_MESSAGES.saved("2026-12-23T21:30:00.000Z"));
    expect(saved).toHaveLength(1);
  });

  it("Save ボタンで、すぐに保存する。同じ文は二度送らない", async () => {
    const { type, button, calls } = setup();
    type("架空の解答");
    button.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(["架空の解答"]);
    button.click();
    await vi.advanceTimersByTimeAsync(2000);
    expect(calls).toEqual(["架空の解答"]);
  });

  it("全部消して保存すると Cleared", async () => {
    const { type, button, status } = setup({ body: "前の解答", updatedAt: "2026-12-23T21:00:00.000Z" });
    type("");
    button.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(status.textContent).toBe(SAVE_MESSAGES.cleared);
  });

  it("保存に失敗したら、文と色で知らせ、書いた文は残す", async () => {
    const { type, button, status, textarea } = setup(null, async () => {
      throw new Error("status 403");
    });
    type("架空の解答");
    button.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(status.textContent).toBe(SAVE_MESSAGES.failed);
    expect(status.classList.contains("is-error")).toBe(true);
    expect(textarea.value).toBe("架空の解答");
  });

  it("保存中にまた書いたら、終わってから最新の文で保存し直す", async () => {
    let release: (() => void) | undefined;
    const calls: string[] = [];
    const { type, button } = setup(null, (body) => {
      calls.push(body);
      return new Promise((resolve) => {
        release = () => resolve({ body, updatedAt: "2026-12-23T21:30:00.000Z" });
      });
    });
    type("一");
    button.click();
    await vi.advanceTimersByTimeAsync(0);
    type("一二");
    button.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(["一"]);
    release?.();
    await vi.advanceTimersByTimeAsync(0);
    release?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(["一", "一二"]);
  });

  it("textarea で打っている間は、j や 1 のキーが効かない", () => {
    const { textarea } = setup();
    const called: string[] = [];
    const handlers: KeyHandlers = { next: () => called.push("next"), prev: () => called.push("prev"), depth: () => called.push("depth"), openSource: () => called.push("open") };
    for (const key of ["j", "k", "1", "o"]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true });
      Object.defineProperty(event, "target", { value: textarea });
      handleKey(event, handlers);
    }
    expect(called).toEqual([]);
  });
});

describe("renderCoverage", () => {
  it("分野ごとに、用語と状態を文で示す。用語のタグは文字として出す", () => {
    const root = renderCoverage({
      fields: [
        { field: "脆弱性の種類", concepts: [{ term: "認証回避", status: "written" }, { term: XSS, status: "not_yet" }] },
        { field: "情報源と指標", concepts: [{ term: "KEV", status: "seen" }] },
      ],
    });
    expect([...root.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["脆弱性の種類", "情報源と指標"]);
    expect([...root.querySelectorAll("dd")].map((d) => d.textContent)).toEqual([STATUS_LABELS.written, STATUS_LABELS.not_yet, STATUS_LABELS.seen]);
    expect(root.querySelector(".progress")?.textContent).toBe("1 / 3");
    expect(root.querySelector("img")).toBeNull();
    expect(root.textContent).toContain(XSS);
  });

  it("概念がなければ、そのことを書く", () => {
    expect(renderCoverage({ fields: [] }).textContent).toContain("No concepts yet.");
  });
});
