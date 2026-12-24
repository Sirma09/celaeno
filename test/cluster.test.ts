import { describe, expect, it } from "vitest";
import { clusterIncidents, type EditionArticle, type KevFact } from "../src/worker/edition/cluster";
import { compareCves, extractCves } from "../src/worker/edition/cve";

/** 束ね（docs/design.md「データの流れ」の 2）。記事と CVE 番号はすべて架空 */

function article(itemId: number, title: string, over: Partial<EditionArticle> = {}): EditionArticle {
  return {
    itemId,
    sourceId: "test-rss",
    title,
    url: `https://rss.example.com/posts/${itemId}`,
    publishedAt: `2026-12-2${itemId % 10}T00:00:00.000Z`,
    tier: "news",
    domestic: false,
    ...over,
  };
}

function kev(cveId: string, isNew: boolean): KevFact {
  return { cveId, vendor: "Example Corp", product: "Example Product", name: `${cveId} の架空の脆弱性`, dateAdded: "2026-12-20", dueDate: null, ransomware: null, isNew };
}

describe("extractCves", () => {
  it("大文字小文字と全角を区別せずに取り出し、重複を除いて並べる", () => {
    expect(extractCves("cve-2099-0002 と CVE-2099-0001、ＣＶＥ－２０９９－０００１")).toEqual(["CVE-2099-0001", "CVE-2099-0002"]);
  });

  it("前後に英数字が続くものは CVE 番号とみなさない", () => {
    expect(extractCves("XCVE-2099-0001 / CVE-2099-12345678 / CVE-99-0001")).toEqual([]);
  });

  it("番号は数として並べる（CVE-2099-9999 が CVE-2099-10000 より前）", () => {
    expect(["CVE-2099-10000", "CVE-2099-9999", "CVE-2098-50000"].sort(compareCves)).toEqual(["CVE-2098-50000", "CVE-2099-9999", "CVE-2099-10000"]);
  });
});

describe("clusterIncidents", () => {
  it("同じ CVE 番号の記事は1つの事件にまとまる", () => {
    const incidents = clusterIncidents(
      [article(1, "架空の注意喚起 CVE-2099-0001"), article(2, "Fictional analysis of cve-2099-0001", { tier: "research" })],
      new Map(),
    );
    expect(incidents).toHaveLength(1);
    expect(incidents[0]?.key).toBe("cve:CVE-2099-0001");
    expect(incidents[0]?.articles.map((a) => a.itemId)).toEqual([1, 2]);
  });

  it("CVE 番号のつながりをたどる（A と B、B と C が同じなら、A と C も同じ事件）", () => {
    const incidents = clusterIncidents(
      [article(1, "CVE-2099-0001 と CVE-2099-0002"), article(2, "CVE-2099-0002 と CVE-2099-0003"), article(3, "CVE-2099-0003 の続報")],
      new Map(),
    );
    expect(incidents).toHaveLength(1);
    expect(incidents[0]?.cveIds).toEqual(["CVE-2099-0001", "CVE-2099-0002", "CVE-2099-0003"]);
  });

  it("CVE 番号のない記事は、1件で1つの事件", () => {
    const incidents = clusterIncidents([article(5, "架空の研究記事"), article(3, "別の架空の記事")], new Map());
    expect(incidents.map((i) => i.key)).toEqual(["item:3", "item:5"]);
  });

  it("新しく KEV に載った CVE 番号は、記事がなくても事件になる。古い KEV の項目は記事に付くだけ", () => {
    const facts = new Map([
      ["CVE-2099-0009", kev("CVE-2099-0009", true)],
      ["CVE-2099-0001", kev("CVE-2099-0001", false)],
    ]);
    const incidents = clusterIncidents([article(1, "CVE-2099-0001 の記事")], facts);
    expect(incidents.map((i) => i.key)).toEqual(["cve:CVE-2099-0001", "cve:CVE-2099-0009"]);
    expect(incidents[0]?.kev.map((k) => k.cveId)).toEqual(["CVE-2099-0001"]);
    expect(incidents[1]?.articles).toEqual([]);
  });

  it("入力の順が違っても、同じ結果になる（冪等）", () => {
    const list = [article(1, "CVE-2099-0002"), article(2, "CVE-2099-0001 CVE-2099-0002"), article(3, "記事")];
    const a = clusterIncidents(list, new Map());
    const b = clusterIncidents([...list].reverse(), new Map());
    expect(b).toEqual(a);
  });
});
