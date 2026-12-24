import type { CoverageConcept, CoverageResponse } from "../../shared/api";
import { el } from "../dom";

/**
 * Coverage の画面（docs/ui.md「画面」）。分野ごとに、概念辞典の用語とその状態を並べる。
 * 状態は色だけでなく、文（Not yet / Seen / Written）で示す。
 */

export const STATUS_LABELS: Readonly<Record<CoverageConcept["status"], string>> = {
  not_yet: "Not yet",
  seen: "Seen",
  written: "Written",
};

export function renderCoverage(data: CoverageResponse): HTMLElement {
  const root = el("section", { className: "coverage", attrs: { "aria-labelledby": "coverage-title" } });
  root.append(el("h2", { attrs: { id: "coverage-title", tabindex: "-1" } }, "Coverage"));

  const all = data.fields.flatMap((f) => f.concepts);
  if (all.length === 0) {
    root.append(el("p", { className: "status" }, "No concepts yet."));
    return root;
  }
  const written = all.filter((c) => c.status === "written").length;
  root.append(el("p", { className: "progress", attrs: { "aria-label": `Written ${written} of ${all.length}` } }, `${written} / ${all.length}`));

  for (const f of data.fields) {
    const dl = el("dl", { className: "coverage-list", attrs: { lang: "ja" } });
    for (const c of f.concepts) {
      dl.append(el("dt", {}, c.term), el("dd", { className: `status-${c.status}`, attrs: { lang: "en" } }, STATUS_LABELS[c.status]));
    }
    root.append(el("section", { className: "coverage-field" }, el("h3", { attrs: { lang: "ja" } }, f.field), dl));
  }
  return root;
}
