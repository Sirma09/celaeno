import type { Tier } from "../../shared/sources";
import { compareCves, extractCves } from "./cve";

/**
 * 束ね（docs/design.md「データの流れ」の 2）。CVE 番号が一致する記事を、1つの事件にまとめる。
 *
 * - 見出しに同じ CVE 番号がある記事は、同じ事件になる
 * - 記事 A が CVE-1 と CVE-2、記事 B が CVE-2 と CVE-3 を含むときは、A と B は1つの事件になる（つながりをたどる）
 * - CVE 番号のない記事は、1件で1つの事件になる
 * - 新しく KEV に載った CVE 番号は、記事がなくても1つの事件になる
 *
 * 記事の本文は使わない（保存していない）。見出しだけから CVE 番号を探す。
 */

/** 束ねる対象の記事。D1 の items 表と、情報源の段から作る */
export type EditionArticle = {
  itemId: number;
  sourceId: string;
  title: string;
  url: string;
  publishedAt: string;
  tier: Tier;
  domestic: boolean;
};

/** KEV の1項目と、それが今回「新しく載った」ものか */
export type KevFact = {
  cveId: string;
  vendor: string;
  product: string;
  name: string;
  dateAdded: string;
  dueDate: string | null;
  ransomware: string | null;
  isNew: boolean;
};

export type Incident = {
  /** 事件の ID。CVE 番号があれば "cve:" + いちばん小さい CVE 番号、なければ "item:" + いちばん小さい記事の ID */
  key: string;
  /** 並べた CVE 番号 */
  cveIds: string[];
  /** 公開日の古い順 */
  articles: EditionArticle[];
  /** この事件の CVE 番号に当たる KEV の項目 */
  kev: KevFact[];
};

/**
 * @param articles その日の記事
 * @param kev 新しく KEV に載った項目と、記事の CVE 番号に当たる KEV の項目（CVE 番号ごとに1つ）
 */
export function clusterIncidents(articles: readonly EditionArticle[], kev: ReadonlyMap<string, KevFact>): Incident[] {
  const groups = new UnionFind();

  for (const a of articles) {
    const articleNode = `a:${a.itemId}`;
    groups.add(articleNode);
    for (const cve of extractCves(a.title)) groups.union(articleNode, `c:${cve}`);
  }
  // 新しく載った KEV の CVE 番号は、記事がなくても事件になる
  for (const k of kev.values()) {
    if (k.isNew) groups.add(`c:${k.cveId}`);
  }

  // 同じ根を持つものを集める
  const byRoot = new Map<string, { cves: string[]; articles: EditionArticle[] }>();
  const articleById = new Map(articles.map((a) => [`a:${a.itemId}`, a]));
  for (const node of groups.nodes()) {
    const root = groups.find(node);
    let g = byRoot.get(root);
    if (g === undefined) {
      g = { cves: [], articles: [] };
      byRoot.set(root, g);
    }
    if (node.startsWith("c:")) g.cves.push(node.slice(2));
    else {
      const a = articleById.get(node);
      if (a !== undefined) g.articles.push(a);
    }
  }

  const incidents: Incident[] = [];
  for (const g of byRoot.values()) {
    const cveIds = g.cves.sort(compareCves);
    const sortedArticles = g.articles.sort((x, y) => x.publishedAt.localeCompare(y.publishedAt) || x.itemId - y.itemId);
    const firstCve = cveIds[0];
    const key = firstCve !== undefined ? `cve:${firstCve}` : `item:${Math.min(...sortedArticles.map((a) => a.itemId))}`;
    const kevFacts = cveIds.map((c) => kev.get(c)).filter((k): k is KevFact => k !== undefined);
    incidents.push({ key, cveIds, articles: sortedArticles, kev: kevFacts });
  }
  // 実行のたびに同じ順になるように、ID の順に並べる
  return incidents.sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * つながりをたどってグループに分ける仕組み（Union-Find）。
 * union(x, y) で x と y を同じグループにし、find(x) でグループの代表（根）を返す。
 */
class UnionFind {
  private readonly parent = new Map<string, string>();

  add(x: string): void {
    if (!this.parent.has(x)) this.parent.set(x, x);
  }

  find(x: string): string {
    this.add(x);
    let root = x;
    while (this.parent.get(root) !== root) root = this.parent.get(root) ?? root;
    // 次から速くたどれるように、途中のものを根に直接つなぐ
    let cur = x;
    while (cur !== root) {
      const next = this.parent.get(cur) ?? root;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }

  union(x: string, y: string): void {
    const rx = this.find(x);
    const ry = this.find(y);
    // 根の選び方を決めておくと、結果が実行のたびに変わらない
    if (rx !== ry) {
      if (rx < ry) this.parent.set(ry, rx);
      else this.parent.set(rx, ry);
    }
  }

  nodes(): string[] {
    return [...this.parent.keys()];
  }
}
