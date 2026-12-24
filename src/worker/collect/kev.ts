/**
 * CISA KEV（悪用が確認された脆弱性の一覧）の JSON を読み、検査する。
 *
 * JSON は公式のものでも、取得したデータとして信用しない。
 * 項目ごとに型と形を確かめ、壊れた項目だけを捨てる。
 */

/** 1回に保存する件数の上限。2026年12月時点で約1,600件なので、十分に大きくとる */
export const MAX_KEV_ENTRIES = 10_000;

/** 文字の項目の長さの上限 */
const MAX_TEXT_LENGTH = 300;

/** 概要と、求められる対応の長さの上限。これより長いものは使わない（項目そのものは残す） */
const MAX_DESCRIPTION_LENGTH = 2000;

export type KevEntry = {
  cveId: string;
  vendor: string;
  product: string;
  name: string;
  /** KEV に載った日（YYYY-MM-DD） */
  dateAdded: string;
  /** 米国の連邦機関が対応を求められる期限（YYYY-MM-DD）。ないこともある */
  dueDate: string | null;
  /** ランサムウェアでの悪用が知られているか */
  ransomware: "Known" | "Unknown" | null;
  /** 脆弱性の概要（英語）。AI に渡す資料に使う（PR 5）。ないときは項目を付けない */
  shortDescription?: string;
  /** 求められる対応（英語）。ないときは項目を付けない */
  requiredAction?: string;
};

export type KevParseResult = { entries: KevEntry[]; rejected: number };

/** JSON として読めない、または vulnerabilities の配列がないとき */
export class KevParseError extends Error {
  readonly reason = "parse_error";
  constructor() {
    super("parse_error");
  }
}

export function parseKev(jsonText: string): KevParseResult {
  let data: unknown;
  try {
    data = JSON.parse(jsonText);
  } catch {
    throw new KevParseError();
  }
  if (!isRecord(data) || !Array.isArray(data.vulnerabilities)) {
    throw new KevParseError();
  }

  const list: unknown[] = data.vulnerabilities;
  const result: KevParseResult = { entries: [], rejected: Math.max(0, list.length - MAX_KEV_ENTRIES) };
  for (const v of list.slice(0, MAX_KEV_ENTRIES)) {
    const entry = toKevEntry(v);
    if (entry === null) result.rejected++;
    else result.entries.push(entry);
  }
  return result;
}

function toKevEntry(v: unknown): KevEntry | null {
  if (!isRecord(v)) return null;

  const cveId = v.cveID;
  // CVE 番号の形：CVE-年4桁-4桁以上
  if (typeof cveId !== "string" || !/^CVE-\d{4}-\d{4,7}$/.test(cveId)) return null;

  const dateAdded = v.dateAdded;
  if (!isDate(dateAdded)) return null;

  const vendor = shortText(v.vendorProject);
  const product = shortText(v.product);
  const name = shortText(v.vulnerabilityName);
  if (vendor === null || product === null || name === null) return null;

  // 期限は、なくても項目としては使える。形が違うときだけ null にする
  const dueDate = isDate(v.dueDate) ? v.dueDate : null;
  const ransomware = v.knownRansomwareCampaignUse === "Known" || v.knownRansomwareCampaignUse === "Unknown" ? v.knownRansomwareCampaignUse : null;

  const shortDescription = longText(v.shortDescription);
  const requiredAction = longText(v.requiredAction);

  return {
    cveId,
    vendor,
    product,
    name,
    dateAdded,
    dueDate,
    ransomware,
    ...(shortDescription === null ? {} : { shortDescription }),
    ...(requiredAction === null ? {} : { requiredAction }),
  };
}

/** 長めの文字の項目。形や長さが違えば null（項目全体は捨てない） */
function longText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (s.length === 0 || s.length > MAX_DESCRIPTION_LENGTH) return null;
  return s;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 文字列で、空でなく、長すぎないもの。前後の空白は取る */
function shortText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (s.length === 0 || s.length > MAX_TEXT_LENGTH) return null;
  return s;
}

/** YYYY-MM-DD で、実在する日付か（2026-02-30 のようなものは通さない） */
function isDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
}
