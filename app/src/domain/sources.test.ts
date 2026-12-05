import { describe, expect, it } from "vitest";

import type { PensionAccount, TaxTrack } from "../types";
import { buildTestProfile } from "../test/domainFixtures";
import { selfProfileView, spouseProfileView } from "./household";
import {
  BANK_DEPOSITS_SOURCE_ID,
  OTHER_INVESTMENTS_SOURCE_ID,
  accountUnlockAge,
  buildSources,
  countUncategorizedAccounts,
  employerStockRoute,
  isFlexiblePayoutAccount,
  lacksAnnuityInputs,
  sourceKindForCategory,
} from "./sources";
import { projectBalanceAtAge } from "./netWorth";

const zeroReal = { investmentReturnPct: 4, inflationPct: 4 };

/** An ISO date `years` from now (negative = in the past). */
const isoDateInYears = (years: number) =>
  new Date(Date.now() + years * 365.25 * 24 * 3600 * 1000).toISOString().slice(0, 10);

const accountWith = (overrides: Partial<PensionAccount>) =>
  buildTestProfile({ age: 45, pensionBalances: [100_000], pensionAccountOverrides: [overrides] })
    .pensionSavings.accounts[0];

describe("sourceKindForCategory", () => {
  it("maps product categories to the kind of source they are", () => {
    expect(sourceKindForCategory("comprehensivePension")).toBe("pensionFund");
    expect(sourceKindForCategory("generalPension")).toBe("pensionFund");
    expect(sourceKindForCategory("managersInsurance")).toBe("managersInsurance");
    expect(sourceKindForCategory("providentFund")).toBe("providentFund");
    expect(sourceKindForCategory("investmentProvidentFund")).toBe("providentFund");
    expect(sourceKindForCategory("iraProvidentFund")).toBe("providentFund");
    expect(sourceKindForCategory("studyFund")).toBe("studyFund");
  });

  it("treats an uncategorized account as a pension fund", () => {
    expect(sourceKindForCategory(null)).toBe("pensionFund");
  });
});

describe("accountUnlockAge", () => {
  it("locks pension, managers insurance and provident funds until 60", () => {
    for (const productCategory of [
      "comprehensivePension",
      "generalPension",
      "managersInsurance",
      "providentFund",
      "iraProvidentFund",
    ] as const) {
      expect(accountUnlockAge(accountWith({ productCategory }), 45)).toBe(60);
    }
  });

  it("leaves an investment provident fund and uncategorized accounts always accessible", () => {
    expect(accountUnlockAge(accountWith({ productCategory: "investmentProvidentFund" }), 45)).toBe(0);
    expect(accountUnlockAge(accountWith({ productCategory: null }), 45)).toBe(0);
  });

  describe("study fund", () => {
    it("unlocks on the liquidity date", () => {
      const account = accountWith({
        productCategory: "studyFund",
        liquidityDate: isoDateInYears(3),
      });
      expect(accountUnlockAge(account, 45)).toBeCloseTo(48, 1);
    });

    it("is accessible once the liquidity date has passed", () => {
      const account = accountWith({
        productCategory: "studyFund",
        liquidityDate: isoDateInYears(-2),
      });
      expect(accountUnlockAge(account, 45)).toBe(45);
    });

    it("falls back to six years after joining when there is no liquidity date", () => {
      const account = accountWith({ productCategory: "studyFund", joinDate: isoDateInYears(-4) });
      expect(accountUnlockAge(account, 45)).toBeCloseTo(47, 1);
    });

    it("is treated as accessible when no date is known", () => {
      expect(accountUnlockAge(accountWith({ productCategory: "studyFund" }), 45)).toBe(0);
    });
  });
});

describe("buildSources", () => {
  it("has one source per account plus the other-investments bucket", () => {
    const profile = buildTestProfile({
      age: 50,
      pensionBalances: [100_000, 50_000],
      pensionAccountOverrides: [
        { productCategory: "comprehensivePension" },
        { productCategory: "studyFund" },
      ],
      otherAssets: 30_000,
      equity: [{ quantity: 10, priceUSD: 100 }],
      ...zeroReal,
    });
    const sources = buildSources(profile, 60);
    expect(sources.map((source) => source.kind)).toEqual([
      "pensionFund",
      "studyFund",
      "otherInvestments",
    ]);
    // 30,000 other assets + 10 * $100 * 3.7 (fallback rate) of equity.
    expect(sources[2].balance).toBeCloseTo(33_700, 6);
    expect(sources[2].unlockAge).toBe(0);
  });

  it("adds up to the projected balance at retirement, contributions included", () => {
    const profile = buildTestProfile({
      age: 40,
      monthlyGrossSalary: 12_000,
      pensionBalances: [200_000, 80_000],
      pensionAccountOverrides: [
        {
          productCategory: "comprehensivePension",
          accountStatus: "activeContributing",
          contributions: { employeeRatePercent: 6, employerRatePercent: 6.5, severanceRatePercent: 6 },
        },
        {
          productCategory: "studyFund",
          accountStatus: "activeContributing",
          contributions: { employeeRatePercent: 2.5, employerRatePercent: 7.5, severanceRatePercent: 0 },
        },
      ],
      otherAssets: 50_000,
      investmentReturnPct: 6,
      inflationPct: 2.5,
    });
    const total = buildSources(profile, 62).reduce((sum, s) => sum + s.valueAtRetirement, 0);
    expect(total).toBeCloseTo(projectBalanceAtAge(profile, 62), 6);
  });

  it("keeps bank deposits in a source of their own that still counts in the projected balance", () => {
    const profile = buildTestProfile({
      age: 40,
      otherAssets: 30_000,
      bankDeposits: [{ amount: 100_000 }, { amount: 20_000 }],
      investmentReturnPct: 6,
      inflationPct: 2.5,
    });
    const sources = buildSources(profile, 60);
    const bucket = sources.find(({ id }) => id === OTHER_INVESTMENTS_SOURCE_ID);
    const deposits = sources.find(({ id }) => id === BANK_DEPOSITS_SOURCE_ID);
    expect(bucket?.balance).toBeCloseTo(30_000, 6);
    expect(bucket?.costBasis).toBeCloseTo(30_000, 6);
    expect(deposits?.kind).toBe("otherInvestments");
    expect(deposits?.taxTreatment).toBe("capitalGains");
    expect(deposits?.balance).toBeCloseTo(120_000, 6);
    expect(deposits?.costBasis).toBeCloseTo(120_000, 6);
    const total = sources.reduce((sum, s) => sum + s.valueAtRetirement, 0);
    expect(total).toBeCloseTo(projectBalanceAtAge(profile, 60), 6);
  });

  it("grows the bank deposits at their own real return, and the rest at the plan's", () => {
    const profile = buildTestProfile({
      age: 40,
      otherAssets: 30_000,
      bankDeposits: [
        { amount: 100_000, annualInterestRatePercent: 4, cpiLinked: true },
        { amount: 100_000, annualInterestRatePercent: 5 },
      ],
      investmentReturnPct: 6,
      inflationPct: 2.5,
    });
    const sources = buildSources(profile, 60);
    const bucket = sources.find(({ id }) => id === OTHER_INVESTMENTS_SOURCE_ID)!;
    const deposits = sources.find(({ id }) => id === BANK_DEPOSITS_SOURCE_ID)!;
    const planRate = 1.06 / 1.025 - 1;
    const depositRate = (0.04 + (1.05 / 1.025 - 1)) / 2;
    expect(bucket.realReturn).toBeCloseTo(planRate, 12);
    expect(deposits.realReturn).toBeCloseTo(depositRate, 12);
    expect(deposits.valueAtRetirement).toBeCloseTo(200_000 * Math.pow(1 + depositRate, 20), 4);
    expect(bucket.valueAtRetirement).toBeCloseTo(30_000 * Math.pow(1 + planRate, 20), 4);
    const total = sources.reduce((sum, s) => sum + s.valueAtRetirement, 0);
    expect(total).toBeCloseTo(projectBalanceAtAge(profile, 60), 6);
  });

  it("grows bank deposits with no rate entered at the plan's return, like every other source", () => {
    const profile = buildTestProfile({
      age: 40,
      bankDeposits: [{ amount: 100_000 }],
      investmentReturnPct: 6,
      inflationPct: 2.5,
    });
    const deposits = buildSources(profile, 60).find(({ id }) => id === BANK_DEPOSITS_SOURCE_ID)!;
    expect(deposits.realReturn).toBe(1.06 / 1.025 - 1);
  });

  it("adds no bank deposits source when there are no deposits", () => {
    const profile = buildTestProfile({ age: 40, otherAssets: 30_000 });
    expect(buildSources(profile, 60).some(({ id }) => id === BANK_DEPOSITS_SOURCE_ID)).toBe(false);
  });

  it("keeps the primary user's bank deposits out of the spouse's view", () => {
    const profile = buildTestProfile({ age: 40, bankDeposits: [{ amount: 100_000 }] });
    expect(spouseProfileView(profile).bankDeposits).toEqual([]);
    expect(selfProfileView(profile).bankDeposits).toHaveLength(1);
  });

  describe("annuities", () => {
    const managersInsurance = (
      overrides: Partial<PensionAccount>,
      age = 55,
      retirementAge = 55,
    ) =>
      buildSources(
        buildTestProfile({
          age,
          retirementAge,
          pensionBalances: [1_000_000],
          pensionAccountOverrides: [{ productCategory: "managersInsurance", ...overrides }],
          ...zeroReal,
        }),
        retirementAge,
      )[0];

    it("is none unless the user gave a guaranteed factor or an estimated annuity", () => {
      expect(managersInsurance({}).annuity).toBeNull();
    });

    it("converts the balance at the start age using the guaranteed factor", () => {
      const source = managersInsurance({
        annuityParameters: {
          hasGuaranteedFactor: true,
          conversionFactor: 200,
          estimatedMonthlyAnnuity: null,
          annuityTaxType: null,
          guaranteedPaymentMonths: null,
        },
      });
      // Retiring at 55 but the policy opens at 60; 0% real return so the balance is unchanged.
      expect(source.annuity).toEqual({ monthly: 5000, startAge: 60, origin: "factor" });
    });

    it("ignores a conversion factor that is not guaranteed", () => {
      const source = managersInsurance({
        annuityParameters: {
          hasGuaranteedFactor: false,
          conversionFactor: 200,
          estimatedMonthlyAnnuity: null,
          annuityTaxType: null,
          guaranteedPaymentMonths: null,
        },
      });
      expect(source.annuity).toBeNull();
    });

    it("uses a pension fund's conversion factor even when it is not marked guaranteed", () => {
      const source = managersInsurance({
        productCategory: "comprehensivePension",
        annuityParameters: {
          hasGuaranteedFactor: false,
          conversionFactor: 200,
          estimatedMonthlyAnnuity: null,
          annuityTaxType: null,
          guaranteedPaymentMonths: null,
        },
      });
      expect(source.annuity).toEqual({ monthly: 5000, startAge: 60, origin: "factor" });
    });

    it("prefers the user's own estimate over the factor", () => {
      const source = managersInsurance({
        annuityParameters: {
          hasGuaranteedFactor: true,
          conversionFactor: 200,
          estimatedMonthlyAnnuity: 4200,
          annuityTaxType: null,
          guaranteedPaymentMonths: null,
        },
      });
      expect(source.annuity).toEqual({ monthly: 4200, startAge: 60, origin: "override" });
    });

    it("starts at retirement when the account already pays an annuity", () => {
      const source = managersInsurance({
        accountStatus: "payingAnnuity",
        annuityParameters: {
          hasGuaranteedFactor: false,
          conversionFactor: null,
          estimatedMonthlyAnnuity: 4200,
          annuityTaxType: null,
          guaranteedPaymentMonths: null,
        },
      });
      expect(source.annuity).toEqual({ monthly: 4200, startAge: 55, origin: "override" });
    });

    describe("a chosen pension start age", () => {
      const factor200 = {
        hasGuaranteedFactor: true,
        conversionFactor: 200,
        estimatedMonthlyAnnuity: null,
        annuityTaxType: null,
        guaranteedPaymentMonths: null,
      };
      const withStart = (
        chosen: number | null,
        overrides: Partial<PensionAccount> = { annuityParameters: factor200 },
        investmentReturnPct = 4,
      ) => {
        const profile = buildTestProfile({
          age: 55,
          retirementAge: 55,
          pensionBalances: [1_000_000],
          pensionAccountOverrides: [{ productCategory: "managersInsurance", ...overrides }],
          investmentReturnPct,
          inflationPct: 0,
        });
        return buildSources({ ...profile, personal: { ...profile.personal, pensionStartAge: chosen } }, 55)[0];
      };

      it("delays the annuity and lets the balance keep growing until then", () => {
        const early = withStart(null, undefined, 5);
        const later = withStart(65, undefined, 5);
        expect(early.annuity?.startAge).toBe(60);
        expect(later.annuity?.startAge).toBe(65);
        expect(later.annuity!.monthly / early.annuity!.monthly).toBeCloseTo(1.05 ** 5, 6);
      });

      it("never starts before the account unlocks or the person retires", () => {
        expect(withStart(57).annuity?.startAge).toBe(60);
        expect(withStart(60).annuity).toEqual(withStart(null).annuity);
      });

      it("uses a typed estimate as it is, at the chosen age", () => {
        const source = withStart(65, { annuityParameters: { ...factor200, estimatedMonthlyAnnuity: 4200 } });
        expect(source.annuity).toEqual({ monthly: 4200, startAge: 65, origin: "override" });
      });

      it("leaves an account that already pays unchanged", () => {
        const paying = { accountStatus: "payingAnnuity" as const, annuityParameters: factor200 };
        expect(withStart(65, paying).annuity).toEqual(withStart(null, paying).annuity);
        expect(withStart(65, paying).annuity?.startAge).toBe(55);
      });
    });

    it("never annuitizes a study fund", () => {
      const source = managersInsurance({
        productCategory: "studyFund",
        annuityParameters: {
          hasGuaranteedFactor: true,
          conversionFactor: 200,
          estimatedMonthlyAnnuity: 4200,
          annuityTaxType: null,
          guaranteedPaymentMonths: null,
        },
      });
      expect(source.annuity).toBeNull();
    });
  });

  describe("investment provident fund taken as an annuity (rule U)", () => {
    const factor200 = {
      hasGuaranteedFactor: false,
      conversionFactor: 200,
      estimatedMonthlyAnnuity: null,
      annuityTaxType: null,
      guaranteedPaymentMonths: null,
    };
    const gemel = (overrides: Partial<PensionAccount>, age = 45, retirementAge = 55) =>
      buildSources(
        buildTestProfile({
          age,
          retirementAge,
          pensionBalances: [1_000_000],
          pensionAccountOverrides: [
            { productCategory: "investmentProvidentFund", lifeAnnuityFrom60: true, ...overrides },
          ],
          ...zeroReal,
        }),
        retirementAge,
      )[0];

    it("stays a lump sum unless the owner chose the annuity", () => {
      expect(gemel({ lifeAnnuityFrom60: false, annuityParameters: factor200 }).annuity).toBeNull();
    });

    it("converts the balance at 60 with the entered factor, even when retiring earlier", () => {
      // The factor is the paying fund's, so it counts without the guaranteed tick.
      expect(gemel({ annuityParameters: factor200 }).annuity).toEqual({
        monthly: 5000,
        startAge: 60,
        origin: "factor",
      });
    });

    it("starts at the retirement age when that is later than 60", () => {
      expect(gemel({ annuityParameters: factor200 }, 50, 64).annuity).toEqual({
        monthly: 5000,
        startAge: 64,
        origin: "factor",
      });
    });

    it("prefers the user's own estimate over the factor", () => {
      const source = gemel({ annuityParameters: { ...factor200, estimatedMonthlyAnnuity: 4200 } });
      expect(source.annuity).toEqual({ monthly: 4200, startAge: 60, origin: "override" });
    });

    it("models no annuity without a factor or an estimate", () => {
      expect(gemel({}).annuity).toBeNull();
    });

    it("never starts before 60, even for an account marked as already paying", () => {
      const source = gemel({ accountStatus: "payingAnnuity", annuityParameters: factor200 });
      expect(source.annuity?.startAge).toBe(60);
    });

    it("keeps the fund's capital-gains treatment and always-open unlock age", () => {
      const source = gemel({ annuityParameters: factor200 });
      expect(source.taxTreatment).toBe("capitalGains");
      expect(source.unlockAge).toBe(0);
    });

    it("is ignored for every other product category", () => {
      for (const productCategory of ["providentFund", "iraProvidentFund", "studyFund"] as const) {
        expect(gemel({ productCategory, annuityParameters: factor200 }).annuity).toBeNull();
      }
    });
  });

  describe("tax treatment", () => {
    const treatmentOf = (productCategory: PensionAccount["productCategory"]) =>
      buildSources(
        buildTestProfile({
          age: 50,
          pensionBalances: [100_000],
          pensionAccountOverrides: [{ productCategory }],
          ...zeroReal,
        }),
        60,
      )[0].taxTreatment;

    it("taxes an investment provident fund on its gain and a study fund not at all", () => {
      expect(treatmentOf("investmentProvidentFund")).toBe("capitalGains");
      expect(treatmentOf("studyFund")).toBe("exempt");
    });

    it("taxes every other account, and an uncategorized one, as a pension", () => {
      for (const category of [
        "comprehensivePension",
        "generalPension",
        "managersInsurance",
        "providentFund",
        "iraProvidentFund",
        null,
      ] as const) {
        expect(treatmentOf(category)).toBe("pension");
      }
    });

    it("starts an account's cost basis at its balance, at the statutory capital gains rate", () => {
      const [source] = buildSources(
        buildTestProfile({
          age: 50,
          pensionBalances: [100_000],
          pensionAccountOverrides: [{ productCategory: "investmentProvidentFund" }],
          ...zeroReal,
        }),
        60,
      );
      expect(source.costBasis).toBe(100_000);
      expect(source.capitalGainsTaxRate).toBe(0.25);
    });

    it("gives other investments a cost basis below their value by the declared gains", () => {
      const sources = buildSources(
        buildTestProfile({
          age: 50,
          otherAssets: 100_000,
          equity: [{ quantity: 100, priceUSD: 100, unrealizedCapitalGainUSD: 4_000 }],
          ...zeroReal,
        }),
        60,
      );
      const other = sources[0];
      expect(other.kind).toBe("otherInvestments");
      expect(other.taxTreatment).toBe("capitalGains");
      // 100,000 + 100 * $100 * 3.7 = 137,000, of which $4,000 * 3.7 = 14,800 is gain.
      expect(other.balance).toBeCloseTo(137_000, 6);
      expect(other.costBasis).toBeCloseTo(122_200, 6);
    });

    it("never lets a declared gain exceed the holding's value", () => {
      const [other] = buildSources(
        buildTestProfile({
          age: 50,
          equity: [{ quantity: 10, priceUSD: 100, unrealizedCapitalGainUSD: 50_000 }],
          ...zeroReal,
        }),
        60,
      );
      expect(other.costBasis).toBe(0);
    });

    describe("with purchase lots", () => {
      const withLots = (
        lots: { quantity: number; priceUSD: number; usdToIlsRate?: number }[],
        extra: {
          category?: "personalBrokeragePurchase" | "employerEsppDiscount";
          unrealizedCapitalGainUSD?: number;
          entry?: { date?: string; priceUSD?: number; usdToIlsRate?: number };
        } = {},
      ) =>
        buildSources(
          buildTestProfile({
            age: 50,
            usdToIlsRate: { rate: 3 },
            equity: [
              {
                quantity: 1,
                priceUSD: 200,
                category: extra.category ?? "personalBrokeragePurchase",
                unrealizedCapitalGainUSD: extra.unrealizedCapitalGainUSD,
                entry: extra.entry,
                purchaseLots: lots,
              },
            ],
            ...zeroReal,
          }),
          60,
        )[0];

      it("taxes the lower of the shekel and the dollar gain: $100 bought at 5.00, $200 now at 3.00", () => {
        const other = withLots([{ quantity: 1, priceUSD: 100, usdToIlsRate: 5 }]);
        // Worth 600; the taxable gain is 100, so 500 is basis.
        expect(other.balance).toBeCloseTo(600, 6);
        expect(other.costBasis).toBeCloseTo(500, 6);
      });

      it("gives the same basis as the old dollar gain when a lot has no rate", () => {
        const other = withLots([{ quantity: 1, priceUSD: 120 }]);
        expect(other.costBasis).toBeCloseTo(120 * 3, 6);
      });

      it("lets lots replace the entered unrealized gain", () => {
        const other = withLots([{ quantity: 1, priceUSD: 100, usdToIlsRate: 5 }], { unrealizedCapitalGainUSD: 100 });
        expect(other.costBasis).toBeCloseTo(500, 6);
      });

      it("works for an ESPP holding, which had no taxable gain before", () => {
        const plain = withLots([], { category: "employerEsppDiscount" });
        expect(plain.costBasis).toBeCloseTo(600, 6);
        const other = withLots([{ quantity: 1, priceUSD: 100 }], { category: "employerEsppDiscount" });
        expect(other.costBasis).toBeCloseTo(300, 6);
      });

      it("leaves a holding without a usable lot on its entered unrealized gain", () => {
        const other = withLots([{ quantity: 0, priceUSD: 100 }], { unrealizedCapitalGainUSD: 40 });
        expect(other.costBasis).toBeCloseTo(600 - 40 * 3, 6);
      });

      describe("when none is entered, the purchase date and price entered with the holding", () => {
        it("count as one lot, so a private holding's gain is taxed", () => {
          const other = withLots([], { entry: { date: "2019-06-15", priceUSD: 120 } });
          // $200 now against $120 paid: an $80 gain at 3.00; the rest, $120 * 3, is basis.
          expect(other.balance).toBeCloseTo(600, 6);
          expect(other.costBasis).toBeCloseTo(360, 6);
        });

        it("use the dollar rate of the purchase day", () => {
          const other = withLots([], { entry: { priceUSD: 100, usdToIlsRate: 5 } });
          expect(other.costBasis).toBeCloseTo(500, 6);
        });

        it("work for an ESPP holding too, from the market price on the purchase day", () => {
          const other = withLots([], { category: "employerEsppDiscount", entry: { priceUSD: 100 } });
          expect(other.costBasis).toBeCloseTo(300, 6);
        });

        it("give way to a gain the user declared", () => {
          const other = withLots([], {
            entry: { priceUSD: 100, usdToIlsRate: 5 },
            unrealizedCapitalGainUSD: 40,
          });
          expect(other.costBasis).toBeCloseTo(600 - 40 * 3, 6);
        });

        it("give way to lots", () => {
          const other = withLots([{ quantity: 1, priceUSD: 150 }], { entry: { priceUSD: 100 } });
          expect(other.costBasis).toBeCloseTo(450, 6);
        });

        it("tax no gain when the price is missing", () => {
          const other = withLots([], { entry: { date: "2019-06-15" } });
          expect(other.costBasis).toBeCloseTo(600, 6);
        });
      });
    });

    it("blends the tax rate of each holding by its value", () => {
      const [other] = buildSources(
        buildTestProfile({
          age: 50,
          equity: [
            { quantity: 10, priceUSD: 100, capitalGainsTaxRatePercent: 15 },
            { quantity: 10, priceUSD: 100 },
          ],
          ...zeroReal,
        }),
        60,
      );
      // Equal values at 15% and the statutory 25%.
      expect(other.capitalGainsTaxRate).toBeCloseTo(0.2, 6);
    });
  });

  describe("employer-granted shares", () => {
    const capitalRoute: TaxTrack = "section102CapitalGainsTrustee";
    const sourcesFor = (
      employerGrant: NonNullable<Parameters<typeof buildTestProfile>[0]["equity"]>[number]["employerGrant"],
      extra: { otherAssets?: number; age?: number; rateAtGrant?: number } = {},
    ) =>
      buildSources(
        buildTestProfile({
          age: extra.age ?? 50,
          otherAssets: extra.otherAssets,
          equity: [
            {
              quantity: 100,
              priceUSD: 50,
              employerGrant,
              entry: extra.rateAtGrant ? { usdToIlsRate: extra.rateAtGrant } : undefined,
            },
          ],
          ...zeroReal,
        }),
        60,
      );

    it("puts Section 102 capital-route shares in their own source with the grant value as ordinary layer", () => {
      const sources = sourcesFor({ taxTrack: capitalRoute, grantPriceUSD: 20 }, { otherAssets: 10_000 });
      expect(sources.map((source) => source.id)).toEqual([
        "other-investments",
        "employer-stock-section-102",
      ]);
      const [other, shares] = sources;
      expect(other.balance).toBe(10_000);
      // 100 shares * $50 * 3.7 now, of which 100 * $20 * 3.7 was worth that at the grant.
      expect(shares.balance).toBeCloseTo(18_500, 6);
      expect(shares.ordinaryLayer).toBeCloseTo(7_400, 6);
      expect(shares.costBasis).toBe(0);
      expect(shares.taxTreatment).toBe("capitalGains");
      expect(shares.capitalGainsTaxRate).toBe(0.25);
      expect(shares.unlockAge).toBe(0);
    });

    it("takes a missing tax track as the Section 102 capital route", () => {
      const sources = sourcesFor({ grantPriceUSD: 20 });
      expect(sources.map((source) => source.id)).toContain("employer-stock-section-102");
    });

    it("never lets the grant value exceed the current value", () => {
      const shares = sourcesFor({ taxTrack: capitalRoute, grantPriceUSD: 80 })[1];
      expect(shares.ordinaryLayer).toBeCloseTo(shares.balance, 6);
    });

    it("counts a missing grant price as zero, so the whole value is a capital gain", () => {
      const shares = sourcesFor({ taxTrack: capitalRoute })[1];
      expect(shares.ordinaryLayer).toBe(0);
      expect(shares.costBasis).toBe(0);
    });

    describe("dollar rate at the grant", () => {
      it("prices the ordinary layer at the rate of the grant day and keeps the rise of the rate out of tax", () => {
        const shares = sourcesFor({ taxTrack: capitalRoute, grantPriceUSD: 20 }, { rateAtGrant: 3 })[1];
        expect(shares.balance).toBeCloseTo(18_500, 6);
        // 100 shares * $20 * 3.0 was the pay at the grant; the rise to 3.7 on the same $2,000 is exempt.
        expect(shares.ordinaryLayer).toBeCloseTo(6_000, 6);
        expect(shares.costBasis).toBeCloseTo(1_400, 6);
      });

      it("raises the ordinary layer and has no exempt part when the rate has fallen since the grant", () => {
        const shares = sourcesFor({ taxTrack: capitalRoute, grantPriceUSD: 20 }, { rateAtGrant: 4 })[1];
        expect(shares.ordinaryLayer).toBeCloseTo(8_000, 6);
        expect(shares.costBasis).toBe(0);
      });

      it("never lets the ordinary layer and the exempt part exceed the value", () => {
        const shares = sourcesFor({ taxTrack: capitalRoute, grantPriceUSD: 80 }, { rateAtGrant: 3 })[1];
        // $8,000 at 3.0 = 24,000 is worth more than the 18,500 now.
        expect(shares.ordinaryLayer).toBeCloseTo(18_500, 6);
        expect(shares.costBasis).toBe(0);
        const mostly = sourcesFor({ taxTrack: capitalRoute, grantPriceUSD: 45 }, { rateAtGrant: 3 })[1];
        expect(mostly.ordinaryLayer + mostly.costBasis).toBeLessThanOrEqual(mostly.balance + 1e-9);
      });

      it("leaves Section 3(i) shares and the ordinary-income route on the current rate", () => {
        const nonTrustee = sourcesFor({ taxTrack: "section3iNonTrustee", grantPriceUSD: 20 }, { rateAtGrant: 3 });
        expect(nonTrustee[0].costBasis).toBeCloseTo(7_400, 6);
        const ordinary = sourcesFor({ taxTrack: "section102OrdinaryIncomeTrustee", grantPriceUSD: 20 }, { rateAtGrant: 3 });
        expect(ordinary.find((source) => source.id === "employer-stock-ordinary-income")?.balance).toBeCloseTo(18_500, 6);
      });
    });

    it("taxes the ordinary-income route entirely as ordinary income", () => {
      const sources = sourcesFor({ taxTrack: "section102OrdinaryIncomeTrustee", grantPriceUSD: 20 });
      const shares = sources.find((source) => source.id === "employer-stock-ordinary-income");
      expect(shares?.taxTreatment).toBe("ordinaryIncome");
      expect(shares?.balance).toBeCloseTo(18_500, 6);
    });

    it("keeps Section 3(i) shares in the investments bucket with the grant value as cost basis", () => {
      const sources = sourcesFor({ taxTrack: "section3iNonTrustee", grantPriceUSD: 20 });
      expect(sources.map((source) => source.id)).toEqual(["other-investments"]);
      expect(sources[0].balance).toBeCloseTo(18_500, 6);
      expect(sources[0].costBasis).toBeCloseTo(7_400, 6);
    });

    it("leaves the total balance unchanged by how the shares are taxed", () => {
      const total = (employerGrant: Parameters<typeof sourcesFor>[0]) =>
        sourcesFor(employerGrant, { otherAssets: 10_000 }).reduce(
          (sum, source) => sum + source.valueAtRetirement,
          0,
        );
      const expected = 10_000 + 18_500;
      expect(total({ taxTrack: capitalRoute, grantPriceUSD: 20 })).toBeCloseTo(expected, 6);
      expect(total({ taxTrack: "section102OrdinaryIncomeTrustee" })).toBeCloseTo(expected, 6);
      expect(total({ taxTrack: "section3iNonTrustee" })).toBeCloseTo(expected, 6);
    });

    describe("vesting tranches", () => {
      // Retirement is ten years out, so a batch vested later than eight years from now is held under two years.
      const old = isoDateInYears(-3);
      const recent = isoDateInYears(9);
      const find = (sources: ReturnType<typeof sourcesFor>, id: string) =>
        sources.find((source) => source.id === id);

      it("routes every batch by the award's grant date, not by its own vesting date", () => {
        const batches = [
          { vestDate: old, quantity: 30 },
          { vestDate: recent, quantity: 40 },
        ];
        const longHeld = sourcesFor({
          taxTrack: capitalRoute,
          grantPriceUSD: 20,
          grantDate: old,
          vestingTranches: batches,
        });
        // The 24 months count from the grant, so even the batch vested nine years from now keeps the capital route.
        expect(find(longHeld, "employer-stock-ordinary-income")).toBeUndefined();
        const capital = find(longHeld, "employer-stock-section-102");
        expect(capital?.balance).toBeCloseTo(18_500, 6);
        expect(capital?.ordinaryLayer).toBeCloseTo(7_400, 6);

        // Granted nine years from now and sold in ten, the award has been held a year: every batch is a disqualifying disposal.
        const tooRecent = sourcesFor({
          taxTrack: capitalRoute,
          grantDate: recent,
          vestingTranches: batches,
        });
        expect(find(tooRecent, "employer-stock-ordinary-income")?.balance).toBeCloseTo(18_500, 6);
        expect(find(tooRecent, "employer-stock-section-102")).toBeUndefined();
      });

      it("applies the holding-period confirmation to every batch", () => {
        const sources = sourcesFor({
          taxTrack: capitalRoute,
          grantDate: recent,
          holdingPeriodMet: true,
          vestingTranches: [{ vestDate: old, quantity: 60 }],
        });
        expect(find(sources, "employer-stock-section-102")?.balance).toBeCloseTo(18_500, 6);
        expect(find(sources, "employer-stock-ordinary-income")).toBeUndefined();
      });

      it("scales batches that together exceed the quantity so the total stays put", () => {
        const sources = sourcesFor({
          taxTrack: capitalRoute,
          vestingTranches: [
            { vestDate: old, quantity: 150 },
            { vestDate: isoDateInYears(12), quantity: 50 },
          ],
        });
        // Scaled to 75 and 25 shares; the 25 vest after retirement and are lost.
        expect(find(sources, "employer-stock-section-102")?.balance).toBeCloseTo(13_875, 6);
        expect(find(sources, "employer-stock-ordinary-income")).toBeUndefined();
      });

      it("takes an undated batch as already vested and ignores one without a quantity", () => {
        const sources = sourcesFor({
          taxTrack: capitalRoute,
          vestingTranches: [{ quantity: 100 }, { vestDate: recent, quantity: 0 }],
        });
        expect(find(sources, "employer-stock-ordinary-income")).toBeUndefined();
        expect(find(sources, "employer-stock-section-102")?.balance).toBeCloseTo(18_500, 6);
      });

      it("drops a batch that vests after retirement, because unvested shares are lost on leaving", () => {
        const sources = sourcesFor({
          taxTrack: capitalRoute,
          vestingTranches: [{ vestDate: isoDateInYears(12), quantity: 40 }],
        });
        // 60 shares are in no batch, so they are already vested.
        expect(find(sources, "employer-stock-section-102")?.balance).toBeCloseTo(11_100, 6);
        const lost = sourcesFor({
          taxTrack: capitalRoute,
          vestingTranches: [{ vestDate: isoDateInYears(12), quantity: 100 }],
        });
        expect(lost.reduce((sum, source) => sum + source.valueAtRetirement, 0)).toBe(0);
      });

      it("keeps a batch that vests after retirement when the grant keeps vesting after leaving", () => {
        const sources = sourcesFor({
          taxTrack: capitalRoute,
          keepsVestingAfterLeaving: true,
          vestingTranches: [{ vestDate: isoDateInYears(12), quantity: 40 }],
        });
        expect(find(sources, "employer-stock-section-102")?.balance).toBeCloseTo(18_500, 6);
      });

      it("tests a kept batch at its vesting date, which is when it is sold", () => {
        // Granted in nine years: sold at retirement (year ten) it would be held one year, but sold at vesting (year twelve) it is held three.
        const sources = sourcesFor({
          taxTrack: capitalRoute,
          grantDate: recent,
          keepsVestingAfterLeaving: true,
          vestingTranches: [{ vestDate: isoDateInYears(12), quantity: 40 }],
        });
        expect(find(sources, "employer-stock-section-102")?.balance).toBeCloseTo(7_400, 6);
        expect(find(sources, "employer-stock-ordinary-income")?.balance).toBeCloseTo(11_100, 6);
      });

      it("uses each batch's own grant price for the ordinary layer, falling back to the holding's", () => {
        const shares = find(
          sourcesFor({
            taxTrack: capitalRoute,
            grantPriceUSD: 20,
            vestingTranches: [{ vestDate: old, quantity: 50, grantPriceUSD: 30 }],
          }),
          "employer-stock-section-102",
        );
        // 50 * $30 * 3.7 plus the other 50 * $20 * 3.7.
        expect(shares?.ordinaryLayer).toBeCloseTo(9_250, 6);
      });

      it("sums the grant values of Section 3(i) batches into the cost basis", () => {
        const sources = sourcesFor({
          taxTrack: "section3iNonTrustee",
          grantPriceUSD: 20,
          vestingTranches: [{ vestDate: recent, quantity: 40, grantPriceUSD: 10 }],
        });
        expect(sources.map((source) => source.id)).toEqual(["other-investments"]);
        // 40 * $10 * 3.7 plus 60 * $20 * 3.7.
        expect(sources[0].costBasis).toBeCloseTo(5_920, 6);
      });

      it("taxes every batch of the ordinary-income track as ordinary income, whatever its date", () => {
        const sources = sourcesFor({
          taxTrack: "section102OrdinaryIncomeTrustee",
          vestingTranches: [{ vestDate: old, quantity: 100 }],
        });
        expect(find(sources, "employer-stock-ordinary-income")?.balance).toBeCloseTo(18_500, 6);
      });

      it("leaves the total balance unchanged by how the batches are taxed", () => {
        const sources = sourcesFor(
          {
            taxTrack: capitalRoute,
            vestingTranches: [
              { vestDate: old, quantity: 30 },
              { vestDate: recent, quantity: 40 },
            ],
          },
          { otherAssets: 10_000 },
        );
        const total = sources.reduce((sum, source) => sum + source.valueAtRetirement, 0);
        expect(total).toBeCloseTo(10_000 + 18_500, 6);
      });

      it("leaves a lost batch out of the total, and puts it back when the grant keeps vesting", () => {
        const total = (keepsVestingAfterLeaving: boolean) =>
          sourcesFor(
            {
              taxTrack: capitalRoute,
              keepsVestingAfterLeaving,
              vestingTranches: [{ vestDate: isoDateInYears(12), quantity: 40 }],
            },
            { otherAssets: 10_000 },
          ).reduce((sum, source) => sum + source.valueAtRetirement, 0);
        expect(total(false)).toBeCloseTo(10_000 + 11_100, 6);
        expect(total(true)).toBeCloseTo(10_000 + 18_500, 6);
      });
    });
  });
});

describe("employerStockRoute", () => {
  const holdingWith = (employerGrant: { grantDate?: string; holdingPeriodMet?: boolean; taxTrack?: TaxTrack }) =>
    buildTestProfile({ equity: [{ quantity: 1, priceUSD: 1, employerGrant }] }).equity.holdings[0];

  it("is the capital route once the 24 months have passed by retirement", () => {
    expect(employerStockRoute(holdingWith({ grantDate: isoDateInYears(-3) }), 1)).toBe(
      "section102Capital",
    );
    // Granted six months ago, sold in 1.5 years: held two years.
    expect(employerStockRoute(holdingWith({ grantDate: isoDateInYears(-0.5) }), 1.5)).toBe(
      "section102Capital",
    );
  });

  it("is a disqualifying disposal, taxed as ordinary income, when the grant is too recent", () => {
    expect(employerStockRoute(holdingWith({ grantDate: isoDateInYears(-0.5) }), 1)).toBe(
      "ordinaryIncome",
    );
    expect(employerStockRoute(holdingWith({ grantDate: isoDateInYears(0.5) }), 1)).toBe(
      "ordinaryIncome",
    );
  });

  it("trusts the holding-period confirmation over the grant date", () => {
    expect(
      employerStockRoute(holdingWith({ grantDate: isoDateInYears(-0.5), holdingPeriodMet: true }), 1),
    ).toBe("section102Capital");
  });

  it("assumes the period is met when there is no grant date", () => {
    expect(employerStockRoute(holdingWith({}), 1)).toBe("section102Capital");
  });

  it("follows the other tax tracks regardless of dates", () => {
    const recent = isoDateInYears(-0.1);
    expect(
      employerStockRoute(
        holdingWith({ taxTrack: "section102OrdinaryIncomeTrustee", grantDate: recent }),
        10,
      ),
    ).toBe("ordinaryIncome");
    expect(
      employerStockRoute(holdingWith({ taxTrack: "section3iNonTrustee", grantDate: recent }), 10),
    ).toBe("nonTrustee");
  });
});

describe("countUncategorizedAccounts", () => {
  it("counts accounts that hold money but have no product type", () => {
    const profile = buildTestProfile({
      pensionBalances: [100_000, 0, 50_000],
      pensionAccountOverrides: [{}, {}, { productCategory: "studyFund" }],
    });
    expect(countUncategorizedAccounts(profile)).toBe(1);
  });
});

describe("lacksAnnuityInputs", () => {
  const factor = (hasGuaranteedFactor: boolean) => ({
    hasGuaranteedFactor,
    conversionFactor: 200,
    estimatedMonthlyAnnuity: null,
    annuityTaxType: null,
    guaranteedPaymentMonths: null,
  });
  const noInputs = { ...factor(false), conversionFactor: null };
  const estimate = { ...noInputs, estimatedMonthlyAnnuity: 1_500 };
  const inputs = { none: noInputs, factor: factor(false), guaranteedFactor: factor(true), estimate };

  const categories: Array<Partial<PensionAccount>> = [
    { productCategory: "comprehensivePension" },
    { productCategory: "generalPension" },
    { productCategory: "managersInsurance" },
    { productCategory: "providentFund" },
    { productCategory: "iraProvidentFund" },
    { productCategory: "studyFund" },
    { productCategory: "investmentProvidentFund", lifeAnnuityFrom60: false },
    { productCategory: "investmentProvidentFund", lifeAnnuityFrom60: true },
  ];

  // The gap must name exactly the accounts the projection drains as capital although they could pay an annuity.
  it("matches the accounts buildSources leaves without an annuity", () => {
    const canPay = (account: Partial<PensionAccount>) =>
      ["comprehensivePension", "generalPension", "managersInsurance"].includes(account.productCategory as string) ||
      account.lifeAnnuityFrom60 === true;

    for (const account of categories) {
      for (const [name, annuityParameters] of Object.entries(inputs)) {
        const profile = buildTestProfile({
          age: 45,
          retirementAge: 62,
          pensionBalances: [1_000_000],
          pensionAccountOverrides: [{ ...account, annuityParameters }],
        });
        const [source] = buildSources(profile, 62);
        const lacks = lacksAnnuityInputs(profile.pensionSavings.accounts[0]);
        expect(lacks, `${account.productCategory} with ${name}`).toBe(canPay(account) && source.annuity === null);
      }
    }
  });

  it("ignores an account without a product type", () => {
    expect(lacksAnnuityInputs(accountWith({ productCategory: null }))).toBe(false);
  });

  it("flags provident funds with post-2008 annuity balance or flexible accounts opting into annuity", () => {
    expect(
      lacksAnnuityInputs(
        accountWith({
          productCategory: "providentFund",
          balanceBreakdown: {
            severanceBalance: null,
            pre2008CapitalBalance: null,
            post2008AnnuityBalance: 200_000,
            tikun190CapitalBalance: null,
          },
        }),
      ),
    ).toBe(true);
    expect(
      lacksAnnuityInputs(
        accountWith({
          productCategory: "investmentProvidentFund",
          payoutPlan: { mode: "partial", annuityPercent: 40 },
        }),
      ),
    ).toBe(true);
    expect(lacksAnnuityInputs(accountWith({ productCategory: "financialSavingsPolicy" }))).toBe(false);
  });
});

describe("financial savings policy, tax layers, and flexible payout plans", () => {
  const factor200 = {
    hasGuaranteedFactor: false,
    conversionFactor: 200,
    estimatedMonthlyAnnuity: null,
    annuityTaxType: null,
    guaranteedPaymentMonths: null,
  };

  it("models financialSavingsPolicy as liquid capital with 25% capital-gains tax and no annuity", () => {
    const profile = buildTestProfile({
      age: 45,
      retirementAge: 55,
      pensionBalances: [300_000],
      pensionAccountOverrides: [{ productCategory: "financialSavingsPolicy", annuityParameters: factor200 }],
      ...zeroReal,
    });
    const [source] = buildSources(profile, 55);
    expect(source.kind).toBe("otherInvestments");
    expect(source.unlockAge).toBe(0);
    expect(source.taxTreatment).toBe("capitalGains");
    expect(source.capitalGainsTaxRate).toBe(0.25);
    expect(source.annuity).toBeNull();
    expect(sourceKindForCategory("financialSavingsPolicy")).toBe("otherInvestments");
  });

  it("models a recognizedAnnuity pension as tax-exempt", () => {
    const profile = buildTestProfile({
      age: 50,
      retirementAge: 62,
      pensionBalances: [600_000],
      pensionAccountOverrides: [
        {
          productCategory: "generalPension",
          annuityParameters: { ...factor200, annuityTaxType: "recognizedAnnuity" },
        },
      ],
      ...zeroReal,
    });
    const [source] = buildSources(profile, 62);
    expect(source.taxTreatment).toBe("exempt");
    expect(source.annuity?.monthly).toBeCloseTo(3_000, 6);
  });

  it("splits mixed provident-fund tax layers into exempt pre-2008, post-2008 annuity, and 15% Tikun 190 drawdown while conserving capital", () => {
    const profile = buildTestProfile({
      age: 55,
      retirementAge: 62,
      pensionBalances: [1_000_000],
      pensionAccountOverrides: [
        {
          productCategory: "providentFund",
          balanceBreakdown: {
            severanceBalance: null,
            pre2008CapitalBalance: 200_000,
            post2008AnnuityBalance: 500_000,
            tikun190CapitalBalance: 300_000,
          },
          annuityParameters: factor200,
        },
      ],
      ...zeroReal,
    });
    const sources = buildSources(profile, 62).filter((s) => s.id !== OTHER_INVESTMENTS_SOURCE_ID);
    expect(sources).toHaveLength(3);
    const total = sources.reduce((sum, source) => sum + source.valueAtRetirement, 0);
    expect(total).toBeCloseTo(1_000_000, 6);

    const pre2008 = sources.find((s) => s.taxTreatment === "exempt" && s.annuity === null);
    const post2008 = sources.find((s) => s.taxTreatment === "pension" && s.annuity !== null);
    const tikun190 = sources.find((s) => s.taxTreatment === "capitalGains");
    expect(pre2008?.valueAtRetirement).toBeCloseTo(200_000, 6);
    expect(post2008?.valueAtRetirement).toBeCloseTo(500_000, 6);
    expect(post2008?.annuity?.monthly).toBeCloseTo(2_500, 6);
    expect(tikun190?.valueAtRetirement).toBeCloseTo(300_000, 6);
    expect(tikun190?.capitalGainsTaxRate).toBeCloseTo(0.15, 6);
  });

  it("splits an investment provident fund on a partial payout plan into a tax-free annuity slice and a 25% drawdown slice", () => {
    const profile = buildTestProfile({
      age: 55,
      retirementAge: 62,
      pensionBalances: [500_000],
      pensionAccountOverrides: [
        {
          productCategory: "investmentProvidentFund",
          payoutPlan: { mode: "partial", annuityPercent: 40 },
          annuityParameters: factor200,
        },
      ],
      ...zeroReal,
    });
    const sources = buildSources(profile, 62).filter((s) => s.id !== OTHER_INVESTMENTS_SOURCE_ID);
    expect(sources).toHaveLength(2);
    const annuitySlice = sources.find((s) => s.annuity !== null)!;
    const drawSlice = sources.find((s) => s.annuity === null)!;
    expect(annuitySlice.valueAtRetirement).toBeCloseTo(200_000, 6);
    // Investment provident fund keeps `taxTreatment: "capitalGains"` (untaxed as an annuity in memberTax.ts).
    expect(annuitySlice.taxTreatment).toBe("capitalGains");
    expect(annuitySlice.annuity?.monthly).toBeCloseTo(1_000, 6);
    expect(drawSlice.valueAtRetirement).toBeCloseTo(300_000, 6);
    expect(drawSlice.taxTreatment).toBe("capitalGains");
    expect(drawSlice.capitalGainsTaxRate).toBe(0.25);
  });

  it("identifies flexible vs fixed payout accounts accurately", () => {
    expect(isFlexiblePayoutAccount(accountWith({ productCategory: "investmentProvidentFund" }))).toBe(true);
    expect(
      isFlexiblePayoutAccount(
        accountWith({
          productCategory: "providentFund",
          balanceBreakdown: {
            severanceBalance: null,
            pre2008CapitalBalance: null,
            post2008AnnuityBalance: null,
            tikun190CapitalBalance: 150_000,
          },
        }),
      ),
    ).toBe(true);
    expect(
      isFlexiblePayoutAccount(
        accountWith({
          productCategory: "providentFund",
          balanceBreakdown: {
            severanceBalance: null,
            pre2008CapitalBalance: 100_000,
            post2008AnnuityBalance: null,
            tikun190CapitalBalance: null,
          },
        }),
      ),
    ).toBe(true);
    expect(isFlexiblePayoutAccount(accountWith({ productCategory: "comprehensivePension" }))).toBe(false);
    expect(isFlexiblePayoutAccount(accountWith({ productCategory: "financialSavingsPolicy" }))).toBe(false);
    expect(isFlexiblePayoutAccount(accountWith({ productCategory: "studyFund" }))).toBe(false);
    expect(
      isFlexiblePayoutAccount(
        accountWith({ productCategory: "investmentProvidentFund", accountStatus: "payingAnnuity" }),
      ),
    ).toBe(false);
  });
});
