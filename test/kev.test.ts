import { describe, expect, it } from "vitest";
import { KevParseError, parseKev } from "../src/worker/collect/kev";
import kev from "./fixtures/kev.json?raw";

describe("parseKev", () => {
  it("正しい項目だけを取り出し、壊れた項目の数を数える", () => {
    const result = parseKev(kev);
    expect(result.rejected).toBe(2); // CVE 番号の形が違う、日付が実在しない
    expect(result.entries).toEqual([
      {
        cveId: "CVE-2099-0001",
        vendor: "Example Corp",
        product: "Example Mail Server",
        name: "Example Mail Server Authentication Bypass Vulnerability",
        dateAdded: "2026-12-20",
        dueDate: "2027-01-10",
        ransomware: "Known",
      },
      {
        cveId: "CVE-2099-0002",
        vendor: "Example Corp",
        product: "Example Gateway",
        name: "Example Gateway Command Injection Vulnerability",
        dateAdded: "2026-12-19",
        dueDate: "2027-01-09",
        ransomware: "Unknown",
      },
    ]);
  });

  it("文字であるべき項目に、別の型が入っていたら捨てる", () => {
    const json = JSON.stringify({
      vulnerabilities: [{ cveID: "CVE-2099-0004", vendorProject: { evil: true }, product: "P", vulnerabilityName: "N", dateAdded: "2026-12-01" }],
    });
    expect(parseKev(json)).toEqual({ entries: [], rejected: 1 });
  });

  it("期限の形が違うときは、期限なしとして残す", () => {
    const json = JSON.stringify({
      vulnerabilities: [{ cveID: "CVE-2099-0005", vendorProject: "V", product: "P", vulnerabilityName: "N", dateAdded: "2026-12-01", dueDate: "soon" }],
    });
    expect(parseKev(json).entries[0]?.dueDate).toBeNull();
  });

  it.each([
    ["JSON として読めない", "{not json"],
    ["vulnerabilities がない", "{}"],
    ["vulnerabilities が配列でない", '{"vulnerabilities": "x"}'],
    ["一番外側が配列", "[]"],
  ])("%s ときは KevParseError", (_label, text) => {
    expect(() => parseKev(text)).toThrow(KevParseError);
  });
});
