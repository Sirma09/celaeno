/**
 * 情報源の許可リスト（docs/security.md「1. 収集」、docs/design.md「情報源」）。
 *
 * - 取得してよい URL は、ここに書いたものだけ。利用者や記事から受け取った URL は取得しない
 * - 許可するホストは、ここに書いた URL のホスト名から作る（ALLOWED_HOSTS）。
 *   リダイレクトの転送先と、記事へのリンクも、このホストと完全一致で比べる
 *
 * Worker（収集）と画面（リンクの検査）の両方が読む。秘密の情報は書かない。
 */

/** 情報源の段（docs/design.md「情報源」） */
export type Tier = "official" | "research" | "news";

export type Source = {
  /** D1 に保存するときの ID。変えると、過去の記事と状態がつながらなくなる */
  id: string;
  /** 画面に出す名前 */
  name: string;
  tier: Tier;
  /** kev: CISA KEV の JSON。feed: RSS 1.0、RSS 2.0、Atom のどれか */
  kind: "kev" | "feed";
  /** 取得先。https: だけ */
  url: string;
  /** 応答の大きさの上限（バイト）。これを超えたら読むのをやめて失敗にする */
  maxBytes: number;
  /**
   * 国内の情報源か。選び方の「4. 国内で影響が出ている」の目安に使う（docs/adr/0009）。
   * 国内の情報源が取り上げたことを、国内に影響があることの代わりとみなす
   */
  domestic?: true;
};

const MiB = 1024 * 1024;

export const SOURCES: readonly Source[] = [
  {
    id: "cisa-kev",
    name: "CISA KEV",
    tier: "official",
    kind: "kev",
    url: "https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json",
    // 2026年12月時点で約2MB。増えても余裕があるように3倍にしている
    maxBytes: 6 * MiB,
  },
  { id: "jpcert", name: "JPCERT/CC", tier: "official", kind: "feed", url: "https://www.jpcert.or.jp/rss/jpcert.rdf", maxBytes: 3 * MiB, domestic: true },
  { id: "project-zero", name: "Project Zero", tier: "research", kind: "feed", url: "https://projectzero.google/feed.xml", maxBytes: 3 * MiB },
  { id: "watchtowr", name: "watchTowr Labs", tier: "research", kind: "feed", url: "https://labs.watchtowr.com/rss/", maxBytes: 3 * MiB },
  { id: "talos", name: "Cisco Talos", tier: "research", kind: "feed", url: "https://blog.talosintelligence.com/rss/", maxBytes: 3 * MiB },
  // Unit 42 と BleepingComputer は、利用規約と robots.txt の確認の結果、外した（docs/adr/0006）
  { id: "the-record", name: "The Record", tier: "news", kind: "feed", url: "https://therecord.media/feed", maxBytes: 3 * MiB },
  { id: "security-next", name: "Security NEXT", tier: "news", kind: "feed", url: "https://www.security-next.com/feed", maxBytes: 3 * MiB, domestic: true },
  { id: "piyolog", name: "piyolog", tier: "news", kind: "feed", url: "https://piyolog.hatenadiary.jp/rss", maxBytes: 3 * MiB, domestic: true },
];

/**
 * 付加の情報源 FIRST EPSS（docs/design.md「情報源」の「付加」）。
 *
 * 記事のフィードではないので SOURCES には入れない（収集の対象にも、記事へのリンクの許可ホストにも入らない）。
 * 問い合わせの URL は、この url に、検査した CVE 番号だけを付けて作る（src/worker/edition/epss.ts）。
 */
export const EPSS_SOURCE = {
  id: "epss",
  name: "FIRST EPSS",
  url: "https://api.first.org/data/v1/epss",
  /** CVE 番号 50 件分の応答は数 KB。余裕をみて 1MiB */
  maxBytes: 1 * MiB,
} as const;

/** 情報源の一覧から、許可するホスト名の集合を作る */
export function hostsOf(sources: readonly { url: string }[]): ReadonlySet<string> {
  return new Set(sources.map((s) => new URL(s.url).hostname));
}

/**
 * 許可するホスト名の一覧。SOURCES の URL から作るので、手で二重に書かない。
 * 比べるときは Set.has（完全一致）を使う。endsWith や includes は使わない。
 */
export const ALLOWED_HOSTS: ReadonlySet<string> = hostsOf(SOURCES);

/**
 * URL が「取得してよい」「リンクにしてよい」形かを調べる。
 *
 * 通すのは、次のすべてを満たすものだけ。
 * - URL として読める
 * - https: である（http:、javascript:、data: などは通さない）
 * - ユーザー名やパスワードを含まない（`https://allowed.example@evil.example/` のようなごまかしを防ぐ）
 * - ポート番号を書いていない（443 以外への接続を防ぐ）
 * - ホスト名が ALLOWED_HOSTS のどれかと完全に一致する
 *
 * 通るときは正規化した URL 文字列を、通らないときは null を返す。
 *
 * @param allowedHosts 本番では常に ALLOWED_HOSTS。テストでは example.com などの予約済みのホストを渡す
 * @param base input が相対 URL（リダイレクトの Location など）のときの基準
 */
export function toAllowedUrl(input: string, allowedHosts: ReadonlySet<string> = ALLOWED_HOSTS, base?: string): string | null {
  let url: URL;
  try {
    url = new URL(input, base);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.port !== "") return null;
  // URL はホスト名を小文字にそろえる。末尾の "." 付き（example.com.）は別の文字列なので一致しない
  if (!allowedHosts.has(url.hostname)) return null;
  return url.href;
}
