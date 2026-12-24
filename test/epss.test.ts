import { describe, expect, it } from "vitest";
import { SETTINGS } from "../src/worker/config";
import { buildEpssUrls, fetchEpss, parseEpss } from "../src/worker/edition/epss";
import { fakeFetch, jsonResponse, redirectResponse } from "./helpers/fake-fetch";
import { TEST_EPSS } from "./helpers/test-sources";

/** EPSS の付加。問い合わせ先は epss.example.com（架空）で、外部には通信しない */

function epssBody(rows: unknown[]): string {
  return JSON.stringify({ status: "OK", "status-code": 200, total: rows.length, data: rows });
}

describe("buildEpssUrls", () => {
  it("形の正しい CVE 番号だけを、重複を除いて URL に入れる", () => {
    const urls = buildEpssUrls(["CVE-2099-0002", "CVE-2099-0001", "CVE-2099-0001", "not-a-cve", "CVE-2099-0003&x=1"], TEST_EPSS.url);
    expect(urls).toEqual(["https://epss.example.com/data/v1/epss?cve=CVE-2099-0001%2CCVE-2099-0002"]);
  });

  it(`1つの URL には ${SETTINGS.epssBatchSize} 件まで。全体で ${SETTINGS.epssMaxCves} 件まで`, () => {
    const cves = Array.from({ length: SETTINGS.epssMaxCves + 10 }, (_, i) => `CVE-2099-${String(10000 + i)}`);
    const urls = buildEpssUrls(cves, TEST_EPSS.url);
    const counts = urls.map((u) => new URL(u).searchParams.get("cve")?.split(",").length ?? 0);
    expect(Math.max(...counts)).toBeLessThanOrEqual(SETTINGS.epssBatchSize);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(SETTINGS.epssMaxCves);
  });
});

describe("parseEpss", () => {
  const requested = new Set(["CVE-2099-0001", "CVE-2099-0002"]);

  it("頼んだ CVE 番号で、値が 0〜1、日付が実在するものだけを使う", () => {
    const result = parseEpss(
      epssBody([
        { cve: "CVE-2099-0001", epss: "0.970000000", percentile: "0.999000000", date: "2026-12-20" },
        { cve: "CVE-2099-0009", epss: "0.5", percentile: "0.5", date: "2026-12-20" }, // 頼んでいない
        { cve: "CVE-2099-0002", epss: "1.5", percentile: "0.5", date: "2026-12-20" }, // 範囲外
        { cve: "CVE-2099-0002", epss: "0.1", percentile: "0.5", date: "2026-02-30" }, // 実在しない日
        { cve: "CVE-2099-0002", epss: "1e-3", percentile: "0.5", date: "2026-12-20" }, // 形が違う
      ]),
      requested,
    );
    expect(result).toEqual({ scores: [{ cveId: "CVE-2099-0001", epss: 0.97, percentile: 0.999, date: "2026-12-20" }], rejected: 4 });
  });

  it("JSON でない、data がないときは null", () => {
    expect(parseEpss("<html>", requested)).toBeNull();
    expect(parseEpss("{}", requested)).toBeNull();
  });
});

describe("fetchEpss", () => {
  it("偽の fetch から値を受け取る", async () => {
    const url = buildEpssUrls(["CVE-2099-0001"], TEST_EPSS.url)[0] ?? "";
    const f = fakeFetch({ [url]: () => jsonResponse(epssBody([{ cve: "CVE-2099-0001", epss: "0.2", percentile: "0.9", date: "2026-12-20" }])) });
    const result = await fetchEpss(["CVE-2099-0001"], { fetchFn: f.fn, source: TEST_EPSS });
    expect(result).toEqual({ ok: true, scores: [{ cveId: "CVE-2099-0001", epss: 0.2, percentile: 0.9, date: "2026-12-20" }], rejected: 0 });
    expect(f.calls).toHaveLength(1);
  });

  it("許可外への転送は追わない（収集と同じ safeFetch を通る）", async () => {
    const url = buildEpssUrls(["CVE-2099-0001"], TEST_EPSS.url)[0] ?? "";
    const f = fakeFetch({ [url]: () => redirectResponse("https://evil.example.net/epss") });
    expect(await fetchEpss(["CVE-2099-0001"], { fetchFn: f.fn, source: TEST_EPSS })).toEqual({ ok: false, error: "redirect_not_allowed 302" });
    expect(f.calls).toHaveLength(1);
  });

  it("JSON が壊れていれば失敗", async () => {
    const url = buildEpssUrls(["CVE-2099-0001"], TEST_EPSS.url)[0] ?? "";
    const f = fakeFetch({ [url]: () => jsonResponse("not json") });
    expect(await fetchEpss(["CVE-2099-0001"], { fetchFn: f.fn, source: TEST_EPSS })).toEqual({ ok: false, error: "parse_error" });
  });

  it("CVE 番号がなければ、問い合わせない", async () => {
    const f = fakeFetch({});
    expect(await fetchEpss([], { fetchFn: f.fn, source: TEST_EPSS })).toEqual({ ok: true, scores: [], rejected: 0 });
    expect(f.calls).toHaveLength(0);
  });
});
