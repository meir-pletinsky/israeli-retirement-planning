import { afterEach, describe, expect, it } from "vitest";

import { buildTestProfile } from "../test/domainFixtures";
import { createEmptyPensionAccount } from "../types";
import { buildAdvisorSummary, pinEngineClock, roundApproximateTotal } from "./index";

afterEach(() => {
  pinEngineClock(null);
});

describe("roundApproximateTotal", () => {
  it("returns null for zero or negative amounts", () => {
    expect(roundApproximateTotal(0)).toBeNull();
    expect(roundApproximateTotal(-5000)).toBeNull();
    expect(roundApproximateTotal(Number.NaN)).toBeNull();
  });

  it("rounds order-of-magnitude totals across magnitude tiers", () => {
    expect(roundApproximateTotal(4_300)).toEqual({ roundedIls: 4_000, scale: "shekels", scaledValue: 4_000 });
    expect(roundApproximateTotal(47_000)).toEqual({ roundedIls: 50_000, scale: "thousands", scaledValue: 50 });
    expect(roundApproximateTotal(320_000)).toEqual({ roundedIls: 300_000, scale: "thousands", scaledValue: 300 });
    expect(roundApproximateTotal(840_000)).toEqual({ roundedIls: 800_000, scale: "thousands", scaledValue: 800 });
    expect(roundApproximateTotal(960_000)).toEqual({ roundedIls: 1_000_000, scale: "millions", scaledValue: 1 });
    expect(roundApproximateTotal(1_430_000)).toEqual({ roundedIls: 1_400_000, scale: "millions", scaledValue: 1.4 });
    expect(roundApproximateTotal(4_410_000)).toEqual({ roundedIls: 4_500_000, scale: "millions", scaledValue: 4.5 });
    expect(roundApproximateTotal(12_600_000)).toEqual({ roundedIls: 13_000_000, scale: "millions", scaledValue: 13 });
  });
});

describe("buildAdvisorSummary", () => {
  it("groups accounts by category, counts distinct providers, and derives seniority", () => {
    pinEngineClock(new Date("2026-06-15T12:00:00Z"));
    const profile = buildTestProfile({
      age: 52,
      gender: "male",
      maritalStatus: "married",
      pensionBalances: [],
    });

    profile.pensionSavings.accounts = [
      {
        ...createEmptyPensionAccount(),
        owner: "self",
        providerName: "Menora Mivtachim",
        productCategory: "generalPension",
        accountStatus: "activeContributing",
        joinDate: "2004-03-01",
        totalAccumulatedBalance: 1_500_000,
      },
      {
        ...createEmptyPensionAccount(),
        owner: "self",
        providerName: "  menora mivtachim  ",
        productCategory: "generalPension",
        accountStatus: "paidUpFrozen",
        joinDate: "2010-01-15",
        totalAccumulatedBalance: 500_000,
      },
      {
        ...createEmptyPensionAccount(),
        owner: "self",
        providerName: "Harel",
        productCategory: "managersInsurance",
        accountStatus: "paidUpFrozen",
        joinDate: "1999-07-01",
        totalAccumulatedBalance: 2_000_000,
        legacyPolicyModel: "profitSharing1992",
        annuityParameters: {
          ...createEmptyPensionAccount().annuityParameters,
          hasGuaranteedFactor: true,
          conversionFactor: 166,
        },
        balanceBreakdown: {
          pre2008CapitalBalance: 400_000,
          post2008AnnuityBalance: 1_600_000,
          tikun190CapitalBalance: null,
          severanceBalance: 250_000,
        },
        insuranceCoverages: {
          ...createEmptyPensionAccount().insuranceCoverages,
          deathCoverageAmount: 1_000_000,
        },
      },
      {
        ...createEmptyPensionAccount(),
        owner: "self",
        providerName: "Meitav",
        productCategory: "studyFund",
        accountStatus: "activeContributing",
        joinDate: "2018-05-01",
        totalAccumulatedBalance: 400_000,
        hasActiveLoan: true,
      },
      {
        ...createEmptyPensionAccount(),
        owner: "self",
        providerName: "",
        productCategory: null,
        accountStatus: "paidUpFrozen",
        joinDate: null,
        totalAccumulatedBalance: 0,
      },
      // Spouse account must be excluded from self's summary.
      {
        ...createEmptyPensionAccount(),
        owner: "spouse",
        providerName: "Phoenix",
        productCategory: "comprehensivePension",
        accountStatus: "activeContributing",
        joinDate: "1995-01-01",
        totalAccumulatedBalance: 900_000,
      },
    ];

    const summary = buildAdvisorSummary(profile, "self");

    expect(summary.gender).toBe("male");
    expect(summary.age).toBe(52);
    expect(summary.approximateBirthYear).toBe(1974);
    expect(summary.earliestJoinYear).toBe(1999);
    expect(summary.seniorityYears).toBe(27);
    expect(summary.totalProviders).toBe(3);
    expect(summary.statuses).toEqual({
      total: 5,
      active: 2,
      frozen: 3,
      payingAnnuity: 0,
      unknown: 0,
    });
    expect(summary.approximateTotal).toEqual({
      roundedIls: 4_500_000,
      scale: "millions",
      scaledValue: 4.5,
    });
    expect(summary.hasChartData).toBe(true);

    // Sorted by share descending: generalPension & managersInsurance both 2M / 4.4M, then studyFund, then uncategorized (0).
    expect(summary.categories.map((c) => c.category)).toEqual([
      "generalPension",
      "managersInsurance",
      "studyFund",
      "uncategorized",
    ]);
    expect(summary.categories[0]).toMatchObject({
      category: "generalPension",
      accountCount: 2,
      providerCount: 1,
      hasPositiveBalance: true,
    });
    expect(summary.categories[0].share).toBeCloseTo(2_000_000 / 4_400_000, 6);
    expect(summary.categories[3]).toEqual({
      category: "uncategorized",
      accountCount: 1,
      providerCount: 0,
      share: 0,
      hasPositiveBalance: false,
    });

    expect(summary.flags).toEqual({
      legacyModels: ["profitSharing1992"],
      guaranteedFactorCount: 1,
      hasPre2008Capital: true,
      hasTikun190Capital: false,
      hasSeveranceLayer: true,
      activeLoanCount: 1,
      hasInsuranceCoverages: true,
    });
  });

  it("summarizes spouse accounts independently using spouse personal data", () => {
    const profile = buildTestProfile({
      age: 50,
      gender: "male",
      maritalStatus: "married",
      pensionBalances: [],
      spouse: { age: 47, gender: "female", retirementAge: 62 },
    });
    profile.pensionSavings.accounts = [
      {
        ...createEmptyPensionAccount(),
        owner: "spouse",
        providerName: "Clal",
        productCategory: "comprehensivePension",
        accountStatus: "payingAnnuity",
        joinDate: "2006-09-01",
        totalAccumulatedBalance: 1_200_000,
        balanceBreakdown: {
          ...createEmptyPensionAccount().balanceBreakdown,
          tikun190CapitalBalance: 150_000,
        },
      },
    ];

    const summary = buildAdvisorSummary(profile, "spouse", { referenceYear: 2026 });

    expect(summary.gender).toBe("female");
    expect(summary.approximateBirthYear).toBe(1979);
    expect(summary.earliestJoinYear).toBe(2006);
    expect(summary.seniorityYears).toBe(20);
    expect(summary.statuses).toEqual({
      total: 1,
      active: 0,
      frozen: 0,
      payingAnnuity: 1,
      unknown: 0,
    });
    expect(summary.flags.hasTikun190Capital).toBe(true);
  });

  it("ignores implausible or future join dates", () => {
    const profile = buildTestProfile({ age: 40, pensionBalances: [] });
    profile.pensionSavings.accounts = [
      {
        ...createEmptyPensionAccount(),
        owner: "self",
        joinDate: "1920-01-01",
        totalAccumulatedBalance: 100_000,
      },
      {
        ...createEmptyPensionAccount(),
        owner: "self",
        joinDate: "2030-01-01",
        totalAccumulatedBalance: 100_000,
      },
    ];

    const summary = buildAdvisorSummary(profile, "self", { referenceYear: 2026 });
    expect(summary.earliestJoinYear).toBeNull();
    expect(summary.seniorityYears).toBeNull();
  });
});
