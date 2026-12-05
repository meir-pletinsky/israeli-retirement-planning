import { describe, expect, it } from "vitest";

import { buildTestProfile } from "../test/domainFixtures";
import {
  MINIMUM_PENSION_MONTHLY,
  evaluatePayoutEligibility,
  needsLegacyTaxBreakdown,
} from "./payoutEligibility";

const FACTOR_200 = {
  hasGuaranteedFactor: false,
  conversionFactor: 200,
  estimatedMonthlyAnnuity: null,
  annuityTaxType: null,
  guaranteedPaymentMonths: null,
};

const ZERO_REAL = { investmentReturnPct: 4, inflationPct: 4 };

describe("evaluatePayoutEligibility", () => {
  it("blocks Tikun 190 drawdown when projected life annuities fall below the ₪5,306 minimum (excluding Bituach Leumi)", () => {
    // ₪800,000 / 200 = ₪4,000/mo life annuity (< ₪5,306), even with Bituach Leumi enabled.
    const profile = buildTestProfile({
      age: 58,
      retirementAge: 67,
      gender: "male",
      pensionBalances: [800_000, 300_000],
      pensionAccountOverrides: [
        { productCategory: "comprehensivePension", annuityParameters: FACTOR_200 },
        {
          productCategory: "providentFund",
          balanceBreakdown: {
            severanceBalance: null,
            pre2008CapitalBalance: null,
            post2008AnnuityBalance: null,
            tikun190CapitalBalance: 300_000,
          },
        },
      ],
      ...ZERO_REAL,
    });

    const result = evaluatePayoutEligibility(profile, "standard");
    expect(result.anyTikun190Blocked).toBe(true);
    expect(result.flexibleAccountCount).toBe(1);
    expect(result.members[0]).toMatchObject({
      role: "self",
      minimumPensionMonthly: MINIMUM_PENSION_MONTHLY,
      meetsMinimumPension: false,
      tikun190Blocked: true,
      tikun190DrawdownBalance: 300_000,
    });
    expect(result.members[0].projectedMonthlyAnnuity).toBeCloseTo(4_000, 2);
    expect(result.members[0].shortfallMonthly).toBeCloseTo(MINIMUM_PENSION_MONTHLY - 4_000, 2);
  });

  it("clears the Tikun 190 gate once projected life annuities reach the minimum or Tikun 190 is annuitized", () => {
    const met = buildTestProfile({
      age: 58,
      retirementAge: 62,
      pensionBalances: [1_200_000, 300_000],
      pensionAccountOverrides: [
        { productCategory: "comprehensivePension", annuityParameters: FACTOR_200 },
        {
          productCategory: "providentFund",
          balanceBreakdown: {
            severanceBalance: null,
            pre2008CapitalBalance: null,
            post2008AnnuityBalance: null,
            tikun190CapitalBalance: 300_000,
          },
        },
      ],
      ...ZERO_REAL,
    });
    expect(evaluatePayoutEligibility(met, "standard").anyTikun190Blocked).toBe(false);
    expect(evaluatePayoutEligibility(met, "standard").members[0].meetsMinimumPension).toBe(true);

    const annuitized = buildTestProfile({
      age: 58,
      retirementAge: 62,
      pensionBalances: [400_000, 300_000],
      pensionAccountOverrides: [
        { productCategory: "comprehensivePension", annuityParameters: FACTOR_200 },
        {
          productCategory: "providentFund",
          payoutPlan: { mode: "annuity", annuityPercent: null },
          annuityParameters: FACTOR_200,
          balanceBreakdown: {
            severanceBalance: null,
            pre2008CapitalBalance: null,
            post2008AnnuityBalance: null,
            tikun190CapitalBalance: 300_000,
          },
        },
      ],
      ...ZERO_REAL,
    });
    const annuitizedResult = evaluatePayoutEligibility(annuitized, "standard");
    expect(annuitizedResult.anyTikun190Blocked).toBe(false);
    expect(annuitizedResult.members[0].tikun190DrawdownBalance).toBe(0);
  });

  it("evaluates each spouse independently against the minimum pension gate", () => {
    const profile = buildTestProfile({
      age: 58,
      retirementAge: 62,
      maritalStatus: "married",
      spouse: { age: 57, retirementAge: 62, gender: "female" },
      pensionBalances: [1_200_000, 400_000, 250_000],
      pensionAccountOverrides: [
        { owner: "self", productCategory: "comprehensivePension", annuityParameters: FACTOR_200 },
        { owner: "spouse", productCategory: "comprehensivePension", annuityParameters: FACTOR_200 },
        {
          owner: "spouse",
          productCategory: "providentFund",
          balanceBreakdown: {
            severanceBalance: null,
            pre2008CapitalBalance: null,
            post2008AnnuityBalance: null,
            tikun190CapitalBalance: 250_000,
          },
        },
      ],
      ...ZERO_REAL,
    });
    const result = evaluatePayoutEligibility(profile, "standard");
    expect(result.members.find((m) => m.role === "self")?.meetsMinimumPension).toBe(true);
    expect(result.members.find((m) => m.role === "self")?.tikun190Blocked).toBe(false);
    expect(result.members.find((m) => m.role === "spouse")?.meetsMinimumPension).toBe(false);
    expect(result.members.find((m) => m.role === "spouse")?.tikun190Blocked).toBe(true);
    expect(result.anyTikun190Blocked).toBe(true);
  });
});

describe("needsLegacyTaxBreakdown", () => {
  const account = (overrides: Parameters<typeof buildTestProfile>[0]["pensionAccountOverrides"]) =>
    buildTestProfile({ age: 55, pensionBalances: [200_000], pensionAccountOverrides: overrides })
      .pensionSavings.accounts[0];

  it("flags pre-2008 provident funds and managers insurance without tax-layer breakdown", () => {
    expect(needsLegacyTaxBreakdown(account([{ productCategory: "providentFund", joinDate: "2005-06-01" }]))).toBe(
      true,
    );
    expect(
      needsLegacyTaxBreakdown(account([{ productCategory: "managersInsurance", joinDate: "2007-12-31" }])),
    ).toBe(true);
  });

  it("ignores post-2008 accounts, non-legacy categories, paying annuities, and already-broken-down accounts", () => {
    expect(needsLegacyTaxBreakdown(account([{ productCategory: "providentFund", joinDate: "2008-01-01" }]))).toBe(
      false,
    );
    expect(needsLegacyTaxBreakdown(account([{ productCategory: "studyFund", joinDate: "2004-01-01" }]))).toBe(
      false,
    );
    expect(
      needsLegacyTaxBreakdown(
        account([{ productCategory: "providentFund", joinDate: "2004-01-01", accountStatus: "payingAnnuity" }]),
      ),
    ).toBe(false);
    expect(
      needsLegacyTaxBreakdown(
        account([
          {
            productCategory: "providentFund",
            joinDate: "2004-01-01",
            balanceBreakdown: {
              severanceBalance: null,
              pre2008CapitalBalance: 120_000,
              post2008AnnuityBalance: 80_000,
              tikun190CapitalBalance: null,
            },
          },
        ]),
      ),
    ).toBe(false);
  });
});
