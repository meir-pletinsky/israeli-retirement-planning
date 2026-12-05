import { describe, expect, it } from "vitest";

import { buildTestProfile } from "../test/domainFixtures";
import {
  DEFAULT_INCOME_CAP_PCT,
  DEFAULT_PLANNING_HORIZON_AGE,
  DEFAULT_VOLATILITY_PCT,
  DEFAULT_WITHDRAWAL_MIX,
  DEFAULT_WITHDRAWAL_STRATEGY,
  EMPTY_BITUACH_LEUMI,
  EMPTY_PROFILE,
  EMPTY_SPOUSE,
  MAX_INCOME_CAP_PCT,
  PLANNING_HORIZON_AGES,
  WITHDRAWAL_STRATEGIES,
  createCoverPlan,
  normalizeCoverPlan,
  normalizeProfile,
} from "./index";

describe("normalizeProfile", () => {
  it("gives a profile saved before the Monte Carlo the default market volatility", () => {
    const { volatilityPct: _volatility, ...legacyAssumptions } = EMPTY_PROFILE.assumptions;
    const result = normalizeProfile({
      assumptions: { ...legacyAssumptions, investmentReturnPct: 6 },
    } as unknown as Parameters<typeof normalizeProfile>[0]);
    expect(result.assumptions.volatilityPct).toBe(DEFAULT_VOLATILITY_PCT);
    expect(result.assumptions.investmentReturnPct).toBe(6);
  });

  it("keeps a saved volatility, including zero, and replaces one that is not a number", () => {
    const withVolatility = (volatilityPct: unknown) =>
      normalizeProfile({
        assumptions: { ...EMPTY_PROFILE.assumptions, volatilityPct },
      } as unknown as Parameters<typeof normalizeProfile>[0]).assumptions.volatilityPct;
    expect(withVolatility(18)).toBe(18);
    expect(withVolatility(0)).toBe(0);
    expect(withVolatility("lots")).toBe(DEFAULT_VOLATILITY_PCT);
    expect(withVolatility(null)).toBe(DEFAULT_VOLATILITY_PCT);
  });

  it("draws pro rata for a profile saved before withdrawal orders, and for an order it does not know", () => {
    const { withdrawalStrategy: _strategy, ...legacyAssumptions } = EMPTY_PROFILE.assumptions;
    const withStrategy = (assumptions: unknown) =>
      normalizeProfile({ assumptions } as unknown as Parameters<typeof normalizeProfile>[0]).assumptions
        .withdrawalStrategy;
    expect(withStrategy(legacyAssumptions)).toBe(DEFAULT_WITHDRAWAL_STRATEGY);
    expect(withStrategy({ ...legacyAssumptions, withdrawalStrategy: "bestForEveryone" })).toBe("proRata");
    expect(withStrategy({ ...legacyAssumptions, withdrawalStrategy: null })).toBe("proRata");
    for (const strategy of WITHDRAWAL_STRATEGIES) {
      expect(withStrategy({ ...legacyAssumptions, withdrawalStrategy: strategy })).toBe(strategy);
    }
  });

  it("keeps a saved withdrawal mix only when it is whole percents adding up to 100", () => {
    const { withdrawalMix: _mix, ...legacyAssumptions } = EMPTY_PROFILE.assumptions;
    const withMix = (withdrawalMix: unknown) =>
      normalizeProfile({
        assumptions: { ...legacyAssumptions, withdrawalMix },
      } as unknown as Parameters<typeof normalizeProfile>[0]).assumptions.withdrawalMix;
    expect(withMix(undefined)).toEqual(DEFAULT_WITHDRAWAL_MIX);
    expect(withMix({ studyFund: 50, esop: 10, shares: 20, deposits: 20 })).toEqual({
      studyFund: 50,
      esop: 10,
      shares: 20,
      deposits: 20,
    });
    expect(withMix({ studyFund: 100, esop: 0, shares: 0, deposits: 0 })).toEqual({
      studyFund: 100,
      esop: 0,
      shares: 0,
      deposits: 0,
    });
    expect(withMix({ studyFund: 50, esop: 0, shares: 30, deposits: 30 })).toEqual(DEFAULT_WITHDRAWAL_MIX);
    expect(withMix({ studyFund: 50.5, esop: 0, shares: 29.5, deposits: 20 })).toEqual(DEFAULT_WITHDRAWAL_MIX);
    expect(withMix({ studyFund: -10, esop: 0, shares: 60, deposits: 50 })).toEqual(DEFAULT_WITHDRAWAL_MIX);
    expect(withMix({ studyFund: "50", esop: 0, shares: 30, deposits: 20 })).toEqual(DEFAULT_WITHDRAWAL_MIX);
    expect(withMix(null)).toEqual(DEFAULT_WITHDRAWAL_MIX);
  });

  it("reads a withdrawal mix saved before ESOP had its own share as holding no ESOP", () => {
    const { withdrawalMix: _mix, ...legacyAssumptions } = EMPTY_PROFILE.assumptions;
    const result = normalizeProfile({
      assumptions: { ...legacyAssumptions, withdrawalMix: { studyFund: 50, shares: 30, deposits: 20 } },
    } as unknown as Parameters<typeof normalizeProfile>[0]);
    expect(result.assumptions.withdrawalMix).toEqual({ studyFund: 50, esop: 0, shares: 30, deposits: 20 });
  });

  it("plans to age 90 for a profile saved before the horizon was a setting, and for a value it does not offer", () => {
    const { planningHorizonAge: _horizon, ...legacyAssumptions } = EMPTY_PROFILE.assumptions;
    const withHorizon = (assumptions: unknown) =>
      normalizeProfile({ assumptions } as unknown as Parameters<typeof normalizeProfile>[0]).assumptions
        .planningHorizonAge;
    expect(withHorizon(legacyAssumptions)).toBe(DEFAULT_PLANNING_HORIZON_AGE);
    expect(withHorizon({ ...legacyAssumptions, planningHorizonAge: 93 })).toBe(90);
    expect(withHorizon({ ...legacyAssumptions, planningHorizonAge: "100" })).toBe(90);
    expect(withHorizon({ ...legacyAssumptions, planningHorizonAge: null })).toBe(90);
    for (const age of PLANNING_HORIZON_AGES) {
      expect(withHorizon({ ...legacyAssumptions, planningHorizonAge: age })).toBe(age);
    }
  });

  it("allows 5% above spending for a profile saved before the cap was a setting, keeps a saved one and clamps the rest", () => {
    const { incomeCapPct: _cap, ...legacyAssumptions } = EMPTY_PROFILE.assumptions;
    const withCap = (incomeCapPct: unknown) =>
      normalizeProfile({
        assumptions: { ...legacyAssumptions, incomeCapPct },
      } as unknown as Parameters<typeof normalizeProfile>[0]).assumptions.incomeCapPct;
    expect(
      normalizeProfile({ assumptions: legacyAssumptions } as unknown as Parameters<typeof normalizeProfile>[0])
        .assumptions.incomeCapPct,
    ).toBe(DEFAULT_INCOME_CAP_PCT);
    expect(withCap(12)).toBe(12);
    expect(withCap(0)).toBe(0);
    expect(withCap(-4)).toBe(0);
    expect(withCap(500)).toBe(MAX_INCOME_CAP_PCT);
    expect(withCap("lots")).toBe(DEFAULT_INCOME_CAP_PCT);
    expect(withCap(null)).toBe(DEFAULT_INCOME_CAP_PCT);
  });

  it("adds an empty spouse to a profile saved before couples were supported", () => {
    const { spouse: _spouse, ...legacy } = buildTestProfile({ age: 40 });
    const result = normalizeProfile(legacy);
    expect(result.spouse).toEqual(EMPTY_SPOUSE);
  });

  it("merges a partial spouse onto the defaults, including their Bituach Leumi data", () => {
    const result = normalizeProfile({
      spouse: { age: 52, bituachLeumi: { insuredYearsToDate: 12 } },
    } as Parameters<typeof normalizeProfile>[0]);
    expect(result.spouse.age).toBe(52);
    expect(result.spouse.retirementAge).toBeNull();
    expect(result.spouse.bituachLeumi).toEqual({ ...EMPTY_BITUACH_LEUMI, insuredYearsToDate: 12 });
  });

  it("defaults a saved spouse's credit points to null so the gender default applies", () => {
    const { creditPoints: _creditPoints, ...withoutPoints } = EMPTY_SPOUSE;
    const result = normalizeProfile({
      spouse: { ...withoutPoints, age: 52 },
    } as unknown as Parameters<typeof normalizeProfile>[0]);
    expect(result.spouse.creditPoints).toBeNull();
    expect(EMPTY_SPOUSE.creditPoints).toBeNull();
  });

  it("keeps a spouse's saved credit points", () => {
    const result = normalizeProfile({
      spouse: { age: 52, creditPoints: 2.5 },
    } as Parameters<typeof normalizeProfile>[0]);
    expect(result.spouse.creditPoints).toBe(2.5);
  });

  it("adds no reported return to accounts saved before it existed, keeps a saved one and drops a bad one", () => {
    const profile = buildTestProfile({ pensionBalances: [1, 2, 3] });
    const accounts = profile.pensionSavings.accounts.map((account, index) => {
      const { reportedYtdReturnPercent: _reported, ...investmentAndFees } = account.investmentAndFees;
      return {
        ...account,
        investmentAndFees: index === 1 ? { ...investmentAndFees, reportedYtdReturnPercent: 4.2 } : index === 2 ? { ...investmentAndFees, reportedYtdReturnPercent: "high" } : investmentAndFees,
      };
    });
    const result = normalizeProfile({
      ...profile,
      pensionSavings: { ...profile.pensionSavings, accounts },
    } as unknown as Parameters<typeof normalizeProfile>[0]);
    expect(result.pensionSavings.accounts.map((account) => account.investmentAndFees.reportedYtdReturnPercent)).toEqual([
      null,
      4.2,
      null,
    ]);
  });

  it("owns accounts without an owner by the primary user and keeps spouse ownership", () => {
    const profile = buildTestProfile({ pensionBalances: [1, 2, 3] });
    const accounts = profile.pensionSavings.accounts.map((account, index) => {
      const { owner: _owner, ...rest } = account;
      return index === 1 ? { ...rest, owner: "spouse" as const } : rest;
    });
    const result = normalizeProfile({
      ...profile,
      pensionSavings: { ...profile.pensionSavings, accounts },
    } as Parameters<typeof normalizeProfile>[0]);
    expect(result.pensionSavings.accounts.map((account) => account.owner)).toEqual([
      "self",
      "spouse",
      "self",
    ]);
  });

  it("adds empty reference IDs to accounts saved before they existed and keeps saved ones", () => {
    const profile = buildTestProfile({
      pensionBalances: [1, 2],
      pensionAccountOverrides: [{}, { policyNumber: "P-1", fundId: "F-2" }],
    });
    const accounts = profile.pensionSavings.accounts.map((account, index) => {
      const { policyNumber: _policyNumber, fundId: _fundId, ...rest } = account;
      return index === 1 ? account : rest;
    });
    const result = normalizeProfile({
      ...profile,
      pensionSavings: { ...profile.pensionSavings, accounts },
    } as Parameters<typeof normalizeProfile>[0]);
    expect(result.pensionSavings.accounts.map(({ policyNumber, fundId }) => [policyNumber, fundId])).toEqual([
      ["", ""],
      ["P-1", "F-2"],
    ]);
  });

  it("turns the life-annuity choice off for accounts saved before it existed and keeps it when saved", () => {
    const profile = buildTestProfile({
      pensionBalances: [1, 2],
      pensionAccountOverrides: [{}, { productCategory: "investmentProvidentFund", lifeAnnuityFrom60: true }],
    });
    const accounts = profile.pensionSavings.accounts.map((account, index) => {
      const { lifeAnnuityFrom60: _lifeAnnuityFrom60, ...rest } = account;
      return index === 1 ? account : rest;
    });
    const result = normalizeProfile({
      ...profile,
      pensionSavings: { ...profile.pensionSavings, accounts },
    } as Parameters<typeof normalizeProfile>[0]);
    expect(result.pensionSavings.accounts.map((account) => account.lifeAnnuityFrom60)).toEqual([false, true]);
  });

  it("adds an empty tranche list to employer holdings saved before vesting tranches and keeps saved ones", () => {
    const profile = buildTestProfile({
      equity: [
        { quantity: 10, priceUSD: 5, employerGrant: {} },
        {
          quantity: 20,
          priceUSD: 5,
          employerGrant: { vestingTranches: [{ vestDate: "2024-01-01", quantity: 7, grantPriceUSD: 3 }] },
        },
      ],
    });
    const holdings = profile.equity.holdings.map((holding, index) => {
      const { vestingTranches: _vestingTranches, ...details } = holding.employerGrantDetails;
      return index === 1 ? holding : { ...holding, employerGrantDetails: details };
    });
    const result = normalizeProfile({
      ...profile,
      equity: { holdings },
    } as unknown as Parameters<typeof normalizeProfile>[0]);
    expect(result.equity.holdings[0].employerGrantDetails.vestingTranches).toEqual([]);
    expect(result.equity.holdings[1].employerGrantDetails.vestingTranches).toEqual([
      { id: "test-tranche-1-0", vestDate: "2024-01-01", quantity: 7, grantPriceUSD: 3 },
    ]);
  });

  it("turns the keeps-vesting-after-leaving flag off for grants saved before it existed and keeps it when saved", () => {
    const profile = buildTestProfile({
      equity: [
        { quantity: 10, priceUSD: 5, employerGrant: {} },
        { quantity: 20, priceUSD: 5, employerGrant: { keepsVestingAfterLeaving: true } },
      ],
    });
    const holdings = profile.equity.holdings.map((holding, index) => {
      const { keepsVestingAfterLeaving: _keeps, ...details } = holding.employerGrantDetails;
      return index === 1 ? holding : { ...holding, employerGrantDetails: details };
    });
    const result = normalizeProfile({
      ...profile,
      equity: { holdings },
    } as unknown as Parameters<typeof normalizeProfile>[0]);
    expect(result.equity.holdings.map((holding) => holding.employerGrantDetails.keepsVestingAfterLeaving)).toEqual([
      false,
      true,
    ]);
  });

  it("marks grants saved before the owner existed as the primary user's and keeps a saved partner", () => {
    const profile = buildTestProfile({
      equity: [
        { quantity: 10, priceUSD: 5, employerGrant: {} },
        { quantity: 20, priceUSD: 5, employerGrant: { owner: "spouse" } },
      ],
    });
    const holdings = profile.equity.holdings.map((holding, index) => {
      const { owner: _owner, ...details } = holding.employerGrantDetails;
      return index === 1 ? holding : { ...holding, employerGrantDetails: details };
    });
    const result = normalizeProfile({
      ...profile,
      equity: { holdings },
    } as unknown as Parameters<typeof normalizeProfile>[0]);
    expect(result.equity.holdings.map((holding) => holding.employerGrantDetails.owner)).toEqual(["self", "spouse"]);
  });

  it("adds an empty lot list to holdings saved before purchase lots, keeps saved lots and drops a bad lot rate", () => {
    const profile = buildTestProfile({
      equity: [
        { category: "personalBrokeragePurchase", quantity: 10, priceUSD: 5 },
        {
          category: "employerEsppDiscount",
          quantity: 20,
          priceUSD: 5,
          purchaseLots: [
            { date: "2024-01-01", quantity: 7, priceUSD: 3, usdToIlsRate: 3.6 },
            { quantity: 3, priceUSD: 4, usdToIlsRate: -1 },
          ],
        },
      ],
    });
    const holdings = profile.equity.holdings.map((holding, index) => {
      const { purchaseLots: _lots, ...rest } = holding;
      return index === 1 ? holding : rest;
    });
    const result = normalizeProfile({
      ...profile,
      equity: { holdings },
    } as unknown as Parameters<typeof normalizeProfile>[0]);
    expect(result.equity.holdings[0].purchaseLots).toEqual([]);
    expect(result.equity.holdings[1].purchaseLots).toEqual([
      { id: "test-lot-1-0", purchaseDate: "2024-01-01", quantity: 7, priceUSD: 3, usdToIlsRate: 3.6 },
      { id: "test-lot-1-1", purchaseDate: null, quantity: 3, priceUSD: 4, usdToIlsRate: null },
    ]);
  });

  it("adds no dollar rates to a profile saved before they existed", () => {
    const profile = buildTestProfile({
      equity: [
        { category: "employerGrantedStock", quantity: 1, priceUSD: 5 },
        { category: "employerEsppDiscount", quantity: 1, priceUSD: 5 },
        { category: "personalBrokeragePurchase", quantity: 1, priceUSD: 5 },
      ],
    });
    const holdings = profile.equity.holdings.map((holding) => {
      const { usdToIlsRateAtGrant: _grant, ...grant } = holding.employerGrantDetails;
      const { usdToIlsRateAtPurchase: _espp, ...espp } = holding.esppDetails;
      const { usdToIlsRateAtPurchase: _personal, ...personal } = holding.personalPurchaseDetails;
      return { ...holding, employerGrantDetails: grant, esppDetails: espp, personalPurchaseDetails: personal };
    });
    const result = normalizeProfile({ ...profile, equity: { holdings } } as unknown as Parameters<
      typeof normalizeProfile
    >[0]);

    expect(result.equity.usdToIlsRate).toBeNull();
    expect(result.equity.usdToIlsRateDate).toBeNull();
    for (const holding of result.equity.holdings) {
      expect(holding.employerGrantDetails.usdToIlsRateAtGrant).toBeNull();
      expect(holding.esppDetails.usdToIlsRateAtPurchase).toBeNull();
      expect(holding.personalPurchaseDetails.usdToIlsRateAtPurchase).toBeNull();
    }
  });

  it("keeps saved dollar rates, and drops one that is not a positive number", () => {
    const profile = buildTestProfile({
      usdToIlsRate: { rate: 3.118, date: "2026-10-30" },
      equity: [
        { category: "employerGrantedStock", quantity: 1, priceUSD: 5, entry: { usdToIlsRate: 3.65 } },
        { category: "employerEsppDiscount", quantity: 1, priceUSD: 5, entry: { usdToIlsRate: 3.7 } },
        { category: "personalBrokeragePurchase", quantity: 1, priceUSD: 5, entry: { usdToIlsRate: 3.8 } },
      ],
    });

    const kept = normalizeProfile(profile);
    expect(kept.equity.usdToIlsRate).toBe(3.118);
    expect(kept.equity.usdToIlsRateDate).toBe("2026-10-30");
    expect(kept.equity.holdings.map((holding) => holding.employerGrantDetails.usdToIlsRateAtGrant)).toEqual([
      3.65,
      null,
      null,
    ]);
    expect(kept.equity.holdings[1].esppDetails.usdToIlsRateAtPurchase).toBe(3.7);
    expect(kept.equity.holdings[2].personalPurchaseDetails.usdToIlsRateAtPurchase).toBe(3.8);

    for (const bad of [0, -3.6, Number.NaN, Number.POSITIVE_INFINITY, "3.6", null]) {
      const result = normalizeProfile({
        ...profile,
        equity: {
          ...profile.equity,
          usdToIlsRate: bad,
          holdings: profile.equity.holdings.map((holding) => ({
            ...holding,
            employerGrantDetails: { ...holding.employerGrantDetails, usdToIlsRateAtGrant: bad },
          })),
        },
      } as unknown as Parameters<typeof normalizeProfile>[0]);
      expect(result.equity.usdToIlsRate).toBeNull();
      expect(result.equity.usdToIlsRateDate).toBeNull();
      expect(result.equity.holdings[0].employerGrantDetails.usdToIlsRateAtGrant).toBeNull();
    }
  });

  it("drops the day of a rate that is not a date text, and keeps a rate typed without a day", () => {
    const profile = buildTestProfile({ usdToIlsRate: { rate: 3.3 } });
    const typed = normalizeProfile(profile);
    expect(typed.equity.usdToIlsRate).toBe(3.3);
    expect(typed.equity.usdToIlsRateDate).toBeNull();

    const result = normalizeProfile({
      ...profile,
      equity: { ...profile.equity, usdToIlsRateDate: 20261030 },
    } as unknown as Parameters<typeof normalizeProfile>[0]);
    expect(result.equity.usdToIlsRate).toBe(3.3);
    expect(result.equity.usdToIlsRateDate).toBeNull();
  });

  it("keeps saved comparison ages and drops malformed ones", () => {
    const profile = buildTestProfile({ age: 40 });
    expect(normalizeProfile({ ...profile, comparisonAges: [58, 62, 70] }).comparisonAges).toEqual([58, 62, 70]);
    expect(normalizeProfile(profile).comparisonAges).toBeNull();

    for (const bad of [[58, 62], [58, 62, 70, 72], [58, "62", 70], [58, null, 70], [58, Number.NaN, 70], "58,62,70"]) {
      expect(
        normalizeProfile({ ...profile, comparisonAges: bad } as unknown as Parameters<typeof normalizeProfile>[0])
          .comparisonAges,
      ).toBeNull();
    }
  });

  it("adds an empty report list and no report link to a profile saved before reports were recorded", () => {
    const profile = buildTestProfile({ age: 40, pensionBalances: [1000] });
    const { reports: _reports, ...savings } = profile.pensionSavings;
    const legacyAccount = { ...savings.accounts[0] } as Record<string, unknown>;
    delete legacyAccount.reportId;
    const result = normalizeProfile({
      ...profile,
      pensionSavings: { ...savings, accounts: [legacyAccount] },
    } as unknown as Parameters<typeof normalizeProfile>[0]);
    expect(result.pensionSavings.reports).toEqual([]);
    expect(result.pensionSavings.accounts[0].reportId).toBeNull();
  });

  it("keeps well-formed report records and drops malformed ones", () => {
    const profile = buildTestProfile({ age: 40 });
    const good = {
      id: "r1",
      owner: "spouse",
      personKeys: ["k1", "", 7, "k2"],
      firstName: "Dana",
      ageAtImport: 46,
      reportDate: "2026-05-01",
      importedAt: "2026-05-02",
      sample: false,
    };
    const result = normalizeProfile({
      ...profile,
      pensionSavings: { ...profile.pensionSavings, reports: [good, null, "text", { owner: "self" }, { id: "" }, { id: "r2" }] },
    } as unknown as Parameters<typeof normalizeProfile>[0]);
    expect(result.pensionSavings.reports).toEqual([
      { ...good, personKeys: ["k1", "k2"] },
      {
        id: "r2",
        owner: "self",
        personKeys: [],
        firstName: null,
        ageAtImport: null,
        reportDate: null,
        importedAt: "",
        sample: false,
      },
    ]);
  });

  it("treats a report list that is not a list as empty", () => {
    const profile = buildTestProfile({ age: 40 });
    const result = normalizeProfile({
      ...profile,
      pensionSavings: { ...profile.pensionSavings, reports: "nope" },
    } as unknown as Parameters<typeof normalizeProfile>[0]);
    expect(result.pensionSavings.reports).toEqual([]);
  });

  describe("cover plan", () => {
    const withPlans = (personal: unknown, spouse: unknown) =>
      normalizeProfile({
        ...buildTestProfile({ age: 40 }),
        personal,
        spouse,
      } as unknown as Parameters<typeof normalizeProfile>[0]);

    it("reads a profile saved before cover plans as not decided, for both people", () => {
      const { coverPlan: _a, ...legacyPersonal } = EMPTY_PROFILE.personal;
      const { coverPlan: _b, ...legacySpouse } = EMPTY_SPOUSE;
      const result = withPlans(legacyPersonal, legacySpouse);
      expect(result.personal.coverPlan).toBeNull();
      expect(result.spouse.coverPlan).toBeNull();
    });

    it("keeps each person's own saved plan", () => {
      const result = withPlans(
        { ...EMPTY_PROFILE.personal, coverPlan: { ...createCoverPlan("termLife"), monthlyCost: 300, termEndAge: 60 } },
        { ...EMPTY_SPOUSE, coverPlan: { ...createCoverPlan("keepPensionInsurance"), keepPayingAfterArrangement: false } },
      );
      expect(result.personal.coverPlan).toEqual({
        option: "termLife",
        needUntilAge: null,
        monthlyCost: 300,
        termEndAge: 60,
        keepPayingAfterArrangement: true,
      });
      expect(result.spouse.coverPlan?.option).toBe("keepPensionInsurance");
      expect(result.spouse.coverPlan?.keepPayingAfterArrangement).toBe(false);
    });

    it("treats an unknown option or a value that is not a plan as not decided", () => {
      for (const bad of [{ option: "everything" }, { option: null }, "none", 7, []]) {
        expect(normalizeCoverPlan(bad)).toBeNull();
      }
      expect(normalizeCoverPlan(null)).toBeNull();
      expect(normalizeCoverPlan(undefined)).toBeNull();
    });

    it("drops numbers that cannot be right but keeps a zero cost", () => {
      expect(
        normalizeCoverPlan({
          option: "termLife",
          needUntilAge: -5,
          monthlyCost: -1,
          termEndAge: "soon",
          keepPayingAfterArrangement: "yes",
        }),
      ).toEqual({
        option: "termLife",
        needUntilAge: null,
        monthlyCost: null,
        termEndAge: null,
        keepPayingAfterArrangement: true,
      });
      expect(normalizeCoverPlan({ option: "keepPensionInsurance", monthlyCost: 0 })?.monthlyCost).toBe(0);
    });
  });

  it("adds the survivors' fields to accounts saved before they existed", () => {
    const profile = buildTestProfile({ age: 40, pensionBalances: [1000] });
    const legacyAccount = {
      ...profile.pensionSavings.accounts[0],
      insuranceCoverages: { deathCoverageAmount: 500_000, monthlyDisabilityAmount: null, monthlyRiskDeduction: 120 },
    };
    const result = normalizeProfile({
      ...profile,
      pensionSavings: { ...profile.pensionSavings, accounts: [legacyAccount] },
    } as unknown as Parameters<typeof normalizeProfile>[0]);
    expect(result.pensionSavings.accounts[0].insuranceCoverages).toEqual({
      deathCoverageAmount: 500_000,
      monthlyDisabilityAmount: null,
      monthlyRiskDeduction: 120,
      monthlySurvivorsSpousePension: null,
      survivorSpousePercent: null,
    });
  });

  describe("expenses", () => {
    const withExpenses = (expenses: unknown) =>
      normalizeProfile({
        ...buildTestProfile({ age: 40 }),
        expenses,
      } as unknown as Parameters<typeof normalizeProfile>[0]).expenses;

    it("opens a profile saved before itemised expenses in one-total mode and drops today's figure", () => {
      expect(withExpenses({ currentMonthly: 20_000, retirementMonthly: 15_000 })).toEqual({
        mode: "totals",
        retirementMonthly: 15_000,
        items: [],
      });
    });

    it("gives a profile with no expenses at all the empty ones", () => {
      expect(withExpenses(undefined)).toEqual({ mode: "totals", retirementMonthly: null, items: [] });
    });

    it("keeps a well-formed itemised list", () => {
      const item = {
        id: "e1",
        catalogKey: "arnona",
        name: "Arnona",
        category: "housing",
        amount: 1_800,
        frequency: "bimonthly",
        everyYears: null,
        necessity: "essential",
        notes: "Tel Aviv",
      };
      expect(withExpenses({ mode: "detailed", retirementMonthly: 9_000, items: [item] })).toEqual({
        mode: "detailed",
        retirementMonthly: 9_000,
        items: [item],
      });
    });

    it("repairs bad item fields and drops entries that are not items", () => {
      const { items, mode } = withExpenses({
        mode: "whatever",
        items: [
          null,
          "text",
          { name: "no id" },
          {
            id: "e2",
            catalogKey: 5,
            name: 7,
            category: "nonsense",
            amount: "12",
            frequency: "weekly",
            everyYears: -2,
            necessity: "maybe",
            notes: null,
          },
        ],
      });
      expect(mode).toBe("totals");
      expect(items).toEqual([
        {
          id: "e2",
          catalogKey: null,
          name: "",
          category: "other",
          amount: null,
          frequency: "monthly",
          everyYears: null,
          necessity: "essential",
          notes: "",
        },
      ]);
    });

    it("treats a list that is not a list as empty", () => {
      expect(withExpenses({ mode: "detailed", items: "nope" }).items).toEqual([]);
    });
  });

  describe("bankDeposits", () => {
    it("gives a profile saved before bank deposits existed an empty list", () => {
      const profile = buildTestProfile({ age: 40 }) as Record<string, unknown>;
      delete profile.bankDeposits;
      const result = normalizeProfile(profile as unknown as Parameters<typeof normalizeProfile>[0]);
      expect(result.bankDeposits).toEqual([]);
    });

    it("keeps a well-formed deposit and fills in defaults for missing optional fields", () => {
      const profile = buildTestProfile({ age: 40 });
      const deposit = {
        id: "d1",
        bankName: "Bank Hapoalim",
        amount: 50_000,
        startDate: "2025-01-01",
        maturityDate: "2026-01-01",
        rateType: "fixed",
        annualInterestRatePercent: 4.5,
        cpiLinked: true,
        autoRenew: true,
      };
      const result = normalizeProfile({ ...profile, bankDeposits: [deposit] });
      expect(result.bankDeposits).toEqual([deposit]);

      const sparse = { id: "d2" };
      const sparseResult = normalizeProfile({ ...profile, bankDeposits: [sparse] });
      expect(sparseResult.bankDeposits).toEqual([
        {
          id: "d2",
          bankName: "",
          amount: null,
          startDate: null,
          maturityDate: null,
          rateType: null,
          annualInterestRatePercent: null,
          cpiLinked: false,
          autoRenew: false,
        },
      ]);
    });

    it("drops malformed deposit entries and a deposit list that is not a list", () => {
      const profile = buildTestProfile({ age: 40 });
      const result = normalizeProfile({
        ...profile,
        bankDeposits: [null, "text", {}, { id: "" }, { id: "ok", rateType: "nonsense", amount: "lots" }],
      } as unknown as Parameters<typeof normalizeProfile>[0]);
      expect(result.bankDeposits).toEqual([
        {
          id: "ok",
          bankName: "",
          amount: null,
          startDate: null,
          maturityDate: null,
          rateType: null,
          annualInterestRatePercent: null,
          cpiLinked: false,
          autoRenew: false,
        },
      ]);

      expect(
        normalizeProfile({ ...profile, bankDeposits: "nope" } as unknown as Parameters<
          typeof normalizeProfile
        >[0]).bankDeposits,
      ).toEqual([]);
    });
  });

  describe("pension product link and Phase 2 account fields", () => {
    it("fills safe defaults for accounts saved before pensionProductRef and fee-metadata fields existed", () => {
      const profile = buildTestProfile({ age: 40, pensionBalances: [100_000] });
      const legacyAccount = { ...profile.pensionSavings.accounts[0] } as Record<string, unknown>;
      delete legacyAccount.pensionProductRef;
      delete legacyAccount.hasActiveLoan;
      const legacyFees = { ...profile.pensionSavings.accounts[0].investmentAndFees } as Record<string, unknown>;
      delete legacyFees.feeDiscountEndDate;
      delete legacyFees.expectedAllInFeePercent;
      legacyAccount.investmentAndFees = legacyFees;

      const normalized = normalizeProfile({
        ...profile,
        pensionSavings: { ...profile.pensionSavings, accounts: [legacyAccount] },
      } as unknown as Parameters<typeof normalizeProfile>[0]);
      const account = normalized.pensionSavings.accounts[0];
      expect(account.pensionProductRef).toBeNull();
      expect(account.hasActiveLoan).toBe(false);
      expect(account.investmentAndFees.feeDiscountEndDate).toBeNull();
      expect(account.investmentAndFees.expectedAllInFeePercent).toBeNull();
    });

    it("keeps valid pensionProductRef and drops malformed ones", () => {
      const profile = buildTestProfile({
        age: 40,
        pensionBalances: [100_000, 50_000, 20_000],
        pensionAccountOverrides: [
          {
            pensionProductRef: { dataset: "gemelNet", trackId: 103 },
            hasActiveLoan: true,
            legacyPolicyModel: "oldPensionFund",
            investmentAndFees: {
              investmentTrackName: "General",
              feeFromAccumulationPercent: 0.5,
              feeFromDepositPercent: 0,
              profitSharingFeePercent: null,
              hasStateYieldGuarantee: false,
              reportedYtdReturnPercent: null,
              feeDiscountEndDate: "2027-06-30",
              expectedAllInFeePercent: 0.72,
            },
          },
          { pensionProductRef: { dataset: "unknown" as never, trackId: 103 } },
          { pensionProductRef: { dataset: "pensiaNet", trackId: -5 } },
        ],
      });
      const normalized = normalizeProfile(profile);
      expect(normalized.pensionSavings.accounts[0].pensionProductRef).toEqual({
        dataset: "gemelNet",
        trackId: 103,
      });
      expect(normalized.pensionSavings.accounts[0].hasActiveLoan).toBe(true);
      expect(normalized.pensionSavings.accounts[0].legacyPolicyModel).toBe("oldPensionFund");
      expect(normalized.pensionSavings.accounts[0].investmentAndFees.feeDiscountEndDate).toBe("2027-06-30");
      expect(normalized.pensionSavings.accounts[0].investmentAndFees.expectedAllInFeePercent).toBe(0.72);
      expect(normalized.pensionSavings.accounts[1].pensionProductRef).toBeNull();
      expect(normalized.pensionSavings.accounts[2].pensionProductRef).toBeNull();
    });
  });
});
