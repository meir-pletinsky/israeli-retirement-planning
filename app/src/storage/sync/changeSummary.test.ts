import { describe, expect, it } from "vitest";

import { buildTestProfile } from "../../test/domainFixtures";
import { createEmptyBankDeposit, createEmptyPensionAccount, createEmptyStockHolding } from "../../types";
import { backupPayload } from "./syncEngine";
import {
  attachSyncChangeMeta,
  createInitialSaveSummary,
  createRestoreSummary,
  extractComparablePlan,
  readSyncChangeMeta,
  summarizePlanChanges,
  type ComparablePlan,
} from "./changeSummary";

function plan(overrides: Parameters<typeof buildTestProfile>[0] = {}, whatIfDraft: object | null = null): ComparablePlan {
  return { profile: buildTestProfile(overrides), whatIfDraft };
}

describe("summarizePlanChanges", () => {
  it("returns an empty minor summary when plans are identical", () => {
    const a = plan({ age: 45 });
    const b = plan({ age: 45 });
    expect(summarizePlanChanges(a, b)).toEqual({ importance: "minor", items: [] });
  });

  it("classifies auto-fetched USD/ILS rate, comparison ages, and What-If draft as minor", () => {
    const before = plan();
    const afterFx = plan();
    afterFx.profile.equity.usdToIlsRate = 3.68;
    afterFx.profile.equity.usdToIlsRateDate = "2026-12-13";
    expect(summarizePlanChanges(before, afterFx)).toEqual({
      importance: "minor",
      items: [{ kind: "fxRateAuto", importance: "minor" }],
    });

    const afterAges = plan();
    afterAges.profile.comparisonAges = [55, 60, 65];
    expect(summarizePlanChanges(before, afterAges)).toEqual({
      importance: "minor",
      items: [{ kind: "comparisonAges", importance: "minor" }],
    });

    const afterDraft = plan({}, { retirementAge: 61 });
    expect(summarizePlanChanges(before, afterDraft)).toEqual({
      importance: "minor",
      items: [{ kind: "whatIfDraft", importance: "minor" }],
    });
  });

  it("classifies manual FX rate override and assumptions/tax/Bituach Leumi edits as moderate", () => {
    const before = plan();
    const afterManualFx = plan();
    afterManualFx.profile.equity.usdToIlsRate = 3.85;
    afterManualFx.profile.equity.usdToIlsRateDate = null;
    expect(summarizePlanChanges(before, afterManualFx)).toEqual({
      importance: "moderate",
      items: [{ kind: "fxRateManual", importance: "moderate" }],
    });

    const afterAssumptions = plan();
    afterAssumptions.profile.assumptions.inflationPct = 3.2;
    expect(summarizePlanChanges(before, afterAssumptions)).toEqual({
      importance: "moderate",
      items: [{ kind: "assumptions", importance: "moderate" }],
    });

    const afterBl = plan();
    afterBl.profile.bituachLeumi.insuredYearsToDate = 28;
    expect(summarizePlanChanges(before, afterBl)).toEqual({
      importance: "moderate",
      items: [{ kind: "bituachLeumi", importance: "moderate" }],
    });
  });

  it("classifies personal structural changes as major and credit-point tweaks as moderate", () => {
    const before = plan({ age: 45, retirementAge: 62 });
    const afterRetire = plan({ age: 45, retirementAge: 60 });
    expect(summarizePlanChanges(before, afterRetire)).toEqual({
      importance: "major",
      items: [{ kind: "personal", importance: "major" }],
    });

    const afterCredits = plan({ age: 45, retirementAge: 62 });
    afterCredits.profile.personal.creditPoints = 3.25;
    expect(summarizePlanChanges(before, afterCredits)).toEqual({
      importance: "moderate",
      items: [{ kind: "personal", importance: "moderate" }],
    });
  });

  it("tracks added/removed/updated pension accounts and Clearing House imports", () => {
    const acct1 = {
      ...createEmptyPensionAccount(),
      id: "a1",
      productCategory: "generalPensionFund" as const,
      totalAccumulatedBalance: 400_000,
    };
    const acct2 = {
      ...createEmptyPensionAccount(),
      id: "a2",
      productCategory: "kerenHishtalmut" as const,
      totalAccumulatedBalance: 150_000,
    };
    const before = plan();
    before.profile.pensionSavings.accounts = [acct1];

    // Small single-account fee tweak -> moderate
    const afterSmallEdit = plan();
    afterSmallEdit.profile.pensionSavings.accounts = [
      { ...acct1, investmentAndFees: { ...acct1.investmentAndFees, savingsManagementFeePct: 0.15 } },
    ];
    expect(summarizePlanChanges(before, afterSmallEdit)).toEqual({
      importance: "moderate",
      items: [{ kind: "pensionAccounts", importance: "moderate", added: 0, removed: 0, updated: 1 }],
    });

    // Adding an account + Clearing House report -> major, ordered major-first
    const afterImport = plan();
    afterImport.profile.pensionSavings.accounts = [{ ...acct1, totalAccumulatedBalance: 410_000 }, acct2];
    afterImport.profile.pensionSavings.reports = [
      {
        id: "r1",
        owner: "self",
        personKeys: [],
        firstName: "Dana",
        ageAtImport: 45,
        reportDate: "2026-12-01",
        importedAt: "2026-12-13",
        sample: false,
      },
    ];
    afterImport.profile.equity.usdToIlsRate = 3.7;
    afterImport.profile.equity.usdToIlsRateDate = "2026-12-13";

    const summary = summarizePlanChanges(before, afterImport);
    expect(summary.importance).toBe("major");
    expect(summary.items).toEqual([
      { kind: "clearingHouseImport", importance: "major", added: 1 },
      { kind: "pensionAccounts", importance: "major", added: 1, removed: 0, updated: 1 },
      { kind: "fxRateAuto", importance: "minor" },
    ]);
  });

  it("tracks equity holdings, bank deposits, and expense shifts", () => {
    const before = plan();
    const holding = { ...createEmptyStockHolding(), id: "h1", ticker: "AAPL" };
    const deposit = { ...createEmptyBankDeposit(), id: "d1", principal: 50_000 };

    const after = plan();
    after.profile.equity.holdings = [holding];
    after.profile.bankDeposits = [deposit];
    after.profile.expenses.retirementMonthly = (before.profile.expenses.retirementMonthly ?? 0) + 5_000;

    const summary = summarizePlanChanges(before, after);
    expect(summary.importance).toBe("major");
    expect(summary.items).toEqual(
      expect.arrayContaining([
        { kind: "equityHoldings", importance: "major", added: 1, removed: 0, updated: 0 },
        { kind: "bankDeposits", importance: "major", added: 1, removed: 0, updated: 0 },
        { kind: "expenses", importance: "major" },
      ]),
    );
  });

  it("builds initial save and restore summaries cleanly", () => {
    expect(createInitialSaveSummary()).toEqual({
      importance: "major",
      items: [{ kind: "initialSave", importance: "major" }],
    });

    const restore = createRestoreSummary("20261210T100000000Z-aaaaaaaa", "2026-12-10T10:00:00.000Z", {
      importance: "moderate",
      items: [{ kind: "assumptions", importance: "moderate" }],
    });
    expect(restore).toEqual({
      importance: "major",
      items: [
        { kind: "restoredVersion", importance: "major" },
        { kind: "assumptions", importance: "moderate" },
      ],
      restoredFromId: "20261210T100000000Z-aaaaaaaa",
      restoredFromSavedAt: "2026-12-10T10:00:00.000Z",
    });
  });

  it("attaches and reads metadata without corrupting extractComparablePlan or mutating the original payload", () => {
    const raw = backupPayload(buildTestProfile({ age: 50 }), null);
    const summary = createInitialSaveSummary();
    const withMeta = attachSyncChangeMeta(raw, summary);

    expect(raw.syncChange).toBeUndefined();
    expect(readSyncChangeMeta(withMeta)).toEqual(summary);
    expect(extractComparablePlan(withMeta)?.profile.personal.age).toBe(50);

    // Rejects malformed metadata safely
    expect(readSyncChangeMeta({ ...raw, syncChange: { importance: "bogus", items: [] } })).toBeNull();
    expect(readSyncChangeMeta({ ...raw, syncChange: { importance: "minor", items: [{ kind: "nope", importance: "minor" }] } })).toBeNull();
  });
});
