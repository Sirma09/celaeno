import type { Source } from "../../shared/sources";
import { SETTINGS } from "../config";
import { normalizeText, truncate } from "./sanitize";
import type { IncidentText, KevDetail } from "./store";
import type { EpssScore } from "../edition/epss";

/**
 * AI に渡す資料（docs/security.md「2. AIによる解説」）。
 *
 * - 1回の呼び出しには、1つの事件の資料だけを渡す
 * - 資料は、公式と研究の記事の原文（フィードの要約）、KEV の項目、EPSS の値。報道は渡さない（解説の根拠にしないため）
 * - どの文字も normalizeText を通す（見えない文字と双方向制御文字を消す）
 * - 資料には ID（S1、S2…、KEV、EPSS）を付ける。AI には出典をこの ID で返させ、URL は書かせない
 *
 * 資料の文字は、根拠の引用と数値の照合（checks.ts）にも、そのまま使う。
 */

export type DocumentRef = { kind: "item"; itemId: number } | { kind: "kev" } | { kind: "epss" };

export type SourceDocument = {
  id: string;
  /** 情報源の名前（JPCERT/CC など） */
  source: string;
  tier: "official" | "research";
  /** AI に渡し、照合にも使う文字。normalizeText 済み */
  text: string;
  /** 出典の URL をデータベースから引くための手がかり */
  ref: DocumentRef;
};

const TIER_JA = { official: "公式", research: "研究" } as const;

export function buildDocuments(
  input: { texts: readonly IncidentText[]; kev: readonly KevDetail[]; epss: readonly EpssScore[] },
  sources: readonly Source[],
): SourceDocument[] {
  const sourceById = new Map(sources.map((s) => [s.id, s]));
  const docs: SourceDocument[] = [];

  // 記事：公式を先に、同じ段なら新しい順。KEV と EPSS の分を残して、上限まで
  const articles = input.texts
    .flatMap((t) => {
      const s = sourceById.get(t.sourceId);
      return s === undefined || s.tier === "news" ? [] : [{ ...t, source: s, tier: s.tier }];
    })
    .sort((a, b) => (a.tier === b.tier ? b.publishedAt.localeCompare(a.publishedAt) : a.tier === "official" ? -1 : 1))
    .slice(0, Math.max(0, SETTINGS.maxDocumentsPerIncident - 2));

  articles.forEach((a, i) => {
    const text = [`情報源: ${a.source.name}（${TIER_JA[a.tier]}）`, `見出し: ${a.title}`, `公開日: ${a.publishedAt.slice(0, 10)}`, `要約: ${a.text}`].join(" ");
    docs.push({ id: `S${i + 1}`, source: a.source.name, tier: a.tier, text: clean(text), ref: { kind: "item", itemId: a.itemId } });
  });

  if (input.kev.length > 0) {
    const text = input.kev
      .map((k) =>
        [
          `CISA KEV（悪用が確認された脆弱性の一覧）の項目`,
          `CVE: ${k.cveId}`,
          `ベンダー: ${k.vendor}`,
          `製品: ${k.product}`,
          `名前: ${k.name}`,
          `KEV に載った日: ${k.dateAdded}`,
          k.dueDate === null ? "" : `対応期限: ${k.dueDate}`,
          k.ransomware === null ? "" : `ランサムウェアでの悪用: ${k.ransomware}`,
          k.shortDescription === null ? "" : `概要: ${k.shortDescription}`,
          k.requiredAction === null ? "" : `求められる対応: ${k.requiredAction}`,
        ]
          .filter((line) => line !== "")
          .join(" "),
      )
      .join(" ");
    docs.push({ id: "KEV", source: "CISA KEV", tier: "official", text: clean(text), ref: { kind: "kev" } });
  }

  if (input.epss.length > 0) {
    const text = input.epss
      .map(
        (e) =>
          `${e.cveId} の EPSS（30日以内に悪用される確率の見込み）: ${e.epss}（${percent(e.epss)}%） パーセンタイル: ${e.percentile}（上位 ${percent(1 - e.percentile)}%） 計算日: ${e.date}`,
      )
      .join(" ");
    docs.push({ id: "EPSS", source: "FIRST EPSS", tier: "official", text: clean(text), ref: { kind: "epss" } });
  }
  return docs;
}

function clean(s: string): string {
  return truncate(normalizeText(s), SETTINGS.maxDocumentChars);
}

/** 0.1234 → "12.3"。小数点以下が 0 なら "12" */
function percent(p: number): string {
  return String(Math.round(p * 1000) / 10);
}

/** AI へのメッセージ。資料は JSON にして、<documents> の中に入れる。指示はここに書かない（system に書く） */
export function documentsMessage(cveIds: readonly string[], docs: readonly SourceDocument[]): string {
  const payload = { cveIds, documents: docs.map((d) => ({ id: d.id, source: d.source, tier: d.tier, text: d.text })) };
  return `<documents>\n${JSON.stringify(payload)}\n</documents>`;
}
