import type { PensionAccount, ProfileData } from "../types";
import { buildHousehold, resolveRetirementTiming, type MemberRole } from "./household";
import { isFlexiblePayoutAccount, resolveAccountPayoutPlan } from "./sources";
import { TAX_RATES } from "./taxRates";
import type { RetirementScenario } from "./types";

/**
 * Statutory minimum monthly life annuity required before Amendment 190 (Tikun 190) capital
 * commutation at 15% gain tax is allowed (₪5,306/month, excluding Bituach Leumi).
 */
export const MINIMUM_PENSION_MONTHLY = TAX_RATES.minimumAnnuityMonthly;

/** Per-member payout flexibility and Amendment 190 minimum-pension eligibility summary. */
export interface MemberPayoutEligibility {
  role: MemberRole;
  /** Projected monthly life annuities for this member at retirement (excludes Bituach Leumi). */
  projectedMonthlyAnnuity: number;
  /** Statutory minimum monthly pension gate (today's money). */
  minimumPensionMonthly: number;
  /** Remaining monthly annuity needed to satisfy the minimum gate (`0` when met). */
  shortfallMonthly: number;
  /** True when projected monthly life annuities meet or exceed the minimum pension gate. */
  meetsMinimumPension: boolean;
  /** Current balance in Amendment 190 layers slated for drawdown rather than annuitization. */
  tikun190DrawdownBalance: number;
  /** True when the member has Tikun 190 funds slated for drawdown but falls short of the minimum pension gate. */
  tikun190Blocked: boolean;
  /** Number of flexible payout accounts with positive balance or ongoing deposits. */
  flexibleAccountCount: number;
}

export interface HouseholdPayoutEligibility {
  members: MemberPayoutEligibility[];
  anyTikun190Blocked: boolean;
  flexibleAccountCount: number;
}

const LEGACY_LAYER_CATEGORIES = new Set(["providentFund", "iraProvidentFund", "managersInsurance"]);

/**
 * True when an account opened before the 2008 pension reform still has no entered tax-layer
 * breakdown (`pre2008CapitalBalance`, `post2008AnnuityBalance`, `tikun190CapitalBalance`),
 * so the engine cannot tell its tax-exempt pre-2008 capital apart from post-2008 annuity funds.
 */
export function needsLegacyTaxBreakdown(account: PensionAccount): boolean {
  if (account.productCategory === null || !LEGACY_LAYER_CATEGORIES.has(account.productCategory)) {
    return false;
  }
  if (account.accountStatus === "payingAnnuity") return false;
  if ((account.totalAccumulatedBalance ?? 0) <= 0) return false;
  if (!account.joinDate || !/^\d{4}-\d{2}-\d{2}$/.test(account.joinDate)) return false;
  if (account.joinDate >= "2008-01-01") return false;
  const { pre2008CapitalBalance, post2008AnnuityBalance, tikun190CapitalBalance } = account.balanceBreakdown;
  return pre2008CapitalBalance === null && post2008AnnuityBalance === null && tikun190CapitalBalance === null;
}

function tikun190DrawdownForAccount(account: PensionAccount): number {
  const tikun190 = Math.max(account.balanceBreakdown.tikun190CapitalBalance ?? 0, 0);
  if (tikun190 <= 0) return 0;
  if (account.accountStatus === "payingAnnuity") return 0;
  const drawShare = 1 - resolveAccountPayoutPlan(account).annuityShare;
  return tikun190 * drawShare;
}

/**
 * Evaluates each active household member's projected monthly life annuities against the statutory
 * minimum pension gate (₪5,306/month, excluding Bituach Leumi) and summarizes flexible accounts.
 */
export function evaluatePayoutEligibility(
  profile: ProfileData,
  scenario: RetirementScenario = "standard",
): HouseholdPayoutEligibility {
  const household = buildHousehold(profile, resolveRetirementTiming(profile, scenario));
  const members: MemberPayoutEligibility[] = household.members.map((member) => {
    const projectedMonthlyAnnuity = member.sources.reduce(
      (sum, source) => sum + (source.annuity?.monthly ?? 0),
      0,
    );
    const shortfallMonthly = Math.max(MINIMUM_PENSION_MONTHLY - projectedMonthlyAnnuity, 0);
    const meetsMinimumPension = projectedMonthlyAnnuity >= MINIMUM_PENSION_MONTHLY;
    const accounts = member.profile.pensionSavings.accounts;
    const tikun190DrawdownBalance = accounts.reduce(
      (sum, account) => sum + tikun190DrawdownForAccount(account),
      0,
    );
    const flexibleAccountCount = accounts.filter(
      (account) =>
        isFlexiblePayoutAccount(account) &&
        ((account.totalAccumulatedBalance ?? 0) > 0 || account.accountStatus === "activeContributing"),
    ).length;

    return {
      role: member.role,
      projectedMonthlyAnnuity,
      minimumPensionMonthly: MINIMUM_PENSION_MONTHLY,
      shortfallMonthly,
      meetsMinimumPension,
      tikun190DrawdownBalance,
      tikun190Blocked: tikun190DrawdownBalance > 0 && !meetsMinimumPension,
      flexibleAccountCount,
    };
  });

  return {
    members,
    anyTikun190Blocked: members.some((member) => member.tikun190Blocked),
    flexibleAccountCount: members.reduce((sum, member) => sum + member.flexibleAccountCount, 0),
  };
}
