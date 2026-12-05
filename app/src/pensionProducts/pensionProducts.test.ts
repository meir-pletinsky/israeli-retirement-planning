import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildTestProfile } from "../test/domainFixtures";
import { createEmptyPensionAccount, type PensionAccount } from "../types";
import {
  annualizedReturn,
  computePortfolioExposure,
  dateToYearMonth,
  exposurePercent,
  inferredRiskFamily,
  rolling12MonthReturn,
  ytdReturnThroughMonth,
} from "./analytics";
import {
  getCachedPensionProducts,
  loadPensionProducts,
  resetPensionProductsCache,
} from "./client";
import {
  analyzeAccountDeals,
  assessSwitchability,
  runPortfolioCrossChecks,
  simulateFeeSavingsImpact,
} from "./dealFinder";
import {
  PENSION_PRODUCTS_SCHEMA_VERSION,
  PENSION_PRODUCTS_SOURCE,
  PENSION_PRODUCTS_UNITS,
  type PensionProductsFile,
} from "./format";
import { matchCmaTrackCode, parseCmaTrackCode, searchTracks } from "./matching";

const MONTHS = [
  202511, 202512, 202601, 202602, 202603, 202604, 202605, 202606, 202607, 202608, 202609, 202610,
];

function buildSampleCatalogue(): PensionProductsFile {
  return {
    schemaVersion: PENSION_PRODUCTS_SCHEMA_VERSION,
    source: { ...PENSION_PRODUCTS_SOURCE },
    units: { ...PENSION_PRODUCTS_UNITS },
    datasets: {
      gemelNet: {
        package: "gemelnet",
        resourceIds: ["res-gemel"],
        updatedAt: "2026-11-01T00:00:00Z",
        newestMonth: 202610,
        months: MONTHS,
        companies: {
          "510000001": { name: "Alpha Gemel Ltd", controllingCorporation: "Alpha" },
          "510000002": { name: "Beta Gemel Ltd", controllingCorporation: "Beta" },
        },
        tracks: [
          {
            id: 101,
            name: "אלפא השתלמות כללי",
            classification: "קרנות השתלמות",
            managerId: "510000001",
            totalAssets: 800,
            managementFee: 0.65,
            depositFee: 0,
            yearToDateYield: 10.46,
            yield3Years: 33.1,
            yield5Years: 61.05,
            standardDeviation: 6.5,
            sharpeRatio: 1.2,
            stockExposure: 320,
            foreignExposure: 480,
            foreignCurrencyExposure: 240,
            monthlyYield: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
            targetPopulation: "כלל האוכלוסיה",
            specialization: "כללי",
            subSpecialization: "כללי",
            inceptionDate: "2010-01-01",
          },
          {
            id: 102,
            name: "אלפא השתלמות מניות",
            classification: "קרנות השתלמות",
            managerId: "510000001",
            totalAssets: 450,
            managementFee: 0.6,
            depositFee: 0,
            yearToDateYield: 15.0,
            yield3Years: 45.0,
            yield5Years: 80.0,
            standardDeviation: 12.0,
            sharpeRatio: 1.3,
            stockExposure: 405,
            foreignExposure: 360,
            foreignCurrencyExposure: 180,
            monthlyYield: [1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5],
            targetPopulation: "כלל האוכלוסיה",
            specialization: "מניות",
            subSpecialization: "מניות",
            inceptionDate: "2015-01-01",
          },
          {
            id: 201,
            name: "ביתא השתלמות כללי",
            classification: "קרנות השתלמות",
            managerId: "510000002",
            totalAssets: 1200,
            managementFee: 0.45,
            depositFee: 0,
            yearToDateYield: 11.2,
            yield3Years: 38.0,
            yield5Years: 68.0,
            standardDeviation: 6.1,
            sharpeRatio: 1.45,
            stockExposure: 540,
            foreignExposure: 720,
            foreignCurrencyExposure: 300,
            monthlyYield: [1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1],
            targetPopulation: "כלל האוכלוסיה",
            specialization: "כללי",
            subSpecialization: "כללי",
            inceptionDate: "2008-01-01",
          },
          {
            id: 202,
            name: "ביתא השתלמות בניהול אישי",
            classification: "קרנות השתלמות",
            managerId: "510000002",
            totalAssets: 300,
            managementFee: 0.25,
            depositFee: 0,
            yearToDateYield: 0,
            yield3Years: 0,
            yield5Years: 0,
            standardDeviation: null,
            sharpeRatio: null,
            stockExposure: 0,
            foreignExposure: 0,
            foreignCurrencyExposure: 0,
            monthlyYield: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            targetPopulation: "כלל האוכלוסיה",
            specialization: "כללי",
            subSpecialization: "כללי",
            inceptionDate: "2020-01-01",
          },
          {
            id: 203,
            name: "ביתא השתלמות סקטור מיוחד",
            classification: "קרנות השתלמות",
            managerId: "510000002",
            totalAssets: 500,
            managementFee: 0.2,
            depositFee: 0,
            yearToDateYield: 12,
            yield3Years: 40,
            yield5Years: 70,
            standardDeviation: 5.8,
            sharpeRatio: 1.5,
            stockExposure: 250,
            foreignExposure: 250,
            foreignCurrencyExposure: 100,
            monthlyYield: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
            targetPopulation: "עובדי סקטור מסויים",
            specialization: "כללי",
            subSpecialization: "כללי",
            inceptionDate: "2012-01-01",
          },
          {
            id: 204,
            name: "ביתא השתלמות קטנה כללי",
            classification: "קרנות השתלמות",
            managerId: "510000002",
            totalAssets: 45,
            managementFee: 0.35,
            depositFee: 0,
            yearToDateYield: 13,
            yield3Years: 42,
            yield5Years: null,
            standardDeviation: null,
            sharpeRatio: null,
            stockExposure: 20,
            foreignExposure: 25,
            foreignCurrencyExposure: 10,
            monthlyYield: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
            targetPopulation: "כלל האוכלוסיה",
            specialization: "כללי",
            subSpecialization: "כללי",
            inceptionDate: "2023-01-01",
          },
        ],
      },
      pensiaNet: {
        package: "pensia-net",
        resourceIds: ["res-pensia"],
        updatedAt: "2026-11-01T00:00:00Z",
        newestMonth: 202610,
        months: MONTHS,
        companies: {
          "510000010": { name: "Alpha Pension Ltd", controllingCorporation: "Alpha" },
          "510000020": { name: "Beta Pension Ltd", controllingCorporation: "Beta" },
        },
        pensionFunds: {
          "163": { name: "אלפא פנסיה מקיפה" },
          "205": { name: "ביתא פנסיה מקיפה" },
        },
        tracks: [
          {
            id: 1589,
            name: "אלפא פנסיה מקיפה לבני 50 ומטה",
            classification: "קרנות חדשות",
            managerId: "510000010",
            pensionFundId: "163",
            totalAssets: 4000,
            managementFee: 0.18,
            depositFee: 1.5,
            yearToDateYield: 9.5,
            yield3Years: 30,
            yield5Years: 55,
            standardDeviation: 7.5,
            sharpeRatio: 1.15,
            stockExposure: 2400,
            foreignExposure: 2800,
            foreignCurrencyExposure: 1200,
            monthlyYield: [0.8, 0.9, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0.5],
            inceptionDate: "2016-01-01",
            actuarialAdjustment: -0.22,
            actuarialAdjustmentMonth: 202609,
          },
          {
            id: 1590,
            name: "אלפא פנסיה מקיפה עוקב מדד S&P 500",
            classification: "קרנות חדשות",
            managerId: "510000010",
            pensionFundId: "163",
            totalAssets: 1500,
            managementFee: 0.18,
            depositFee: 1.5,
            yearToDateYield: 14,
            yield3Years: 52,
            yield5Years: 90,
            standardDeviation: 14,
            sharpeRatio: 1.4,
            stockExposure: 1500,
            foreignExposure: 1650,
            foreignCurrencyExposure: 1500,
            monthlyYield: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
            inceptionDate: "2019-01-01",
            actuarialAdjustment: -0.05,
            actuarialAdjustmentMonth: 202609,
          },
          {
            id: 2501,
            name: "ביתא פנסיה מקיפה לבני 50 ומטה",
            classification: "קרנות חדשות",
            managerId: "510000020",
            pensionFundId: "205",
            totalAssets: 6000,
            managementFee: 0.15,
            depositFee: 1.0,
            yearToDateYield: 10.2,
            yield3Years: 34,
            yield5Years: 62,
            standardDeviation: 7.2,
            sharpeRatio: 1.35,
            stockExposure: 3600,
            foreignExposure: 4200,
            foreignCurrencyExposure: 1800,
            monthlyYield: [0.9, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
            inceptionDate: "2016-01-01",
            actuarialAdjustment: 0.08,
            actuarialAdjustmentMonth: 202609,
          },
        ],
      },
      bituachNet: {
        package: "insurance",
        resourceIds: ["res-bit"],
        updatedAt: "2026-11-01T00:00:00Z",
        newestMonth: 202610,
        months: MONTHS,
        companies: {
          "520000001": { name: "Gamma Insurance Ltd", controllingCorporation: "Gamma" },
        },
        tracks: [
          {
            id: 50,
            name: "גמא ביטוח מסלול כללי",
            classification: "פוליסות שהונפקו החל משנת 2004",
            managerId: "520000001",
            totalAssets: 2500,
            managementFee: 0.85,
            depositFee: 2.0,
            yearToDateYield: 8.0,
            yield3Years: 25,
            yield5Years: 45,
            standardDeviation: 6.0,
            sharpeRatio: 1.05,
            stockExposure: 1125,
            foreignExposure: 1375,
            foreignCurrencyExposure: 625,
            monthlyYield: [0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7],
          },
          {
            id: 18012,
            name: "גמא ביטוח משתתף ברווחים קרן י'",
            classification: "פוליסות שהונפקו בשנים 1992-2003",
            managerId: "520000001",
            totalAssets: 9000,
            managementFee: 2.15,
            depositFee: null,
            yearToDateYield: 9.2,
            yield3Years: 29,
            yield5Years: 51,
            standardDeviation: 6.2,
            sharpeRatio: 1.1,
            stockExposure: 4050,
            foreignExposure: 5400,
            foreignCurrencyExposure: 2250,
            monthlyYield: [0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8],
          },
        ],
      },
    },
  };
}

function makeAccount(overrides: Partial<PensionAccount> = {}): PensionAccount {
  const base = createEmptyPensionAccount();
  return {
    ...base,
    ...overrides,
    annuityParameters: { ...base.annuityParameters, ...overrides.annuityParameters },
    insuranceCoverages: { ...base.insuranceCoverages, ...overrides.insuranceCoverages },
    investmentAndFees: { ...base.investmentAndFees, ...overrides.investmentAndFees },
    contributions: { ...base.contributions, ...overrides.contributions },
  };
}

describe("pensionProducts client", () => {
  beforeEach(() => resetPensionProductsCache());

  it("caches a valid response and avoids duplicate fetches", async () => {
    const catalogue = buildSampleCatalogue();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => catalogue });

    const first = await loadPensionProducts(fetchMock);
    const second = await loadPensionProducts(fetchMock);

    expect(first).toEqual(catalogue);
    expect(second).toBe(first);
    expect(getCachedPensionProducts()).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns null on HTTP error or invalid payload and allows retrying on the next call", async () => {
    const catalogue = buildSampleCatalogue();
    const failFetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) });
    expect(await loadPensionProducts(failFetch)).toBeNull();
    expect(getCachedPensionProducts()).toBeNull();

    const invalidFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ schemaVersion: 99 }) });
    expect(await loadPensionProducts(invalidFetch)).toBeNull();

    const okFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => catalogue });
    expect(await loadPensionProducts(okFetch)).toEqual(catalogue);
  });
});

describe("matching", () => {
  const catalogue = buildSampleCatalogue();

  it("parses valid 30-digit CMA codes and rejects malformed strings", () => {
    expect(parseCmaTrackCode("510000010000000000001630001589")).toEqual({
      raw: "510000010000000000001630001589",
      managerId: "510000010",
      parentId: "163",
      trackSuffix: 1589,
    });
    expect(parseCmaTrackCode("12345")).toBeNull();
    expect(parseCmaTrackCode("510000010000000000001630000000")).toBeNull();
  });

  it("matches exact pensiaNet and gemelNet codes and legacy participating bituachNet mod-1000 codes", () => {
    const pensia = matchCmaTrackCode(catalogue, "510000010000000000001630001589", {
      productCategory: "comprehensivePension",
    });
    expect(pensia?.confidence).toBe("exact");
    expect(pensia?.resolved.ref).toEqual({ dataset: "pensiaNet", trackId: 1589 });
    expect(pensia?.viaParticipatingSubCode).toBe(false);

    const bitRegular = matchCmaTrackCode(catalogue, "520000001000000000000000000050", {
      productCategory: "managersInsurance",
    });
    expect(bitRegular?.resolved.ref).toEqual({ dataset: "bituachNet", trackId: 50 });
    expect(bitRegular?.viaParticipatingSubCode).toBe(false);

    const bitParticipating = matchCmaTrackCode(catalogue, "520000001000000000000000000012", {
      productCategory: "managersInsurance",
      joinYear: 1998,
    });
    expect(bitParticipating?.confidence).toBe("exact");
    expect(bitParticipating?.viaParticipatingSubCode).toBe(true);
    expect(bitParticipating?.resolved.ref).toEqual({ dataset: "bituachNet", trackId: 18012 });
  });

  it("searches tracks with category, publicOnly, and text filtering", () => {
    const allStudy = searchTracks(catalogue, { productCategory: "studyFund", publicOnly: true });
    expect(allStudy.map((r) => r.track.id)).not.toContain(203); // restricted sector fund excluded
    expect(allStudy.map((r) => r.track.id)).toContain(101);

    const byId = searchTracks(catalogue, { text: "1589" });
    expect(byId[0].track.id).toBe(1589);
  });
});

describe("analytics", () => {
  const catalogue = buildSampleCatalogue();

  it("computes annualized, rolling 12m, date-aligned YTD returns, and exposure shares (>100% allowed)", () => {
    expect(annualizedReturn(33.1, 3)).toBeCloseTo(10, 1);
    expect(annualizedReturn(null, 3)).toBeNull();
    expect(rolling12MonthReturn(Array(12).fill(1))).toBeCloseTo(12.6825, 3);
    expect(rolling12MonthReturn([1, null, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1])).toBeNull();

    const ytdAug = ytdReturnThroughMonth(MONTHS, Array(12).fill(1), 202608);
    expect(ytdAug?.monthCount).toBe(8);
    expect(ytdAug?.grossYtdPercent).toBeCloseTo((Math.pow(1.01, 8) - 1) * 100, 4);
    expect(dateToYearMonth("2026-08-31")).toBe(202608);

    // Foreign exposure can exceed 100% (e.g. leveraged derivatives / futures)
    expect(exposurePercent(1650, 1500)).toBeCloseTo(110, 4);
    expect(inferredRiskFamily("pensiaNet", catalogue.datasets.pensiaNet.tracks[0])).toBe("ageUnder50");
    expect(inferredRiskFamily("pensiaNet", catalogue.datasets.pensiaNet.tracks[1])).toBe("sp500");
  });

  it("aggregates balance-weighted look-through exposure across linked accounts", () => {
    const a1 = makeAccount({
      totalAccumulatedBalance: 100_000,
      pensionProductRef: { dataset: "gemelNet", trackId: 101 }, // 40% equity, 60% foreign
    });
    const a2 = makeAccount({
      totalAccumulatedBalance: 100_000,
      pensionProductRef: { dataset: "gemelNet", trackId: 102 }, // 90% equity, 80% foreign
    });
    const unlinked = makeAccount({ totalAccumulatedBalance: 50_000 });

    const exp = computePortfolioExposure([a1, a2, unlinked], catalogue);
    expect(exp.linkedAccountCount).toBe(2);
    expect(exp.coveredBalanceIls).toBe(200_000);
    expect(exp.totalPensionBalanceIls).toBe(250_000);
    expect(exp.weightedStockPct).toBeCloseTo(65, 2);
    expect(exp.weightedForeignPct).toBeCloseTo(70, 2);
  });
});

describe("switchability gate, cross-checks & Deal Finder", () => {
  const catalogue = buildSampleCatalogue();
  const profile = buildTestProfile({
    age: 40,
    retirementAge: 67,
    monthlyGrossSalary: 20_000,
    investmentReturnPct: 6,
    inflationPct: 2.5,
  });

  it("enforces the 3-tier switchability gate across Israeli product rules", () => {
    expect(assessSwitchability(makeAccount({ accountStatus: "payingAnnuity" })).tier).toBe("locked");
    expect(assessSwitchability(makeAccount({ legacyPolicyModel: "oldPensionFund" })).tier).toBe("locked");

    const guaranteed = assessSwitchability(
      makeAccount({
        productCategory: "managersInsurance",
        annuityParameters: {
          hasGuaranteedFactor: true,
          conversionFactor: 166,
          estimatedMonthlyAnnuity: null,
          annuityTaxType: null,
          guaranteedPaymentMonths: null,
        },
      }),
    );
    expect(guaranteed.tier).toBe("locked");
    expect(guaranteed.allowsExternalTransfer).toBe(false);
    expect(guaranteed.allowsFeeNegotiation).toBe(true);

    const savingsPolicy = assessSwitchability(makeAccount({ productCategory: "financialSavingsPolicy" }));
    expect(savingsPolicy.tier).toBe("locked");
    expect(savingsPolicy.reasons).toContain("financialSavingsTax");
    expect(savingsPolicy.allowsExternalTransfer).toBe(false);
    expect(savingsPolicy.allowsInternalTrackSwitch).toBe(true);

    const activePension = assessSwitchability(
      makeAccount({ productCategory: "comprehensivePension", accountStatus: "activeContributing" }),
    );
    expect(activePension.tier).toBe("amber");
    expect(activePension.allowsExternalTransfer).toBe(true);

    const studyFund = assessSwitchability(
      makeAccount({ productCategory: "studyFund", accountStatus: "activeContributing", hasActiveLoan: true }),
    );
    expect(studyFund.tier).toBe("green");
    expect(studyFund.hasActiveLoan).toBe(true);
  });

  it("suppresses false fee alerts on old pension funds and participating profit-sharing policies", () => {
    const oldPension = makeAccount({
      id: "old",
      legacyPolicyModel: "oldPensionFund",
      pensionProductRef: { dataset: "pensiaNet", trackId: 99999 },
    });
    const participating = makeAccount({
      id: "part",
      productCategory: "managersInsurance",
      legacyPolicyModel: "profitSharing1992",
      pensionProductRef: { dataset: "bituachNet", trackId: 18012 },
      investmentAndFees: {
        investmentTrackName: "Participating",
        feeFromAccumulationPercent: 0.6,
        feeFromDepositPercent: 0,
        profitSharingFeePercent: 15,
        hasStateYieldGuarantee: false,
        reportedYtdReturnPercent: null,
        feeDiscountEndDate: null,
        expectedAllInFeePercent: null,
      },
    });
    const highFeeStudy = makeAccount({
      id: "study-hi",
      productCategory: "studyFund",
      pensionProductRef: { dataset: "gemelNet", trackId: 101 },
      investmentAndFees: {
        investmentTrackName: "General",
        feeFromAccumulationPercent: 0.9,
        feeFromDepositPercent: 0,
        profitSharingFeePercent: null,
        hasStateYieldGuarantee: false,
        reportedYtdReturnPercent: 2.0,
        feeDiscountEndDate: "2026-12-01",
        expectedAllInFeePercent: null,
      },
    });
    const lowFeeSameTrack = makeAccount({
      id: "study-lo",
      productCategory: "studyFund",
      pensionProductRef: { dataset: "gemelNet", trackId: 101 },
      investmentAndFees: {
        investmentTrackName: "General",
        feeFromAccumulationPercent: 0.45,
        feeFromDepositPercent: 0,
        profitSharingFeePercent: null,
        hasStateYieldGuarantee: false,
        reportedYtdReturnPercent: null,
        feeDiscountEndDate: null,
        expectedAllInFeePercent: null,
      },
    });

    const findings = runPortfolioCrossChecks(
      [oldPension, participating, highFeeStudy, lowFeeSameTrack],
      catalogue,
      { now: new Date("2026-11-01T00:00:00Z") },
    );

    expect(findings.filter((f) => f.accountId === "old")).toEqual([]);
    expect(findings.filter((f) => f.accountId === "part").map((f) => f.kind)).toEqual(["profitSharingFeeCaveat"]);

    const hiKinds = findings.filter((f) => f.accountId === "study-hi").map((f) => f.kind);
    expect(hiKinds).toContain("feeAboveTrackAverage");
    expect(hiKinds).toContain("sameTrackFeeSpread");
    expect(hiKinds).toContain("feeDiscountExpiring");
    expect(hiKinds).toContain("ytdReturnMismatch");
  });

  it("filters IRA, restricted sector funds, and sub-AUM tracks in Deal Finder and simulates lifetime NIS impact", () => {
    const studyAccount = makeAccount({
      id: "my-study",
      productCategory: "studyFund",
      accountStatus: "activeContributing",
      totalAccumulatedBalance: 300_000,
      pensionProductRef: { dataset: "gemelNet", trackId: 101 },
      contributions: {
        monthlySalaryBase: 20_000,
        employeeRatePercent: 2.5,
        employerRatePercent: 7.5,
        severanceRatePercent: null,
      },
      investmentAndFees: {
        investmentTrackName: "אלפא השתלמות כללי",
        feeFromAccumulationPercent: 0.9,
        feeFromDepositPercent: 0,
        profitSharingFeePercent: null,
        hasStateYieldGuarantee: false,
        reportedYtdReturnPercent: null,
        feeDiscountEndDate: null,
        expectedAllInFeePercent: null,
      },
    });

    const testProfile = {
      ...profile,
      pensionSavings: { ...profile.pensionSavings, accounts: [studyAccount] },
    };

    const impact = simulateFeeSavingsImpact(studyAccount, testProfile, 0.45, 0);
    expect(impact.extraAtRetirementIls).toBeGreaterThan(50_000);
    expect(impact.annualFeeSavingsTodayIls).toBeCloseTo(1350, 0);

    const analysis = analyzeAccountDeals(studyAccount, testProfile, catalogue, { minAumMillions: 100 });
    expect(analysis.switchability.tier).toBe("green");
    expect(analysis.sameProviderActions.map((a) => a.kind)).toContain("negotiateToTrackAverage");
    expect(analysis.sameProviderTracks.map((t) => t.resolved.track.id)).toEqual([102]);

    // External peers must include Beta General (201) and EXCLUDE IRA (202), restricted sector (203), and <100M AUM (204)
    expect(analysis.externalPeers.map((p) => p.resolved.track.id)).toEqual([201]);
    expect(analysis.peerStats.excludedByAumCount).toBe(1);

    // Lowering AUM floor reveals track 204
    const relaxed = analyzeAccountDeals(studyAccount, testProfile, catalogue, { minAumMillions: 0 });
    expect(relaxed.externalPeers.map((p) => p.resolved.track.id)).toContain(204);
  });
});
