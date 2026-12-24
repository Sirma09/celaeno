import type { Source } from "../../src/shared/sources";

/**
 * テスト用の情報源。ホストは example.com の下だけを使う（CLAUDE.md「公開してはいけないもの」）。
 * 本番の SOURCES と同じ形なので、収集の処理はそのまま動く。
 */
export const TEST_SOURCES: readonly Source[] = [
  { id: "test-kev", name: "Test KEV", tier: "official", kind: "kev", url: "https://kev.example.com/kev.json", maxBytes: 1024 * 1024 },
  { id: "test-rdf", name: "Test CERT", tier: "official", kind: "feed", url: "https://rdf.example.com/rss.rdf", maxBytes: 1024 * 1024 },
  { id: "test-atom", name: "Test Labs", tier: "research", kind: "feed", url: "https://atom.example.com/feed.xml", maxBytes: 1024 * 1024 },
  { id: "test-rss", name: "Test News", tier: "news", kind: "feed", url: "https://rss.example.com/feed", maxBytes: 1024 * 1024 },
];

/** テスト用の EPSS の問い合わせ先（本番は api.first.org。src/shared/sources.ts の EPSS_SOURCE） */
export const TEST_EPSS = { id: "test-epss", url: "https://epss.example.com/data/v1/epss", maxBytes: 64 * 1024 };

/** TEST_SOURCES のホスト。example.com そのものは含まない */
export const TEST_HOSTS: ReadonlySet<string> = new Set(TEST_SOURCES.map((s) => new URL(s.url).hostname));
