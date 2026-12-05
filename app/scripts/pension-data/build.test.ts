// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  assemblePensionProductsFile,
  buildDatasetSection,
  cleanText,
  consecutiveMonthsEndingAt,
  DataValidationError,
  monthsBetween,
  sectionsEqualIgnoringUpdatedAt,
  serializePensionProducts,
  shiftMonth,
  validateOutputInvariants,
} from "./build.ts";
import { DATASETS, type DatasetConfig } from "./config.ts";
import { validateAgainstPensionSchema } from "./schemaValidator.ts";

function getConfig<K extends "gemelNet" | "pensiaNet" | "bituachNet">(key: K): DatasetConfig & { key: K } {
  const found = DATASETS.find((d) => d.key === key);
  if (!found) throw new Error(`Missing dataset config ${key}`);
  return found as DatasetConfig & { key: K };
}

const GEMEL_CONFIG = getConfig("gemelNet");
const PENSIA_CONFIG = getConfig("pensiaNet");
const BITUACH_CONFIG = getConfig("bituachNet");

const MONTHS_13 = consecutiveMonthsEndingAt(202610, 13); // 202510 .. 202610
const FIXED_UPDATED_AT = "2026-12-04T06:21:07Z";

function makeGemelRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    _id: 1,
    FUND_ID: 103,
    FUND_NAME: "מיטב גמל לבני 50 עד 60",
    FUND_CLASSIFICATION: "תגמולים ואישית לפיצויים",
    CONTROLLING_CORPORATION: 'מיטב דש השקעות בע"מ',
    MANAGING_CORPORATION: 'מיטב גמל ופנסיה בע"מ',
    MANAGING_CORPORATION_LEGAL_ID: 512065202,
    REPORT_PERIOD: 202610,
    INCEPTION_DATE: "1970-01-01T00:00:00",
    TARGET_POPULATION: "כלל האוכלוסיה",
    SPECIALIZATION: "מדרגות",
    SUB_SPECIALIZATION: "50-60",
    TOTAL_ASSETS: 25969.87,
    AVG_ANNUAL_MANAGEMENT_FEE: 0.53,
    AVG_DEPOSIT_FEE: 0.05,
    YEAR_TO_DATE_YIELD: 6.68,
    YIELD_TRAILING_3_YRS: 47.99,
    YIELD_TRAILING_5_YRS: 44.22,
    STANDARD_DEVIATION: 5.85,
    SHARPE_RATIO: 1,
    STOCK_MARKET_EXPOSURE: 12545.65,
    FOREIGN_EXPOSURE: 12862.27,
    FOREIGN_CURRENCY_EXPOSURE: 5236.31,
    MONTHLY_YIELD: -0.23,
    CURRENT_DATE: "2026-12-04T00:00:00",
    ...overrides,
  };
}

function makePensiaRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    _id: 1,
    FUND_ID: 1589,
    FUND_NAME: "מיטב פנסיה מקיפה עוקב מדדי מניות",
    PARENT_COMPANY_ID: 163,
    PARENT_COMPANY_NAME: "מיטב פנסיה מקיפה",
    FUND_CLASSIFICATION: "קרנות חדשות",
    CONTROLLING_CORPORATION: 'מיטב דש השקעות בע"מ',
    MANAGING_CORPORATION: 'מיטב גמל ופנסיה בע"מ',
    MANAGING_CORPORATION_LEGAL_ID: 512065202,
    REPORT_PERIOD: 202610,
    INCEPTION_DATE: "2015-12-31T00:00:00",
    ACTUARIAL_ADJUSTMENT: null,
    TOTAL_ASSETS: 6070.76,
    AVG_ANNUAL_MANAGEMENT_FEE: 0.11,
    AVG_DEPOSIT_FEE: 1.25,
    YEAR_TO_DATE_YIELD: 11.43,
    YIELD_TRAILING_3_YRS: 72.96,
    YIELD_TRAILING_5_YRS: 90.41,
    STANDARD_DEVIATION: 11.92,
    SHARPE_RATIO: 0.97,
    STOCK_MARKET_EXPOSURE: 4229.56,
    FOREIGN_EXPOSURE: 4229.56,
    FOREIGN_CURRENCY_EXPOSURE: 101.38,
    MONTHLY_YIELD: -2.18,
    CURRENT_DATE: "2026-12-04T00:00:00",
    ...overrides,
  };
}

function makeBituachRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    _id: 1,
    FUND_ID: 103,
    FUND_NAME: 'הפניקס-אקסלנס אינווסט תיק מנוהל אג"ח 2',
    PARENT_COMPANY_NAME: 'הפניקס חברה לביטוח בע"מ',
    PARENT_COMPANY_LEGAL_ID: 520023185,
    FUND_CLASSIFICATION: "פוליסות שהונפקו החל משנת 2004",
    REPORT_PERIOD: 202610,
    TOTAL_ASSETS: 159.55,
    AVG_ANNUAL_MANAGEMENT_FEE: 1,
    AVG_DEPOSIT_FEE: null,
    YEAR_TO_DATE_YIELD: 3.16,
    YIELD_TRAILING_3_YRS: 25.62,
    YIELD_TRAILING_5_YRS: 20,
    STANDARD_DEVIATION: 3.6,
    SHARPE_RATIO: 0.36,
    STOCK_MARKET_EXPOSURE: 21.55,
    FOREIGN_EXPOSURE: 17.14,
    FOREIGN_CURRENCY_EXPOSURE: 17.22,
    MONTHLY_YIELD: -0.15,
    CURRENT_DATE: "2026-12-04T00:00:00",
    ...overrides,
  };
}

describe("month helpers", () => {
  it("shifts across year boundaries accurately", () => {
    expect(shiftMonth(202601, -1)).toBe(202512);
    expect(shiftMonth(202512, 1)).toBe(202601);
    expect(shiftMonth(202610, -12)).toBe(202510);
    expect(monthsBetween(202610, 202612)).toBe(2);
    expect(monthsBetween(202511, 202602)).toBe(3);
  });
});

describe("cleanText (AC #3)", () => {
  it("collapses runs of whitespace, trims, replaces S1;P in any case, and preserves quotes", () => {
    expect(cleanText("  מיטב   פנסיה\t\nמקיפה  ")).toBe("מיטב פנסיה מקיפה");
    expect(cleanText("מיטב פנסיה מקיפה עוקב מדד S1;P500")).toBe("מיטב פנסיה מקיפה עוקב מדד S&P500");
    expect(cleanText("מיטב פנסיה מקיפה עוקב מדד s1;p 500")).toBe("מיטב פנסיה מקיפה עוקב מדד S&P 500");
    expect(cleanText('הפניקס חברה לביטוח בע"מ')).toBe('הפניקס חברה לביטוח בע"מ');
  });
});

describe("golden file, determinism, nulls, actuarial adjustment & schema validation (AC #1, #2, #5, #8)", () => {
  const gemelYields13 = [0.5, 1.05, 1.19, 2.08, 0.73, -2.49, 3.95, 1.82, -0.46, -0.48, 1.68, 0.03, -0.23];
  const pensia1589Yields13 = [0.4, -0.84, 0.91, 2.57, -1.77, -4.31, 9.9, 6.21, -0.46, -3.4, 3.34, 1.87, -2.18];
  const pensia15840Yields12: (number | null)[] = [null, null, null, null, null, null, 0, 3.69, -0.84, 1.29, 2.65, -0.43];
  const bituachYields13 = [0.1, 0.52, 0.5, 1.1, -0.07, -1.06, 1.63, 1.03, 0.28, 0.3, 0.14, -0.06, -0.15];

  function buildFixtureRows() {
    let rowId = 1;
    const gemelRows: Record<string, unknown>[] = [];
    // 9 active tracks across all 13 months plus 1 closed track in 202609 (9/10 = 90%, so 202610 is complete).
    for (let i = 0; i < MONTHS_13.length; i++) {
      const month = MONTHS_13[i];
      gemelRows.push(makeGemelRow({ _id: rowId++, FUND_ID: 103, REPORT_PERIOD: month, MONTHLY_YIELD: gemelYields13[i] }));
      for (let extraId = 104; extraId <= 111; extraId++) {
        gemelRows.push(
          makeGemelRow({
            _id: rowId++,
            FUND_ID: extraId,
            FUND_NAME: `מיטב גמל מסלול ${extraId}`,
            REPORT_PERIOD: month,
            MONTHLY_YIELD: gemelYields13[i],
          }),
        );
      }
    }
    // Add a closed track that only reported up to 202609 — must be excluded from newestMonth=202610.
    gemelRows.push(
      makeGemelRow({
        _id: rowId++,
        FUND_ID: 9999,
        MANAGING_CORPORATION_LEGAL_ID: 500000001,
        MANAGING_CORPORATION: "חברה סגורה",
        REPORT_PERIOD: 202609,
        MONTHLY_YIELD: 0.5,
      }),
    );

    const pensiaRows: Record<string, unknown>[] = [];
    // Track 1589: has actuarial values in 202510 (outside 12m window), 202603, and 202606 (latest in window).
    for (let i = 0; i < MONTHS_13.length; i++) {
      const month = MONTHS_13[i];
      pensiaRows.push(
        makePensiaRow({
          _id: rowId++,
          REPORT_PERIOD: month,
          MONTHLY_YIELD: pensia1589Yields13[i],
          ACTUARIAL_ADJUSTMENT: month === 202510 ? 0.99 : month === 202603 ? 0.01 : month === 202606 ? 0.02 : null,
        }),
      );
    }
    // Track 15840: young track with leading missing months (starts 202605), nulls on fees/metrics,
    // and actuarialAdjustment only in 202606.
    for (let i = 6; i < 12; i++) {
      const month = MONTHS_13[i + 1]; // window index i corresponds to MONTHS_13[i + 1]
      pensiaRows.push(
        makePensiaRow({
          _id: rowId++,
          FUND_ID: 15840,
          FUND_NAME: "אלטשולר שחם פנסיה מקיפה עוקב מדדים למקבלי קצבה",
          PARENT_COMPANY_ID: 1328,
          PARENT_COMPANY_NAME: "אלטשולר  שחם פנסיה מקיפה",
          CONTROLLING_CORPORATION: 'אלטשולר שחם פיננסים בע"מ',
          MANAGING_CORPORATION: 'אלטשולר שחם גמל ופנסיה בע"מ',
          MANAGING_CORPORATION_LEGAL_ID: 513173393,
          REPORT_PERIOD: month,
          INCEPTION_DATE: "2026-03-26T00:00:00",
          TOTAL_ASSETS: 16.89,
          AVG_ANNUAL_MANAGEMENT_FEE: null,
          AVG_DEPOSIT_FEE: null,
          YEAR_TO_DATE_YIELD: null,
          YIELD_TRAILING_3_YRS: null,
          YIELD_TRAILING_5_YRS: null,
          STANDARD_DEVIATION: null,
          SHARPE_RATIO: null,
          STOCK_MARKET_EXPOSURE: 7.56,
          FOREIGN_EXPOSURE: 11.53,
          FOREIGN_CURRENCY_EXPOSURE: 7.74,
          ACTUARIAL_ADJUSTMENT: month === 202606 ? -0.08 : null,
          MONTHLY_YIELD: pensia15840Yields12[i],
        }),
      );
    }
    // Track 15900: has actuarial value ONLY in 202510 (the 13th spare month outside the 12m window) -> must yield null!
    for (const month of MONTHS_13) {
      pensiaRows.push(
        makePensiaRow({
          _id: rowId++,
          FUND_ID: 15900,
          FUND_NAME: "מסלול ללא אקטואריה בחלון s1;p 500",
          REPORT_PERIOD: month,
          ACTUARIAL_ADJUSTMENT: month === 202510 ? 0.55 : null,
          MONTHLY_YIELD: 0.1,
        }),
      );
    }

    const bituachRows = MONTHS_13.map((month, idx) =>
      makeBituachRow({ _id: rowId++, REPORT_PERIOD: month, MONTHLY_YIELD: bituachYields13[idx] }),
    );

    return { gemelRows, pensiaRows, bituachRows };
  }

  it("matches the golden structure, keeps nulls intact, cleans text, passes schema and invariants, and is shuffle-invariant", () => {
    const { gemelRows, pensiaRows, bituachRows } = buildFixtureRows();

    const gemel = buildDatasetSection(GEMEL_CONFIG, gemelRows, { updatedAt: FIXED_UPDATED_AT });
    const pensia = buildDatasetSection(PENSIA_CONFIG, pensiaRows, { updatedAt: FIXED_UPDATED_AT });
    const bituach = buildDatasetSection(BITUACH_CONFIG, bituachRows, { updatedAt: FIXED_UPDATED_AT });

    expect(gemel.warnings).toEqual([]);
    expect(pensia.warnings).toEqual([]);
    expect(bituach.warnings).toEqual([]);

    const assembled = assemblePensionProductsFile({
      gemelNet: gemel.section,
      pensiaNet: pensia.section,
      bituachNet: bituach.section,
    });

    // AC #8: Schema + invariants.
    expect(validateAgainstPensionSchema(assembled)).toEqual([]);
    expect(validateOutputInvariants(assembled)).toEqual([]);

    // Closed track 9999 and its company 500000001 must NOT be included; active tracks sorted ascending by id.
    expect(gemel.section.tracks.map((t) => t.id)).toEqual([103, 104, 105, 106, 107, 108, 109, 110, 111]);
    expect(Object.keys(gemel.section.companies)).toEqual(["512065202"]);
    expect(gemel.section.tracks[0].monthlyYield).toEqual(gemelYields13.slice(1));

    // AC #2: Track 15840 preserves all nulls and leading nulls in monthlyYield (never turns into 0).
    const track15840 = pensia.section.tracks.find((t) => t.id === 15840)!;
    expect(track15840.managementFee).toBeNull();
    expect(track15840.depositFee).toBeNull();
    expect(track15840.yearToDateYield).toBeNull();
    expect(track15840.yield3Years).toBeNull();
    expect(track15840.yield5Years).toBeNull();
    expect(track15840.standardDeviation).toBeNull();
    expect(track15840.sharpeRatio).toBeNull();
    expect(track15840.monthlyYield).toEqual([null, null, null, null, null, null, 0, 3.69, -0.84, 1.29, 2.65, -0.43]);
    expect(track15840.actuarialAdjustment).toBe(-0.08);
    expect(track15840.actuarialAdjustmentMonth).toBe(202606);
    expect(pensia.section.pensionFunds["1328"].name).toBe("אלטשולר שחם פנסיה מקיפה");

    // AC #5: Actuarial adjustment picks latest non-null inside the 12-month window only.
    const track1589 = pensia.section.tracks.find((t) => t.id === 1589)!;
    expect(track1589.actuarialAdjustment).toBe(0.02);
    expect(track1589.actuarialAdjustmentMonth).toBe(202606);
    const track15900 = pensia.section.tracks.find((t) => t.id === 15900)!;
    expect(track15900.actuarialAdjustment).toBeNull();
    expect(track15900.actuarialAdjustmentMonth).toBeNull();
    expect(track15900.name).toBe("מסלול ללא אקטואריה בחלון S&P 500");

    // Ascending numeric key order for companies & pensionFunds.
    expect(Object.keys(pensia.section.companies)).toEqual(["512065202", "513173393"]);
    expect(Object.keys(pensia.section.pensionFunds)).toEqual(["163", "1328"]);

    // Compact UTF-8 JSON with unescaped Hebrew and one trailing newline.
    const serialized = serializePensionProducts(assembled);
    expect(serialized.endsWith("\n")).toBe(true);
    expect(serialized.slice(0, -1)).not.toContain("\n");
    expect(serialized).toContain("מיטב גמל לבני 50 עד 60");
    expect(serialized).not.toContain("\\u05de");

    // AC #1: Shuffling input rows gives a byte-identical file.
    const reverse = <T>(arr: readonly T[]) => [...arr].reverse();
    const interleaved = <T>(arr: readonly T[]) => [
      ...arr.filter((_, i) => i % 2 === 1),
      ...arr.filter((_, i) => i % 2 === 0).reverse(),
    ];

    const shuffled = assemblePensionProductsFile({
      gemelNet: buildDatasetSection(GEMEL_CONFIG, reverse(gemelRows), { updatedAt: FIXED_UPDATED_AT }).section,
      pensiaNet: buildDatasetSection(PENSIA_CONFIG, interleaved(pensiaRows), { updatedAt: FIXED_UPDATED_AT }).section,
      bituachNet: buildDatasetSection(BITUACH_CONFIG, reverse(bituachRows), { updatedAt: FIXED_UPDATED_AT }).section,
    });
    expect(serializePensionProducts(shuffled)).toBe(serialized);
  });
});

describe("partial month detection (AC #4)", () => {
  it("falls back to M-1 and shifts the 12-month window back when M has < 90% of M-1 tracks", () => {
    const rows: Record<string, unknown>[] = [];
    let rowId = 1;
    // 10 tracks for months 202510..202609, but only 8 tracks (80% < 90%) for 202610.
    for (const month of MONTHS_13) {
      const count = month === 202610 ? 8 : 10;
      for (let fundId = 1; fundId <= count; fundId++) {
        rows.push(
          makeBituachRow({
            _id: rowId++,
            FUND_ID: fundId,
            FUND_NAME: `מסלול ${fundId}`,
            REPORT_PERIOD: month,
            MONTHLY_YIELD: month === 202510 ? 1.5 : 0.5,
          }),
        );
      }
    }

    const result = buildDatasetSection(BITUACH_CONFIG, rows, { updatedAt: FIXED_UPDATED_AT });
    expect(result.section.newestMonth).toBe(202609);
    expect(result.section.months).toEqual(consecutiveMonthsEndingAt(202609, 12));
    expect(result.section.months[0]).toBe(202510);
    expect(result.section.months[11]).toBe(202609);
    expect(result.section.tracks).toHaveLength(10);
    expect(result.section.tracks[0].monthlyYield[0]).toBe(1.5);
    expect(result.warnings.some((w) => w.includes("using 202609"))).toBe(true);
  });

  it("keeps M when M has exactly 90% of M-1 tracks", () => {
    const rows: Record<string, unknown>[] = [];
    let rowId = 1;
    for (const month of MONTHS_13) {
      const count = month === 202610 ? 9 : 10;
      for (let fundId = 1; fundId <= count; fundId++) {
        rows.push(makeBituachRow({ _id: rowId++, FUND_ID: fundId, REPORT_PERIOD: month }));
      }
    }

    const result = buildDatasetSection(BITUACH_CONFIG, rows, { updatedAt: FIXED_UPDATED_AT });
    expect(result.section.newestMonth).toBe(202610);
    expect(result.section.tracks).toHaveLength(9);
    expect(result.warnings).toEqual([]);
  });
});

describe("validation, deduplication, and equality checks", () => {
  it("deduplicates (FUND_ID, REPORT_PERIOD) by keeping the row with highest _id and warns", () => {
    const rows = [
      ...MONTHS_13.map((month, i) => makeBituachRow({ _id: i + 1, REPORT_PERIOD: month, MONTHLY_YIELD: 1.0 })),
      makeBituachRow({ _id: 999, REPORT_PERIOD: 202610, MONTHLY_YIELD: 2.5, TOTAL_ASSETS: 500 }),
      makeBituachRow({ _id: 50, REPORT_PERIOD: 202610, MONTHLY_YIELD: 0.1, TOTAL_ASSETS: 100 }),
    ];

    const result = buildDatasetSection(BITUACH_CONFIG, rows, { updatedAt: FIXED_UPDATED_AT });
    expect(result.warnings.some((w) => w.includes("duplicate"))).toBe(true);
    expect(result.section.tracks[0].totalAssets).toBe(500);
    expect(result.section.tracks[0].monthlyYield[11]).toBe(2.5);
  });

  it("warns when a month inside the window has no rows at all and fills with null", () => {
    const rows = MONTHS_13.filter((m) => m !== 202603).map((month, i) =>
      makeBituachRow({ _id: i + 1, REPORT_PERIOD: month, MONTHLY_YIELD: 0.5 }),
    );
    const result = buildDatasetSection(BITUACH_CONFIG, rows, { updatedAt: FIXED_UPDATED_AT });
    expect(result.warnings.some((w) => w.includes("202603"))).toBe(true);
    const idx = result.section.months.indexOf(202603);
    expect(result.section.tracks[0].monthlyYield[idx]).toBeNull();
  });

  it("rejects wrong field types (number as text, invalid REPORT_PERIOD, missing fields)", () => {
    expect(() =>
      buildDatasetSection(BITUACH_CONFIG, [makeBituachRow({ TOTAL_ASSETS: "159.55" })]),
    ).toThrow(DataValidationError);
    expect(() =>
      buildDatasetSection(BITUACH_CONFIG, [makeBituachRow({ REPORT_PERIOD: 202613 })]),
    ).toThrow(DataValidationError);
    expect(() =>
      buildDatasetSection(BITUACH_CONFIG, [makeBituachRow({ REPORT_PERIOD: "202610" })]),
    ).toThrow(DataValidationError);

    const incomplete = makeBituachRow();
    delete incomplete.SHARPE_RATIO;
    expect(() => buildDatasetSection(BITUACH_CONFIG, [incomplete])).toThrow(DataValidationError);
  });

  it("compares sections ignoring updatedAt", () => {
    const rows = MONTHS_13.map((m, i) => makeBituachRow({ _id: i + 1, REPORT_PERIOD: m }));
    const a = buildDatasetSection(BITUACH_CONFIG, rows, { updatedAt: "2026-12-04T06:00:00Z" }).section;
    const b = buildDatasetSection(BITUACH_CONFIG, rows, { updatedAt: "2026-12-05T06:00:00Z" }).section;
    expect(sectionsEqualIgnoringUpdatedAt(a, b)).toBe(true);

    const modifiedRows = rows.map((r) => (r.REPORT_PERIOD === 202610 ? { ...r, TOTAL_ASSETS: 160.0 } : r));
    const c = buildDatasetSection(BITUACH_CONFIG, modifiedRows, { updatedAt: "2026-12-05T06:00:00Z" }).section;
    expect(sectionsEqualIgnoringUpdatedAt(a, c)).toBe(false);
  });
});
