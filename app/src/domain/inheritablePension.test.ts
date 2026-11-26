import { afterEach, describe, expect, it, vi } from "vitest";

import { normalizeProfile, EMPTY_PROFILE, createEmptyPensionAccount } from "../types";
import { buildTestProfile } from "../test/domainFixtures";
import {
  inheritableAtAge,
  projectInheritablePension,
  type InheritablePensionPoint,
} from "./inheritablePension";
import { applyWhatIf, baselineWhatIf, evaluateWhatIf, inheritableByBasis } from "./whatIf";

const pointAt = (points: readonly InheritablePensionPoint[], age: number) =>
  points.find((point) => point.age === age);

afterEach(() => {
  vi.useRealTimers();
});

describe("projectInheritablePension", () => {
  it("excludes all non-pension investments (bank deposits, stocks, other assets)", () => {
    const profile = buildTestProfile({
      age: 55,
      retirementAge: 60,
      pensionBalances: [],
      otherAssets: 500_000,
      bankDeposits: [{ amount: 300_000, bankName: "Leumi" }],
      equity: [{ quantity: 1_000, priceUSD: 100 }],
      usdToIlsRate: { rate: 3.6 },
      retirementMonthlyExpenses: 8_000,
      investmentReturnPct: 2,
      inflationPct: 2,
    });

    const result = projectInheritablePension(profile);

    expect(result.hasAccounts).toBe(false);
    expect(result.points.every((p) => p.total === 0)).toBe(true);
    expect(result.milestones.atRetirement.total).toBe(0);
    expect(result.milestones.atHorizon.total).toBe(0);
  });

  it("tracks Study Fund liquidity by age and shows how bridge spending draws it down vs preserving it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1));

    // Study fund opened 2024-01-01 becomes liquid in 2030 (age 59 for a 55-year-old in 2026).
    const base = {
      age: 55,
      retirementAge: 58,
      pensionBalances: [300_000, 600_000],
      pensionAccountOverrides: [
        {
          productCategory: "studyFund" as const,
          joinDate: "2024-01-01",
          liquidityDate: "2030-01-01",
        },
        {
          productCategory: "comprehensivePension" as const,
          annuityParameters: {
            hasGuaranteedFactor: false,
            conversionFactor: 200,
            estimatedMonthlyAnnuity: null,
            annuityTaxType: null,
            guaranteedPaymentMonths: null,
          },
        },
      ],
      otherAssets: 600_000,
      retirementMonthlyExpenses: 10_000,
      investmentReturnPct: 2,
      inflationPct: 2,
    };

    const studyFirst = projectInheritablePension(
      buildTestProfile({ ...base, withdrawalStrategy: "lowestTaxFirst" }),
    );
    const investmentsFirst = projectInheritablePension(
      buildTestProfile({ ...base, withdrawalStrategy: "taxableFirst" }),
    );

    // At age 58 (2029, before 2030 liquidity), the Study Fund is still locked.
    const at58 = pointAt(investmentsFirst.points, 58);
    expect(at58?.liquidCapital).toBe(0);
    expect(at58?.lockedCapital).toBeCloseTo(900_000, -2);

    // At age 60 (after 2030 liquidity), Study Fund is liquid.
    // Under taxableFirst, otherAssets fund the bridge so the Study Fund stays intact;
    // under lowestTaxFirst, the tax-exempt Study Fund is drawn down first.
    const at60InvestmentsFirst = pointAt(investmentsFirst.points, 60);
    const at60StudyFirst = pointAt(studyFirst.points, 60);
    expect(at60InvestmentsFirst?.liquidCapital).toBeCloseTo(300_000, -2);
    expect(at60StudyFirst!.liquidCapital).toBeLessThan(at60InvestmentsFirst!.liquidCapital - 50_000);

    // After pension conversion (age 68), only the Study Fund remains inheritable; investments are excluded.
    const at68InvestmentsFirst = pointAt(investmentsFirst.points, 68);
    expect(at68InvestmentsFirst?.lockedCapital).toBe(0);
    expect(at68InvestmentsFirst?.guaranteedAnnuity).toBe(0);
    expect(at68InvestmentsFirst?.total).toBeLessThanOrEqual(300_001);
  });

  it("drops annuity balance to zero at conversion without a guarantee, and tapers linearly with guaranteed months", () => {
    const base = {
      age: 65,
      retirementAge: 67,
      pensionBalances: [1_200_000],
      retirementMonthlyExpenses: 0,
      investmentReturnPct: 2,
      inflationPct: 2,
    };

    const withoutGuarantee = projectInheritablePension(
      buildTestProfile({
        ...base,
        pensionAccountOverrides: [
          {
            productCategory: "comprehensivePension",
            annuityParameters: {
              hasGuaranteedFactor: false,
              conversionFactor: 200,
              estimatedMonthlyAnnuity: null,
              annuityTaxType: null,
              guaranteedPaymentMonths: null,
            },
          },
        ],
      }),
    );

    const with240Months = projectInheritablePension(
      buildTestProfile({
        ...base,
        pensionAccountOverrides: [
          {
            productCategory: "comprehensivePension",
            annuityParameters: {
              hasGuaranteedFactor: false,
              conversionFactor: 200,
              estimatedMonthlyAnnuity: null,
              annuityTaxType: null,
              guaranteedPaymentMonths: 240,
            },
          },
        ],
      }),
    );

    // Before annuity starts (age 66), full balance is locked/pre-annuity.
    expect(pointAt(withoutGuarantee.points, 66)?.lockedCapital).toBeCloseTo(1_200_000, -2);
    expect(pointAt(with240Months.points, 66)?.lockedCapital).toBeCloseTo(1_200_000, -2);

    // At age 67 (annuity starts: 1,200,000 / 200 = 6,000/month):
    // without guarantee -> 0 (visible drop at 67); with 240 months -> 240 * 6,000 = 1,440,000 (no drop).
    expect(inheritableAtAge(withoutGuarantee.points, 67)).toBe(0);
    expect(withoutGuarantee.annuityDropAge).toBe(67);
    expect(with240Months.hasGuaranteedAnnuity).toBe(true);
    expect(with240Months.annuityDropAge).toBeNull();
    expect(pointAt(with240Months.points, 67)?.guaranteedAnnuity).toBeCloseTo(1_440_000, -2);

    // 10 years into annuity (age 77): 120 months remaining -> 720,000.
    expect(pointAt(with240Months.points, 77)?.guaranteedAnnuity).toBeCloseTo(720_000, -2);

    // After 20 years (age 87): 0 months remaining -> 0.
    expect(pointAt(with240Months.points, 87)?.guaranteedAnnuity).toBe(0);
  });

  it("auto-excludes budgetary pensions and supports Option 3 modes (full, partial, none, and capping)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1));

    const profile = buildTestProfile({
      age: 60,
      retirementAge: 62,
      pensionBalances: [400_000, 500_000, 200_000, 100_000, 300_000],
      pensionAccountOverrides: [
        // Budgetary pension in auto mode -> excluded (0)
        {
          productCategory: "oldPensionFund",
          legacyPolicyModel: "budgetary",
          inheritable: { mode: "auto", amount: null },
        },
        // Partial mode: 200,000 of 500,000 = 40% share
        {
          productCategory: "studyFund",
          joinDate: "2015-01-01",
          inheritable: { mode: "partial", amount: 200_000 },
        },
        // Partial mode above balance -> capped at 100% (200,000)
        {
          productCategory: "studyFund",
          joinDate: "2015-01-01",
          inheritable: { mode: "partial", amount: 999_999 },
        },
        // Explicitly excluded -> 0
        {
          productCategory: "studyFund",
          joinDate: "2015-01-01",
          inheritable: { mode: "none", amount: null },
        },
        // Full override on budgetary -> counted
        {
          productCategory: "studyFund",
          legacyPolicyModel: "budgetary",
          joinDate: "2015-01-01",
          inheritable: { mode: "full", amount: null },
        },
      ],
      retirementMonthlyExpenses: 0,
      investmentReturnPct: 2,
      inflationPct: 2,
    });

    const result = projectInheritablePension(profile);
    const at60 = pointAt(result.points, 60);

    // 0 (budgetary auto) + 200k (40% of 500k) + 200k (capped) + 0 (none) + 300k (full) = 700,000
    expect(at60?.liquidCapital).toBeCloseTo(700_000, -2);
    expect(at60?.total).toBeCloseTo(700_000, -2);
  });

  it("scales a partial inheritable share proportionally with real investment growth", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1));

    const profile = buildTestProfile({
      age: 60,
      retirementAge: 65,
      pensionBalances: [400_000],
      pensionAccountOverrides: [
        {
          productCategory: "studyFund",
          joinDate: "2015-01-01",
          inheritable: { mode: "partial", amount: 100_000 }, // 25% share
        },
      ],
      retirementMonthlyExpenses: 0,
      investmentReturnPct: 6,
      inflationPct: 2,
    });

    // Sustainable path starts drawing at 65; check pure real growth through age 64 (4 years of ~3.92%/yr).
    const result = projectInheritablePension(profile, "sustainable");
    const at60 = inheritableAtAge(result.points, 60)!;
    const at64 = inheritableAtAge(result.points, 64)!;

    expect(at60).toBeCloseTo(100_000, -2);
    expect(at64).toBeGreaterThan(at60 * 1.15);
  });

  it("respects each spouse's own age for liquidity and annuity conversion", () => {
    // Primary is 62, spouse is 57 (5 years younger).
    // Spouse's provident fund unlocks at spouse age 60 -> primary age 65.
    const profile = buildTestProfile({
      age: 62,
      retirementAge: 62,
      maritalStatus: "married",
      spouse: { age: 57, retirementAge: 62, gender: "female" },
      pensionBalances: [200_000],
      pensionAccountOverrides: [
        {
          owner: "spouse",
          productCategory: "providentFund",
        },
      ],
      retirementMonthlyExpenses: 0,
      investmentReturnPct: 2,
      inflationPct: 2,
    });

    const result = projectInheritablePension(profile);
    // At primary age 64, spouse is 59 -> locked.
    expect(pointAt(result.points, 64)?.lockedCapital).toBeCloseTo(200_000, -2);
    expect(pointAt(result.points, 64)?.liquidCapital).toBe(0);
    // At primary age 65, spouse is 60 -> unlocked.
    expect(pointAt(result.points, 65)?.liquidCapital).toBeCloseTo(200_000, -2);
    expect(pointAt(result.points, 65)?.lockedCapital).toBe(0);
  });

  it("wires planned and sustainable inheritable projections into What-If outcomes and milestones", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1));

    const profile = buildTestProfile({
      age: 55,
      retirementAge: 60,
      pensionBalances: [300_000, 900_000],
      pensionAccountOverrides: [
        { productCategory: "studyFund", joinDate: "2015-01-01" },
        {
          productCategory: "comprehensivePension",
          annuityParameters: {
            hasGuaranteedFactor: false,
            conversionFactor: 200,
            estimatedMonthlyAnnuity: null,
            annuityTaxType: null,
            guaranteedPaymentMonths: null,
          },
        },
      ],
      otherAssets: 500_000,
      retirementMonthlyExpenses: 8_000,
      investmentReturnPct: 4,
      inflationPct: 2,
    });

    const plan = evaluateWhatIf(profile);
    const delayedProfile = applyWhatIf(profile, { ...baselineWhatIf(profile), pensionStartAge: 67 });
    const delayedPension = evaluateWhatIf(delayedProfile);

    const planned = inheritableByBasis(plan, "planned");
    const sustainable = inheritableByBasis(plan, "sustainable");
    const delayed = inheritableByBasis(delayedPension, "planned");

    expect(planned.hasAccounts).toBe(true);
    expect(sustainable.hasAccounts).toBe(true);
    // When annuity starts at 67 (between retirement 60 and horizon 90), checkpoint is pensionStart at 67.
    expect(delayed.milestones.checkpoint?.kind).toBe("pensionStart");
    expect(delayed.milestones.checkpoint?.age).toBe(67);
    // Delaying pension leaves the pre-annuity pension balance inheritable at age 65.
    expect(inheritableAtAge(delayed.points, 65)!).toBeGreaterThan(
      inheritableAtAge(planned.points, 65)!,
    );
  });

  it("groups each bucket's breakdown by account type and owner with exact bucket totals", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1));

    const profile = buildTestProfile({
      age: 56,
      retirementAge: 67,
      maritalStatus: "married",
      spouse: { age: 54, retirementAge: 65, gender: "female" },
      pensionBalances: [400_000, 250_000, 350_000, 2_000_000, 1_500_000],
      pensionAccountOverrides: [
        { owner: "self", productCategory: "studyFund", joinDate: "2015-01-01" },
        { owner: "self", productCategory: "studyFund", joinDate: "2016-01-01" },
        { owner: "spouse", productCategory: "studyFund", joinDate: "2015-01-01" },
        {
          owner: "self",
          productCategory: "comprehensivePension",
          annuityParameters: {
            hasGuaranteedFactor: false,
            conversionFactor: 200,
            estimatedMonthlyAnnuity: null,
            annuityTaxType: null,
            guaranteedPaymentMonths: 120,
          },
        },
        { owner: "spouse", productCategory: "managersInsurance" },
      ],
      retirementMonthlyExpenses: 0,
      investmentReturnPct: 2,
      inflationPct: 2,
    });

    const result = projectInheritablePension(profile);
    expect(result.isCouple).toBe(true);

    // At age 56 (before retirement): own two study funds are aggregated into one item.
    const at56 = pointAt(result.points, 56)!;
    const liquid56 = at56.breakdown!.filter((item) => item.bucket === "liquidCapital");
    const locked56 = at56.breakdown!.filter((item) => item.bucket === "lockedCapital");
    expect(liquid56).toEqual([
      { bucket: "liquidCapital", owner: "self", productCategory: "studyFund", amount: 650_000 },
      { bucket: "liquidCapital", owner: "spouse", productCategory: "studyFund", amount: 350_000 },
    ]);
    expect(locked56).toEqual([
      {
        bucket: "lockedCapital",
        owner: "self",
        productCategory: "comprehensivePension",
        amount: 2_000_000,
      },
      {
        bucket: "lockedCapital",
        owner: "spouse",
        productCategory: "managersInsurance",
        amount: 1_500_000,
      },
    ]);

    // At age 67, primary's comprehensive pension converts with 120 guaranteed months.
    const at67 = pointAt(result.points, 67)!;
    const guaranteed67 = at67.breakdown!.filter((item) => item.bucket === "guaranteedAnnuity");
    expect(guaranteed67).toEqual([
      {
        bucket: "guaranteedAnnuity",
        owner: "self",
        productCategory: "comprehensivePension",
        amount: at67.guaranteedAnnuity,
      },
    ]);

    // Rounding invariant: every year's breakdown sums exactly to each bucket and the total.
    for (const point of result.points) {
      const items = point.breakdown ?? [];
      const sumBucket = (bucket: "liquidCapital" | "lockedCapital" | "guaranteedAnnuity") =>
        items.filter((item) => item.bucket === bucket).reduce((sum, item) => sum + item.amount, 0);
      expect(sumBucket("liquidCapital")).toBe(point.liquidCapital);
      expect(sumBucket("lockedCapital")).toBe(point.lockedCapital);
      expect(sumBucket("guaranteedAnnuity")).toBe(point.guaranteedAnnuity);
      expect(items.reduce((sum, item) => sum + item.amount, 0)).toBe(point.total);
    }
  });
});

describe("normalizeProfile — inheritable backwards compatibility", () => {
  it("defaults missing inheritable settings to auto and clears amount outside partial mode", () => {
    const legacyAccount = { ...createEmptyPensionAccount(), id: "legacy-1", totalAccumulatedBalance: 100_000 };
    delete (legacyAccount as Partial<typeof legacyAccount>).inheritable;

    const nonPartialWithAmount = {
      ...createEmptyPensionAccount(),
      id: "full-1",
      totalAccumulatedBalance: 100_000,
      inheritable: { mode: "full" as const, amount: 50_000 },
    };

    const normalized = normalizeProfile({
      ...EMPTY_PROFILE,
      pensionSavings: {
        accounts: [legacyAccount, nonPartialWithAmount],
        reports: [],
        otherAssets: null,
      },
    });

    expect(normalized.pensionSavings.accounts[0].inheritable).toEqual({ mode: "auto", amount: null });
    expect(normalized.pensionSavings.accounts[1].inheritable).toEqual({ mode: "full", amount: null });
  });
});
