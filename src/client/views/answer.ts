import { ANSWER_MAX_CHARS, type AnswerView } from "../../shared/api";
import { el } from "../dom";
import { formatDayTime } from "../format";

/**
 * 自分の言葉で書く欄（docs/ui.md「画面」「操作」）。記事の画面のいちばん下に置く。Today の事件だけ。
 *
 * - 書きかけは自動で保存する。打つのが止まってから autosaveMs ミリ秒後に送る
 * - Save ボタンでも、すぐに保存できる（キーボードだけで、一覧から解答の保存までできる）
 * - 保存の状態は role="status" で読み上げる。失敗は色だけでなく、文で知らせる
 * - 解答の文は textarea の value に入れる（HTML として解釈されない）
 */

export const SAVE_MESSAGES = {
  unsaved: "Not saved yet",
  saving: "Saving",
  failed: "Could not save. Try again.",
  saved: (at: string) => `Saved ${formatDayTime(at)}`,
  cleared: "Cleared",
} as const;

export type AnswerOptions = {
  answer: AnswerView | null;
  /** 解答を送る。保存した結果（空なら null）を返す。失敗したら例外を投げる */
  save: (body: string) => Promise<AnswerView | null>;
  /** 保存できたときに呼ぶ（main.ts が、読み込んだ記事の控えを書き換える） */
  onSaved?: (answer: AnswerView | null) => void;
  autosaveMs?: number;
};

export function renderAnswer(options: AnswerOptions): HTMLElement {
  const textarea = el("textarea", { attrs: { id: "answer-input", lang: "ja", rows: "6", "aria-describedby": "answer-prompt answer-status" } });
  textarea.maxLength = ANSWER_MAX_CHARS;
  textarea.value = options.answer?.body ?? "";

  const status = el("p", { className: "save-status", attrs: { id: "answer-status", role: "status", "aria-live": "polite" } });
  const button = el("button", { className: "primary-button", attrs: { type: "button" } }, "Save");

  let saved = textarea.value;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<void> | null = null;

  const show = (text: string, error = false) => {
    status.textContent = text;
    status.classList.toggle("is-error", error);
  };
  if (options.answer !== null) show(SAVE_MESSAGES.saved(options.answer.updatedAt));

  /** いまの文を保存する。保存中に呼ばれたら、終わってから最新の文でもう一度保存する */
  const saveNow = async (): Promise<void> => {
    clearTimeout(timer);
    if (inFlight !== null) {
      await inFlight;
      return saveNow();
    }
    const body = textarea.value;
    if (body === saved) return;
    show(SAVE_MESSAGES.saving);
    inFlight = (async () => {
      try {
        const result = await options.save(body);
        saved = body;
        options.onSaved?.(result);
        if (textarea.value === body) show(result === null ? SAVE_MESSAGES.cleared : SAVE_MESSAGES.saved(result.updatedAt));
      } catch {
        show(SAVE_MESSAGES.failed, true);
      }
    })();
    await inFlight;
    inFlight = null;
  };

  textarea.addEventListener("input", () => {
    show(SAVE_MESSAGES.unsaved);
    clearTimeout(timer);
    timer = setTimeout(() => void saveNow(), options.autosaveMs ?? 1500);
  });
  button.addEventListener("click", () => void saveNow());

  return el(
    "section",
    { className: "article-section answer", attrs: { "aria-labelledby": "answer-title" } },
    el("h3", { attrs: { id: "answer-title" } }, el("label", { attrs: { for: "answer-input" } }, "In your words")),
    el("p", { className: "prompt", attrs: { id: "answer-prompt" } }, "Explain this story as you would to a colleague."),
    textarea,
    el("div", { className: "answer-actions" }, button, status),
  );
}
