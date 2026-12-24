/**
 * 日付の表示。すべて日本時間で数え、英語の短い形にする（docs/ui.md「言葉」）。
 */

const TZ = "Asia/Tokyo";

/** "Dec 16"。日付だけ（YYYY-MM-DD）なら、その日付のまま */
export function formatDay(value: string): string {
  const d = toDate(value);
  if (d === null) return "";
  const timeZone = /^\d{4}-\d{2}-\d{2}$/.test(value) ? "UTC" : TZ;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).format(d);
}

/** "Dec 16, 6:00" */
export function formatDayTime(value: string): string {
  const d = toDate(value);
  if (d === null) return "";
  const parts = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: TZ,
  }).formatToParts(d);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("month")} ${get("day")}, ${Number(get("hour"))}:${get("minute")}`;
}

/** 朝刊の日付（YYYY-MM-DD）を "Thursday, December 24" にする */
export function formatEditionDate(date: string): string {
  const d = toDate(date);
  if (d === null) return "";
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(d);
}

function toDate(value: string): Date | null {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** EPSS（0〜1）を "12.3%" にする */
export function formatPercent(p: number): string {
  return `${(p * 100).toFixed(1)}%`;
}
