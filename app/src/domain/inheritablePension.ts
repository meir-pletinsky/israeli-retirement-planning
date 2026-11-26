import type { ProductCategory, ProfileData } from "../types";
import {
  simulateHouseholdDrawdown,
  type DrawdownInheritableItem,
  type DrawdownYear,
  type InheritableBucket,
} from "./drawdown";
import { desiredRetirementMonthly } from "./expenses";
import { buildHousehold, resolveRetirementTiming, type Household } from "./household";
import { estimateHouseholdRetirementIncome } from "./retirementIncome";
import { roundToSum } from "./rounding";
import type { RetirementScenario } from "./types";

/** One rounded component of an age's inheritable pension total, grouped by bucket, owner, and account type. */
export interface InheritableBreakdownItem {
  bucket: InheritableBucket;
  owner: "self" | "spouse";
  productCategory: ProductCategory | null;
  /** Whole shekels, rounded so all items in a bucket sum exactly to that bucket's value. */
  amount: number;
}

/** Estimated inheritable pension savings at one primary-user age, in today's money (whole shekels). */
export interface InheritablePensionPoint {
  /** The primary user's age. */
  age: number;
  /** Sum of all three inheritable pension components (non-pension investments excluded). */
  total: number;
  /** Accessible/liquid inheritable pension capital remaining after that year's draw. */
  liquidCapital: number;
  /** Locked or pre-annuity inheritable pension balances remaining. */
  lockedCapital: number;
  /** Estimated remaining guaranteed annuity payments to heirs after annuity start. */
  guaranteedAnnuity: number;
  /** Breakdown by bucket, owner, and account type (each bucket's items sum to the bucket value). */
  breakdown?: InheritableBreakdownItem[];
}

export type InheritableMilestoneKind = "retirement" | "pensionStart" | "midRetirement" | "horizon";

export interface InheritableMilestone {
  kind: InheritableMilestoneKind;
  age: number;
  total: number;
}

export interface InheritablePensionProjection {
  /** One point per year from today (`currentAge`) to the planning horizon (`horizonAge`). */
  points: InheritablePensionPoint[];
  /** True when the household has at least one active pension account in the plan. */
  hasAccounts: boolean;
  /** True when the household includes a spouse, so breakdown rows distinguish ownership. */
  isCouple: boolean;
  /** Primary user's age when the household starts drawing on savings. */
  drawdownStartAge: number;
  /**
   * Earliest primary-user age strictly between drawdown start and horizon when an inheritable
   * pension account converts to an annuity; null when there is no deferred annuity conversion.
   */
  pensionStartAge: number | null;
  /**
   * Earliest primary-user age visible on the chart (strictly after today's age) when an
   * inheritable pension converts to an annuity and reduces the estimated inheritable total;
   * null when no annuity conversion causes a drop on the chart.
   */
  annuityDropAge: number | null;
  /** True when any year includes estimated remaining guaranteed annuity payments. */
  hasGuaranteedAnnuity: boolean;
  /** Three key ages (or two when retirement equals horizon) for headline stats. */
  milestones: {
    atRetirement: InheritableMilestone;
    checkpoint: InheritableMilestone | null;
    atHorizon: InheritableMilestone;
  };
}

/** Looks up the estimated inheritable total at a specific primary age, or null if out of range. */
export function inheritableAtAge(
  points: readonly InheritablePensionPoint[],
  age: number,
): number | null {
  return points.find((point) => point.age === age)?.total ?? null;
}

const BUCKET_ORDER: readonly InheritableBucket[] = [
  "liquidCapital",
  "lockedCapital",
  "guaranteedAnnuity",
];

function compareBreakdownItems(a: DrawdownInheritableItem, b: DrawdownInheritableItem): number {
  if (b.amount !== a.amount) return b.amount - a.amount;
  if (a.owner !== b.owner) return a.owner === "self" ? -1 : 1;
  return (a.productCategory ?? "").localeCompare(b.productCategory ?? "");
}

function roundedBreakdown(
  items: readonly DrawdownInheritableItem[],
  bucketTotals: Record<InheritableBucket, number>,
): InheritableBreakdownItem[] {
  const result: InheritableBreakdownItem[] = [];
  for (const bucket of BUCKET_ORDER) {
    const target = bucketTotals[bucket];
    if (target <= 0) continue;
    const bucketItems = items.filter((item) => item.bucket === bucket).sort(compareBreakdownItems);
    if (bucketItems.length === 0) continue;
    const rounded = roundToSum(
      bucketItems.map((item) => item.amount),
      target,
    );
    for (let i = 0; i < bucketItems.length; i++) {
      const amount = rounded[i];
      if (amount <= 0) continue;
      result.push({
        bucket,
        owner: bucketItems[i].owner,
        productCategory: bucketItems[i].productCategory,
        amount,
      });
    }
  }
  return result;
}

function roundedPoint(row: DrawdownYear): InheritablePensionPoint {
  const raw = row.inheritable ?? {
    liquidCapital: 0,
    lockedCapital: 0,
    guaranteedAnnuity: 0,
    total: 0,
    items: [],
  };
  const total = Math.round(raw.total);
  const [liquidCapital, lockedCapital, guaranteedAnnuity] = roundToSum(
    [raw.liquidCapital, raw.lockedCapital, raw.guaranteedAnnuity],
    total,
  );
  return {
    age: row.age,
    total,
    liquidCapital,
    lockedCapital,
    guaranteedAnnuity,
    breakdown: roundedBreakdown(raw.items, { liquidCapital, lockedCapital, guaranteedAnnuity }),
  };
}

function earliestDeferredAnnuityAge(
  household: Household,
  drawdownStartAge: number,
  horizonAge: number,
): number | null {
  const primary = household.members[0];
  let earliest: number | null = null;
  for (const member of household.members) {
    for (const source of member.sources) {
      if (!source.annuity || !source.inheritable || source.inheritable.share <= 0) continue;
      const yearsUntilStart = Math.max(source.annuity.startAge - member.currentAge, 0);
      const primaryAge = primary.currentAge + Math.ceil(yearsUntilStart);
      if (primaryAge > drawdownStartAge && primaryAge < horizonAge) {
        earliest = earliest === null ? primaryAge : Math.min(earliest, primaryAge);
      }
    }
  }
  return earliest;
}

function earliestAnnuityDropAge(
  household: Household,
  points: readonly InheritablePensionPoint[],
  firstAge: number,
  horizonAge: number,
): number | null {
  const primary = household.members[0];
  let earliest: number | null = null;
  for (const member of household.members) {
    for (const source of member.sources) {
      if (!source.annuity || !source.inheritable || source.inheritable.share <= 0) continue;
      const yearsUntilStart = Math.max(source.annuity.startAge - member.currentAge, 0);
      const primaryAge = primary.currentAge + Math.ceil(yearsUntilStart);
      if (primaryAge <= firstAge || primaryAge > horizonAge) continue;
      const before = inheritableAtAge(points, primaryAge - 1);
      const atStart = inheritableAtAge(points, primaryAge);
      if (before !== null && atStart !== null && atStart < before) {
        earliest = earliest === null ? primaryAge : Math.min(earliest, primaryAge);
      }
    }
  }
  return earliest;
}

/** Builds the inheritable pension projection directly from a non-lean household drawdown run. */
export function inheritableFromDrawdown(
  household: Household,
  rows: readonly DrawdownYear[],
): InheritablePensionProjection {
  const points = rows.map(roundedPoint);
  const primary = household.members[0];
  const firstAge = points[0]?.age ?? primary.currentAge;
  const lastPoint = points[points.length - 1] ?? {
    age: firstAge,
    total: 0,
    liquidCapital: 0,
    lockedCapital: 0,
    guaranteedAnnuity: 0,
  };
  const horizonAge = lastPoint.age;
  const drawdownStartAge = Math.min(
    Math.max(primary.currentAge + Math.ceil(household.retirementYears), firstAge),
    horizonAge,
  );
  const pensionStartAge = earliestDeferredAnnuityAge(household, drawdownStartAge, horizonAge);
  const annuityDropAge = earliestAnnuityDropAge(household, points, firstAge, horizonAge);

  const atRetirementTotal = inheritableAtAge(points, drawdownStartAge) ?? 0;
  let checkpoint: InheritableMilestone | null = null;
  if (pensionStartAge !== null) {
    checkpoint = {
      kind: "pensionStart",
      age: pensionStartAge,
      total: inheritableAtAge(points, pensionStartAge) ?? 0,
    };
  } else {
    const midAge = Math.round((drawdownStartAge + horizonAge) / 2);
    if (midAge > drawdownStartAge && midAge < horizonAge) {
      checkpoint = {
        kind: "midRetirement",
        age: midAge,
        total: inheritableAtAge(points, midAge) ?? 0,
      };
    }
  }

  const hasAccounts = household.members.some((member) =>
    member.sources.some((source) => source.inheritable !== undefined),
  );

  return {
    points,
    hasAccounts,
    isCouple: household.members.length > 1,
    drawdownStartAge,
    pensionStartAge,
    annuityDropAge,
    hasGuaranteedAnnuity: points.some((point) => point.guaranteedAnnuity > 0),
    milestones: {
      atRetirement: { kind: "retirement", age: drawdownStartAge, total: atRetirementTotal },
      checkpoint,
      atHorizon: { kind: "horizon", age: horizonAge, total: lastPoint.total },
    },
  };
}

/**
 * Projects estimated inheritable pension savings by age under either the planned spending or the
 * sustainable income path. Non-pension investments (bank deposits, stocks, ESOP, other assets)
 * still fund withdrawals in the simulation but are never counted as inheritable pension savings.
 */
export function projectInheritablePension(
  profile: ProfileData,
  basis: "planned" | "sustainable" = "planned",
  scenario: RetirementScenario = "standard",
): InheritablePensionProjection {
  const household = buildHousehold(profile, resolveRetirementTiming(profile, scenario));
  const planned = desiredRetirementMonthly(profile.expenses) ?? 0;
  const monthlySpending =
    basis === "planned" && planned > 0
      ? planned
      : estimateHouseholdRetirementIncome(household).monthlyIncomeTodayMoney;
  const rows = simulateHouseholdDrawdown(household, monthlySpending);
  return inheritableFromDrawdown(household, rows);
}
