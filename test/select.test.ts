import { describe, expect, it } from "vitest";
import { SETTINGS } from "../src/worker/config";
import type { EditionArticle, Incident, KevFact } from "../src/worker/edition/cluster";
import type { EpssScore } from "../src/worker/edition/epss";
import { rank, selectIncidents } from "../src/worker/edition/select";

/** 選び方（docs/design.md「選び方」）。件数は SETTINGS から読み、テストにも 5 を直接書かない */

let nextId = 1;
function art(tier: EditionArticle["tier"], over: Partial<EditionArticle> = {}): EditionArticle {
  const itemId = nextId++;
  return {
    itemId,
    sourceId: `test-${tier}`,
    title: `架空の記事 ${itemId}`,
    url: `https://${tier}.example.com/${itemId}`,
    publishedAt: "2026-12-20T00:00:00.000Z",
    tier,
    domestic: false,
    ...over,
  };
}

function incident(key: string, articles: EditionArticle[], kev: KevFact[] = [], cveIds: string[] = []): Incident {
  return { key, cveIds, articles, kev };
}

function kevFact(cveId: string, isNew: boolean): KevFact {
  return { cveId, vendor: "Example Corp", product: "Example", name: "架空の脆弱性", dateAdded: "2026-12-20", dueDate: null, ransomware: null, isNew };
}

const NO_EPSS = new Map<string, EpssScore>();

describe("rank（理由を付ける）", () => {
  it("理由は強い順に並ぶ", () => {
    const epss = new Map([["CVE-2099-0001", { cveId: "CVE-2099-0001", epss: SETTINGS.epssHighThreshold, percentile: 0.9, date: "2026-12-20" }]]);
    const r = rank(
      incident("cve:CVE-2099-0001", [art("official", { domestic: true }), art("research")], [kevFact("CVE-2099-0001", true)], ["CVE-2099-0001"]),
      epss,
    );
    expect(r.reasons).toEqual(["kev_new", "official_and_research", "epss_high", "domestic"]);
  });

  it("EPSS がしきい値より低ければ、理由にならない", () => {
    const epss = new Map([["CVE-2099-0001", { cveId: "CVE-2099-0001", epss: SETTINGS.epssHighThreshold / 2, percentile: 0.5, date: "2026-12-20" }]]);
    expect(rank(incident("cve:CVE-2099-0001", [art("news")], [], ["CVE-2099-0001"]), epss).reasons).toEqual([]);
  });

  it("ほかの理由がない研究記事は learning", () => {
    expect(rank(incident("item:1", [art("research")]), NO_EPSS).reasons).toEqual(["learning"]);
  });

  it("見出しは公式、研究、報道の順に選び、その記事にリンクする。KEV だけの事件は KEV の名前でリンクなし", () => {
    const news = art("news", { title: "報道の見出し" });
    const official = art("official", { title: "公式の見出し" });
    expect(rank(incident("item:x", [news, official]), NO_EPSS)).toMatchObject({ title: "公式の見出し", primaryItemId: official.itemId });
    expect(rank(incident("cve:CVE-2099-0005", [], [kevFact("CVE-2099-0005", true)], ["CVE-2099-0005"]), NO_EPSS)).toMatchObject({
      title: "架空の脆弱性",
      primaryItemId: null,
    });
  });
});

describe("selectIncidents", () => {
  it(`Today は最大 ${SETTINGS.todayLimit} 件。残りは Also today`, () => {
    const many = Array.from({ length: SETTINGS.todayLimit + 2 }, (_, i) =>
      incident(`cve:CVE-2099-${String(1000 + i)}`, [art("official")], [kevFact(`CVE-2099-${String(1000 + i)}`, true)], [`CVE-2099-${String(1000 + i)}`]),
    );
    const s = selectIncidents(many, NO_EPSS);
    expect(s.today).toHaveLength(SETTINGS.todayLimit);
    expect(s.also).toHaveLength(2);
  });

  it("理由の強い事件から Today に入る", () => {
    const domesticOnly = incident("item:a", [art("official", { domestic: true })]);
    const kevNew = incident("cve:CVE-2099-0001", [art("news")], [kevFact("CVE-2099-0001", true)], ["CVE-2099-0001"]);
    const both = incident("item:b", [art("official"), art("research")]);
    const s = selectIncidents([domesticOnly, both, kevNew], NO_EPSS);
    expect(s.today.map((t) => t.key)).toEqual(["cve:CVE-2099-0001", "item:b", "item:a"]);
  });

  it("報道だけの事件は、理由があっても Today に入らない（解説の根拠がないため）", () => {
    const newsOnly = incident("item:n", [art("news", { domestic: true })]);
    const s = selectIncidents([newsOnly], NO_EPSS);
    expect(s.today).toEqual([]);
    expect(s.also.map((a) => a.key)).toEqual(["item:n"]);
    expect(s.also[0]).toMatchObject({ official: false, research: false });
  });

  it(`学ぶ価値の研究（learning だけの事件）は 1日 ${SETTINGS.learningPerDay} 件まで`, () => {
    const research = Array.from({ length: SETTINGS.learningPerDay + 2 }, (_, i) => incident(`item:r${i}`, [art("research")]));
    const s = selectIncidents(research, NO_EPSS);
    expect(s.today).toHaveLength(SETTINGS.learningPerDay);
    expect(s.also).toHaveLength(2);
  });

  it("Also today は新しい順", () => {
    const old = incident("item:old", [art("news", { publishedAt: "2026-12-18T00:00:00.000Z" })]);
    const recent = incident("item:new", [art("news", { publishedAt: "2026-12-21T00:00:00.000Z" })]);
    expect(selectIncidents([old, recent], NO_EPSS).also.map((a) => a.key)).toEqual(["item:new", "item:old"]);
  });

  it(`Also today は最大 ${SETTINGS.alsoTodayLimit} 件`, () => {
    const many = Array.from({ length: SETTINGS.alsoTodayLimit + 1 }, (_, i) => incident(`item:${i}`, [art("news")]));
    expect(selectIncidents(many, NO_EPSS).also).toHaveLength(SETTINGS.alsoTodayLimit);
  });

  it("入力の順が違っても、同じ結果になる（冪等）", () => {
    const list = [
      incident("item:a", [art("official", { domestic: true })]),
      incident("item:b", [art("official", { domestic: true })]),
      incident("item:c", [art("research")]),
    ];
    const a = selectIncidents(list, NO_EPSS);
    const b = selectIncidents([...list].reverse(), NO_EPSS);
    expect(b.today.map((t) => t.key)).toEqual(a.today.map((t) => t.key));
    expect(b.also.map((t) => t.key)).toEqual(a.also.map((t) => t.key));
  });
});
