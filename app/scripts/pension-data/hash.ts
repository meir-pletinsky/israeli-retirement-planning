import { createHash } from "node:crypto";
import { HASH_HORIZON_DAYS } from "./config.ts";

const STAMP_SUFFIX = "T00:00:00";
const LINE_STAMP_PATTERN = /([0-9]{4}-[0-9]{2}-[0-9]{2})T00:00:00"?$/;

export interface HashPredictionResult {
  ok: boolean;
  expectedHashes: string[];
  reason?: string;
}

export function md5Hex(data: Uint8Array): string {
  return createHash("md5").update(data).digest("hex");
}

export function addDaysUtc(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shifted.toISOString().slice(0, 10);
}

/**
 * Extracts the `YYYY-MM-DD` date stamp from the 2nd line (first data row) of the raw CSV bytes
 * without decoding Windows-1255 text.
 */
export function extractCsvStampDate(csv: Buffer): string | null {
  const firstNl = csv.indexOf(0x0a);
  if (firstNl === -1 || firstNl + 1 >= csv.length) return null;

  const secondNl = csv.indexOf(0x0a, firstNl + 1);
  let lineEnd = secondNl === -1 ? csv.length : secondNl;
  if (lineEnd > firstNl + 1 && csv[lineEnd - 1] === 0x0d) {
    lineEnd -= 1;
  }

  // latin1 maps every byte 0x00..0xFF 1:1 without UTF-8 replacement, keeping ASCII intact.
  const line = csv.subarray(firstNl + 1, lineEnd).toString("latin1");
  const match = LINE_STAMP_PATTERN.exec(line);
  return match ? match[1] : null;
}

function findAllOccurrences(haystack: Buffer, needle: Buffer): number[] {
  const offsets: number[] = [];
  if (needle.length === 0) return offsets;
  let pos = 0;
  while (pos <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, pos);
    if (found === -1) break;
    offsets.push(found);
    pos = found + needle.length;
  }
  return offsets;
}

/**
 * Replaces every ASCII occurrence of `<fromDate>T00:00:00` in the raw CSV bytes with
 * `<toDate>T00:00:00` and returns the MD5 hex digest. Does not mutate `csv`.
 */
export function hashWithReplacedStamp(csv: Buffer, fromDate: string, toDate: string): string {
  if (fromDate === toDate) return md5Hex(csv);
  const needle = Buffer.from(`${fromDate}${STAMP_SUFFIX}`, "ascii");
  const replacement = Buffer.from(`${toDate}${STAMP_SUFFIX}`, "ascii");
  if (needle.length !== replacement.length) {
    throw new Error(`Stamp dates must have the same length: "${fromDate}" vs "${toDate}"`);
  }

  const offsets = findAllOccurrences(csv, needle);
  const copy = Buffer.from(csv);
  for (const offset of offsets) {
    replacement.copy(copy, offset);
  }
  return md5Hex(copy);
}

/**
 * Step E: verifies the downloaded CSV bytes against the catalogue size, MD5, and Step C stamp
 * date, then predicts catalogue hashes for `0 .. horizonDays` days ahead.
 */
export function predictExpectedHashes(
  csv: Buffer,
  catalogueSize: number | null,
  catalogueHash: string,
  stepCStampDate: string,
  horizonDays: number = HASH_HORIZON_DAYS,
): HashPredictionResult {
  const expectedHash = catalogueHash.trim().toLowerCase();

  if (catalogueSize === null || csv.length !== catalogueSize) {
    return {
      ok: false,
      expectedHashes: [],
      reason: `CSV byte length (${csv.length}) does not match catalogue size (${String(catalogueSize)})`,
    };
  }

  const actualHash = md5Hex(csv);
  if (actualHash !== expectedHash) {
    return {
      ok: false,
      expectedHashes: [],
      reason: `CSV MD5 (${actualHash}) does not match catalogue hash (${expectedHash})`,
    };
  }

  const csvStampDate = extractCsvStampDate(csv);
  if (csvStampDate === null) {
    return {
      ok: false,
      expectedHashes: [],
      reason: "could not match CURRENT_DATE stamp on 2nd line of CSV",
    };
  }

  if (csvStampDate !== stepCStampDate) {
    return {
      ok: false,
      expectedHashes: [],
      reason: `CSV stamp date (${csvStampDate}) does not match API CURRENT_DATE (${stepCStampDate})`,
    };
  }

  const needle = Buffer.from(`${csvStampDate}${STAMP_SUFFIX}`, "ascii");
  const offsets = findAllOccurrences(csv, needle);

  const expectedHashes: string[] = [actualHash];
  if (horizonDays >= 1) {
    // Reuse one mutable copy of the raw bytes across all day shifts (all stamps are 19 ASCII bytes).
    const work = Buffer.from(csv);
    for (let dayOffset = 1; dayOffset <= horizonDays; dayOffset++) {
      const targetStamp = Buffer.from(`${addDaysUtc(csvStampDate, dayOffset)}${STAMP_SUFFIX}`, "ascii");
      for (const offset of offsets) {
        targetStamp.copy(work, offset);
      }
      expectedHashes.push(md5Hex(work));
    }
  }

  return { ok: true, expectedHashes };
}
