import type { ReasonCode, SourceStatus, TodayResponse } from "../../shared/api";
import { ALLOWED_HOSTS } from "../../shared/sources";
import { el, internalLink } from "../dom";
import { formatDayTime, formatEditionDate } from "../format";
import { renderHeadline } from "../headlines";
import { articleHash } from "../router";

/**
 * 一覧の画面（docs/ui.md「画面」）。並びは、日付、進み具合、情報源の状態、Today、Also today。
 *
 * - 進み具合の分母は、その日の Today の実際の件数（設定値の上限ではない）
 * - Also today は見出しとリンクだけ。進み具合には数えない
 * - 文字はすべて textContent で入れる（dom.ts の el と safeLink）
 */

/** 選んだ理由を、画面に出す短い英語にする（点数は出さない） */
export const REASON_LABELS: Readonly<Record<ReasonCode, string>> = {
  kev_new: "Newly in KEV",
  official_and_research: "Official and research",
  epss_high: "High EPSS",
  domestic: "Reported in Japan",
  learning: "Worth learning",
};

export const MESSAGES = {
  empty: "Nothing worth your time today",
  done: "That is all for today",
  unconfirmed: "No official confirmation yet",
} as const;

export type ListState = { data: TodayResponse; read: ReadonlySet<string>; selectedKey: string | null };

export function renderList(state: ListState, allowedHosts: ReadonlySet<string> = ALLOWED_HOSTS): HTMLElement {
  const { data } = state;
  const root = el("div", { className: "list" });

  // 日付と進み具合
  const header = el("header", { className: "edition" });
  if (data.edition !== null) {
    const time = el("time", { className: "edition-date" }, formatEditionDate(data.edition.date));
    time.dateTime = data.edition.date;
    header.append(el("h2", { className: "edition-heading" }, time));

    const total = data.today.length;
    if (total > 0) {
      const done = data.today.filter((t) => state.read.has(t.key)).length;
      header.append(el("p", { className: "progress", attrs: { "aria-label": `Read ${done} of ${total}` } }, `${done} / ${total}`));
      if (done === total) header.append(el("p", { className: "status" }, MESSAGES.done));
    }
  }
  root.append(header);

  // 落ちている情報源
  const alerts = renderSourceAlerts(data.sources);
  if (alerts !== null) root.append(alerts);

  // Today
  const today = el("section", { className: "today", attrs: { "aria-labelledby": "today-heading" } }, el("h2", { attrs: { id: "today-heading" } }, "Today"));
  if (data.edition === null || data.today.length === 0) {
    today.append(el("p", { className: "status" }, MESSAGES.empty));
  } else {
    const list = el("ol", { className: "today-list" });
    for (const t of data.today) {
      const selected = t.key === state.selectedKey;
      const isRead = state.read.has(t.key);
      const link = internalLink(
        articleHash(data.edition.date, t.key),
        "today-link",
        el("span", { className: "title" }, t.title),
        el("span", { className: "reasons" }, t.reasons.map((r) => REASON_LABELS[r]).join(" · ")),
        el("span", { className: "meta" }, t.sources.join(", ")),
      );
      if (isRead) link.append(el("span", { className: "read-mark" }, "Read"));
      if (selected) link.setAttribute("aria-current", "page");
      list.append(el("li", { className: ["today-item", isRead ? "is-read" : "", selected ? "is-selected" : ""].filter(Boolean).join(" ") }, link));
    }
    today.append(list);
  }
  root.append(today);

  // Also today：見出しとリンクだけ
  if (data.also.length > 0) {
    const list = el("ul", { className: "also-list" });
    for (const a of data.also) {
      const li = renderHeadline({ source: a.sources.join(", "), title: a.title, url: a.url ?? "", publishedAt: a.publishedAt }, allowedHosts);
      if (!a.official && !a.research) li.append(el("p", { className: "unconfirmed" }, MESSAGES.unconfirmed));
      list.append(li);
    }
    root.append(
      el("section", { className: "also", attrs: { "aria-labelledby": "also-heading" } }, el("h2", { attrs: { id: "also-heading" } }, "Also today"), list),
    );
  }
  return root;
}

/** 「JPCERT/CC is not responding. Last updated Dec 16, 6:00」（docs/ui.md「状態ごとの言葉」） */
export function sourceAlertText(s: SourceStatus): string {
  const last = s.lastSuccessAt === null ? "" : formatDayTime(s.lastSuccessAt);
  return last === "" ? `${s.name} is not responding.` : `${s.name} is not responding. Last updated ${last}`;
}

function renderSourceAlerts(sources: readonly SourceStatus[]): HTMLElement | null {
  const down = sources.filter((s) => !s.ok);
  if (down.length === 0) return null;
  return el("div", { className: "source-alerts", attrs: { role: "status" } }, ...down.map((s) => el("p", {}, sourceAlertText(s))));
}
