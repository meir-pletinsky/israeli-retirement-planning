// @vitest-environment node
import { describe, expect, it } from "vitest";
import { addDaysUtc, extractCsvStampDate, hashWithReplacedStamp, md5Hex, predictExpectedHashes } from "./hash.ts";
import { normalizeDataGovCsvUrl } from "./http.ts";

/** Builds a synthetic Windows-1255 CSV containing high bytes (0xE0..0xFA for Hebrew) and a date stamp. */
function makeWin1255Csv(stampDate: string, options: { quoted?: boolean; crlf?: boolean } = {}): Buffer {
  const nl = options.crlf ? "\r\n" : "\n";
  const quote = options.quoted ? '"' : "";
  const header = Buffer.from(`FUND_ID,FUND_NAME,CURRENT_DATE${nl}`, "ascii");
  // Windows-1255 bytes for Hebrew "אבג" = 0xE0, 0xE1, 0xE2 (invalid UTF-8 sequences if decoded as UTF-8!).
  const hebrewBytes = Buffer.from([0xe0, 0xe1, 0xe2]);
  const row1 = Buffer.concat([
    Buffer.from("103,", "ascii"),
    hebrewBytes,
    Buffer.from(`,${quote}${stampDate}T00:00:00${quote}${nl}`, "ascii"),
  ]);
  const row2 = Buffer.concat([
    Buffer.from("104,", "ascii"),
    Buffer.from([0xf9, 0xec, 0xe5, 0xed]),
    Buffer.from(`,${quote}${stampDate}T00:00:00${quote}${nl}`, "ascii"),
  ]);
  return Buffer.concat([header, row1, row2]);
}

describe("hash prediction (AC #6)", () => {
  it("shifts UTC dates cleanly across month and leap-year boundaries", () => {
    expect(addDaysUtc("2026-12-04", -1)).toBe("2026-12-03");
    expect(addDaysUtc("2026-12-04", 1)).toBe("2026-12-05");
    expect(addDaysUtc("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDaysUtc("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("extracts CURRENT_DATE from the 2nd line of raw Windows-1255 CSV (quoted or unquoted, CRLF or LF)", () => {
    expect(extractCsvStampDate(makeWin1255Csv("2026-12-04", { quoted: false, crlf: true }))).toBe("2026-12-04");
    expect(extractCsvStampDate(makeWin1255Csv("2026-12-04", { quoted: true, crlf: false }))).toBe("2026-12-04");
  });

  it("predicts exact MD5s for days 0..7 without corrupting raw Windows-1255 bytes", () => {
    const csvDec04 = makeWin1255Csv("2026-12-04", { quoted: true, crlf: true });
    const csvDec03 = makeWin1255Csv("2026-12-03", { quoted: true, crlf: true });
    const csvDec05 = makeWin1255Csv("2026-12-05", { quoted: true, crlf: true });
    const csvDec11 = makeWin1255Csv("2026-12-11", { quoted: true, crlf: true });

    const hashDec04 = md5Hex(csvDec04);
    const result = predictExpectedHashes(csvDec04, csvDec04.length, hashDec04, "2026-12-04", 7);

    expect(result.ok).toBe(true);
    expect(result.expectedHashes).toHaveLength(8);
    expect(result.expectedHashes[0]).toBe(hashDec04);
    expect(result.expectedHashes[1]).toBe(md5Hex(csvDec05));
    expect(result.expectedHashes[7]).toBe(md5Hex(csvDec11));

    // Shifting backward by 1 day reproduces the previous day's exact hash.
    expect(hashWithReplacedStamp(csvDec04, "2026-12-04", "2026-12-03")).toBe(md5Hex(csvDec03));
  });

  it("returns empty expectedHashes on size mismatch, MD5 mismatch, missing stamp, or API date mismatch", () => {
    const csv = makeWin1255Csv("2026-12-04");
    const hash = md5Hex(csv);

    expect(predictExpectedHashes(csv, csv.length + 1, hash, "2026-12-04").ok).toBe(false);
    expect(predictExpectedHashes(csv, null, hash, "2026-12-04").ok).toBe(false);
    expect(predictExpectedHashes(csv, csv.length, "00000000000000000000000000000000", "2026-12-04").ok).toBe(false);
    expect(predictExpectedHashes(csv, csv.length, hash, "2026-12-03").ok).toBe(false);

    const noStamp = Buffer.from("A,B\n1,2\n", "ascii");
    expect(predictExpectedHashes(noStamp, noStamp.length, md5Hex(noStamp), "2026-12-04").ok).toBe(false);
  });

  it("rewrites data.gov.il internal e.data.gov.il CSV URLs to the public data.gov.il host", () => {
    expect(
      normalizeDataGovCsvUrl(
        "https://e.data.gov.il/dataset/b5dd1f5e-0566-42fd-8db9-ae12e10c445b/resource/c6c62cc7-fe02-4b18-8f3e-813abfbb4647/download/file.csv",
      ),
    ).toBe(
      "https://data.gov.il/dataset/b5dd1f5e-0566-42fd-8db9-ae12e10c445b/resource/c6c62cc7-fe02-4b18-8f3e-813abfbb4647/download/file.csv",
    );
    expect(normalizeDataGovCsvUrl("https://data.gov.il/dataset/x/download/file.csv")).toBe(
      "https://data.gov.il/dataset/x/download/file.csv",
    );
  });
});
