/**
 * Semantic summary of what changed between two saved plan states, grouped into three importance
 * levels so the user can tell at a glance whether another computer merely refreshed an exchange
 * rate or made structural plan edits.
 *
 * Stored inside the backup payload (never in the unencrypted header), so encrypted backups remain
 * opaque to cloud storage providers. Older backups without stored metadata are summarized on the
 * fly by comparing them against their parent snapshot.
 */

import { isEmptyWhatIfDraft, readWhatIfDraft } from "../../domain";
import type { ExpenseItem, ProfileData } from "../../types";
import { readProfileObject } from "../profileIO";
import { canonicalJson } from "./snapshotFile";

export const SYNC_CHANGE_META_KEY = "syncChange";

export type ChangeImportance = "minor" | "moderate" | "major";

export type ChangeItemKind =
  | "initialSave"
  | "restoredVersion"
  | "clearingHouseImport"
  | "pensionAccounts"
  | "pensionOtherAssets"
  | "equityHoldings"
  | "fxRateAuto"
  | "fxRateManual"
  | "bankDeposits"
  | "expenses"
  | "personal"
  | "spouse"
  | "assumptions"
  | "taxExemptionBasket"
  | "bituachLeumi"
  | "whatIfDraft"
  | "comparisonAges";

export interface ChangeItem {
  kind: ChangeItemKind;
  importance: ChangeImportance;
  added?: number;
  removed?: number;
  updated?: number;
}

export interface SnapshotChangeSummary {
  importance: ChangeImportance;
  items: ChangeItem[];
  restoredFromId?: string;
  restoredFromSavedAt?: string;
}

export interface ComparablePlan {
  profile: ProfileData;
  whatIfDraft: object | null;
}

const IMPORTANCE_RANK: Record<ChangeImportance, number> = {
  minor: 1,
  moderate: 2,
  major: 3,
};

const VALID_IMPORTANCES = new Set<string>(["minor", "moderate", "major"]);
const VALID_KINDS = new Set<string>([
  "initialSave",
  "restoredVersion",
  "clearingHouseImport",
  "pensionAccounts",
  "pensionOtherAssets",
  "equityHoldings",
  "fxRateAuto",
  "fxRateManual",
  "bankDeposits",
  "expenses",
  "personal",
  "spouse",
  "assumptions",
  "taxExemptionBasket",
  "bituachLeumi",
  "whatIfDraft",
  "comparisonAges",
]);

function highestImportance(items: readonly ChangeItem[]): ChangeImportance {
  let max: ChangeImportance = "minor";
  for (const item of items) {
    if (IMPORTANCE_RANK[item.importance] > IMPORTANCE_RANK[max]) {
      max = item.importance;
    }
  }
  return max;
}

function diffById<T extends { id: string }>(
  before: readonly T[],
  after: readonly T[],
): { added: number; removed: number; updated: number } {
  const beforeMap = new Map(before.map((entry) => [entry.id, entry]));
  const afterMap = new Map(after.map((entry) => [entry.id, entry]));
  let added = 0;
  let removed = 0;
  let updated = 0;

  for (const [id, entry] of afterMap) {
    const prev = beforeMap.get(id);
    if (!prev) {
      added += 1;
    } else if (canonicalJson(prev) !== canonicalJson(entry)) {
      updated += 1;
    }
  }
  for (const id of beforeMap.keys()) {
    if (!afterMap.has(id)) removed += 1;
  }

  return { added, removed, updated };
}

function totalPensionBalance(profile: ProfileData): number {
  return profile.pensionSavings.accounts.reduce(
    (sum, account) =>
      sum +
      (typeof account.totalAccumulatedBalance === "number" && Number.isFinite(account.totalAccumulatedBalance)
        ? account.totalAccumulatedBalance
        : 0),
    0,
  );
}

function expenseItemMonthly(item: ExpenseItem): number {
  const amount = typeof item.amount === "number" && Number.isFinite(item.amount) ? item.amount : 0;
  if (amount <= 0) return 0;
  switch (item.frequency) {
    case "monthly":
      return amount;
    case "bimonthly":
      return amount / 2;
    case "quarterly":
      return amount / 3;
    case "yearly":
      return amount / 12;
    case "everyYears": {
      const years = typeof item.everyYears === "number" && item.everyYears > 0 ? item.everyYears : 1;
      return amount / (years * 12);
    }
  }
}

function effectiveMonthlyExpenses(profile: ProfileData): number {
  if (profile.expenses.mode === "totals") {
    return typeof profile.expenses.retirementMonthly === "number" && Number.isFinite(profile.expenses.retirementMonthly)
      ? profile.expenses.retirementMonthly
      : 0;
  }
  return profile.expenses.items.reduce((sum, item) => sum + expenseItemMonthly(item), 0);
}

function isLargeDelta(beforeValue: number, afterValue: number, minAbsolute: number, minRatio: number): boolean {
  const diff = Math.abs(afterValue - beforeValue);
  if (diff >= minAbsolute) return true;
  if (beforeValue === 0 && afterValue > 0) return diff >= minAbsolute / 2;
  if (beforeValue > 0 && diff / beforeValue >= minRatio) return true;
  return false;
}

/** Extracts a normalized plan + draft from a raw backup payload, or null when unreadable. */
export function extractComparablePlan(payload: Record<string, unknown>): ComparablePlan | null {
  try {
    const read = readProfileObject(payload);
    const normalizedDraft = readWhatIfDraft(read.whatIfDraft, read.profile);
    return {
      profile: read.profile,
      whatIfDraft: isEmptyWhatIfDraft(normalizedDraft) ? null : normalizedDraft,
    };
  } catch {
    return null;
  }
}

/** Summarizes the semantic differences from `before` to `after` without exposing exact amounts. */
export function summarizePlanChanges(before: ComparablePlan, after: ComparablePlan): SnapshotChangeSummary {
  const items: ChangeItem[] = [];
  const pBefore = before.profile;
  const pAfter = after.profile;

  // 1. Personal profile
  if (canonicalJson(pBefore.personal) !== canonicalJson(pAfter.personal)) {
    const majorPersonal =
      pBefore.personal.age !== pAfter.personal.age ||
      pBefore.personal.gender !== pAfter.personal.gender ||
      pBefore.personal.retirementAge !== pAfter.personal.retirementAge ||
      pBefore.personal.pensionStartAge !== pAfter.personal.pensionStartAge ||
      pBefore.personal.maritalStatus !== pAfter.personal.maritalStatus ||
      pBefore.personal.monthlyGrossSalary !== pAfter.personal.monthlyGrossSalary;
    items.push({ kind: "personal", importance: majorPersonal ? "major" : "moderate" });
  }

  // 2. Spouse profile
  if (canonicalJson(pBefore.spouse) !== canonicalJson(pAfter.spouse)) {
    const majorSpouse =
      pBefore.spouse.age !== pAfter.spouse.age ||
      pBefore.spouse.gender !== pAfter.spouse.gender ||
      pBefore.spouse.retirementAge !== pAfter.spouse.retirementAge ||
      pBefore.spouse.pensionStartAge !== pAfter.spouse.pensionStartAge ||
      pBefore.spouse.monthlyGrossSalary !== pAfter.spouse.monthlyGrossSalary;
    items.push({ kind: "spouse", importance: majorSpouse ? "major" : "moderate" });
  }

  // 3. Clearing House XML report imports
  const beforeReportIds = new Set(pBefore.pensionSavings.reports.map((report) => report.id));
  const addedReports = pAfter.pensionSavings.reports.filter((report) => !beforeReportIds.has(report.id)).length;
  if (addedReports > 0) {
    items.push({ kind: "clearingHouseImport", importance: "major", added: addedReports });
  }

  // 4. Pension & savings accounts
  const pensionDiff = diffById(pBefore.pensionSavings.accounts, pAfter.pensionSavings.accounts);
  if (pensionDiff.added > 0 || pensionDiff.removed > 0 || pensionDiff.updated > 0) {
    const balanceShifted = isLargeDelta(totalPensionBalance(pBefore), totalPensionBalance(pAfter), 100_000, 0.1);
    const importance: ChangeImportance =
      pensionDiff.added > 0 || pensionDiff.removed > 0 || pensionDiff.updated >= 3 || balanceShifted
        ? "major"
        : "moderate";
    items.push({ kind: "pensionAccounts", importance, ...pensionDiff });
  }

  // 5. Other pension/liquid assets
  if (pBefore.pensionSavings.otherAssets !== pAfter.pensionSavings.otherAssets) {
    const beforeVal = pBefore.pensionSavings.otherAssets ?? 0;
    const afterVal = pAfter.pensionSavings.otherAssets ?? 0;
    const importance: ChangeImportance = isLargeDelta(beforeVal, afterVal, 100_000, 0.2) ? "major" : "moderate";
    items.push({ kind: "pensionOtherAssets", importance });
  }

  // 6. Equity holdings
  const equityDiff = diffById(pBefore.equity.holdings, pAfter.equity.holdings);
  if (equityDiff.added > 0 || equityDiff.removed > 0 || equityDiff.updated > 0) {
    const importance: ChangeImportance =
      equityDiff.added > 0 || equityDiff.removed > 0 || equityDiff.updated >= 3 ? "major" : "moderate";
    items.push({ kind: "equityHoldings", importance, ...equityDiff });
  }

  // 7. USD/ILS exchange rate
  if (
    pBefore.equity.usdToIlsRate !== pAfter.equity.usdToIlsRate ||
    pBefore.equity.usdToIlsRateDate !== pAfter.equity.usdToIlsRateDate
  ) {
    const isAutoLookup = pAfter.equity.usdToIlsRateDate !== null;
    items.push({
      kind: isAutoLookup ? "fxRateAuto" : "fxRateManual",
      importance: isAutoLookup ? "minor" : "moderate",
    });
  }

  // 8. Bank deposits
  const depositDiff = diffById(pBefore.bankDeposits, pAfter.bankDeposits);
  if (depositDiff.added > 0 || depositDiff.removed > 0 || depositDiff.updated > 0) {
    const importance: ChangeImportance =
      depositDiff.added > 0 || depositDiff.removed > 0 ? "major" : "moderate";
    items.push({ kind: "bankDeposits", importance, ...depositDiff });
  }

  // 9. Expenses
  if (canonicalJson(pBefore.expenses) !== canonicalJson(pAfter.expenses)) {
    const modeChanged = pBefore.expenses.mode !== pAfter.expenses.mode;
    const spendingShifted = isLargeDelta(
      effectiveMonthlyExpenses(pBefore),
      effectiveMonthlyExpenses(pAfter),
      2_000,
      0.15,
    );
    items.push({ kind: "expenses", importance: modeChanged || spendingShifted ? "major" : "moderate" });
  }

  // 10. Assumptions
  if (canonicalJson(pBefore.assumptions) !== canonicalJson(pAfter.assumptions)) {
    items.push({ kind: "assumptions", importance: "moderate" });
  }

  // 11. Tax exemption basket
  if (canonicalJson(pBefore.taxExemptionBasket) !== canonicalJson(pAfter.taxExemptionBasket)) {
    items.push({ kind: "taxExemptionBasket", importance: "moderate" });
  }

  // 12. Bituach Leumi
  if (canonicalJson(pBefore.bituachLeumi) !== canonicalJson(pAfter.bituachLeumi)) {
    items.push({ kind: "bituachLeumi", importance: "moderate" });
  }

  // 13. Projections comparison ages
  if (canonicalJson(pBefore.comparisonAges) !== canonicalJson(pAfter.comparisonAges)) {
    items.push({ kind: "comparisonAges", importance: "minor" });
  }

  // 14. What-If draft
  if (canonicalJson(before.whatIfDraft) !== canonicalJson(after.whatIfDraft)) {
    items.push({ kind: "whatIfDraft", importance: "minor" });
  }

  // Order most significant items first so the headline summary surfaces what matters most.
  items.sort((a, b) => IMPORTANCE_RANK[b.importance] - IMPORTANCE_RANK[a.importance]);

  return {
    importance: highestImportance(items),
    items,
  };
}

/** Summary used for the very first snapshot saved into an empty backup folder. */
export function createInitialSaveSummary(): SnapshotChangeSummary {
  return {
    importance: "major",
    items: [{ kind: "initialSave", importance: "major" }],
  };
}

/** Summary used when an earlier backup snapshot is promoted to become the latest version. */
export function createRestoreSummary(
  restoredFromId: string,
  restoredFromSavedAt: string,
  diffFromCurrentHead: SnapshotChangeSummary | null,
): SnapshotChangeSummary {
  const extraItems = (diffFromCurrentHead?.items ?? []).filter(
    (item) => item.kind !== "restoredVersion" && item.kind !== "initialSave",
  );
  return {
    importance: "major",
    items: [{ kind: "restoredVersion", importance: "major" }, ...extraItems],
    restoredFromId,
    restoredFromSavedAt,
  };
}

/** Returns a shallow copy of `payload` with `syncChange` attached inside the payload body. */
export function attachSyncChangeMeta(
  payload: Record<string, unknown>,
  summary: SnapshotChangeSummary | null | undefined,
): Record<string, unknown> {
  if (!summary) return payload;
  return { ...payload, [SYNC_CHANGE_META_KEY]: summary };
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Reads and validates stored change metadata from a decrypted backup payload, or null when absent/invalid. */
export function readSyncChangeMeta(payload: Record<string, unknown>): SnapshotChangeSummary | null {
  const raw = payload[SYNC_CHANGE_META_KEY];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.importance !== "string" || !VALID_IMPORTANCES.has(record.importance)) return null;
  if (!Array.isArray(record.items)) return null;

  const items: ChangeItem[] = [];
  for (const entry of record.items) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return null;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.kind !== "string" || !VALID_KINDS.has(obj.kind)) return null;
    if (typeof obj.importance !== "string" || !VALID_IMPORTANCES.has(obj.importance)) return null;
    const item: ChangeItem = {
      kind: obj.kind as ChangeItemKind,
      importance: obj.importance as ChangeImportance,
    };
    if (obj.added !== undefined) {
      if (!isNonNegativeInt(obj.added)) return null;
      item.added = obj.added;
    }
    if (obj.removed !== undefined) {
      if (!isNonNegativeInt(obj.removed)) return null;
      item.removed = obj.removed;
    }
    if (obj.updated !== undefined) {
      if (!isNonNegativeInt(obj.updated)) return null;
      item.updated = obj.updated;
    }
    items.push(item);
  }

  const summary: SnapshotChangeSummary = {
    importance: record.importance as ChangeImportance,
    items,
  };
  if (typeof record.restoredFromId === "string") summary.restoredFromId = record.restoredFromId;
  if (typeof record.restoredFromSavedAt === "string") summary.restoredFromSavedAt = record.restoredFromSavedAt;
  return summary;
}
