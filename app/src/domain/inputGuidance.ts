import type { PensionAccount, ProfileData, StockHolding } from "../types";
import { contributionSalaryBase } from "./contributions";
import { desiredRetirementMonthly } from "./expenses";
import { evaluatePayoutEligibility, needsLegacyTaxBreakdown } from "./payoutEligibility";
import {
  accountsInPlan,
  aggregateCurrentNetWorth,
  assumedRetirementAges,
  isHouseholdActive,
  ownAccounts,
  spouseAccounts,
} from "./profileBasics";
import { hasGainBasis } from "./purchaseLots";
import { lacksAnnuityInputs } from "./sources";

/**
 * Inputs the plan can run without, but whose absence silently changes the
 * result. Each gap names the My Data step where it is fixed.
 */
export type DataGapId =
  | "retirementAge"
  | "spouseRetirementAge"
  | "retirementSpending"
  | "noSavings"
  | "spouseMissing"
  | "accountType"
  | "accountStatus"
  | "annuityInputs"
  | "tikun190MinimumPension"
  | "legacyTaxBreakdown"
  | "salary"
  | "spouseSalary"
  | "contributionRates"
  | "gender"
  | "spouseGender"
  | "holdingGain";

export type DataGapStep = "personal" | "pension-savings" | "equity" | "expenses";

export interface DataGap {
  id: DataGapId;
  step: DataGapStep;
  /** Accounts affected, for the account-level gaps; 1 otherwise. */
  count: number;
}

const hasBalance = (account: PensionAccount) => (account.totalAccumulatedBalance ?? 0) > 0;

const isContributing = (account: PensionAccount) => account.accountStatus === "activeContributing";

function totalRatePercent(account: PensionAccount): number {
  const { employeeRatePercent, employerRatePercent, severanceRatePercent } = account.contributions;
  return (
    Math.max(employeeRatePercent ?? 0, 0) +
    Math.max(employerRatePercent ?? 0, 0) +
    Math.max(severanceRatePercent ?? 0, 0)
  );
}

/**
 * Lists the optional inputs that are missing and would change the result,
 * most important first. Age is not listed: the Personal step will not
 * continue without it. A missing retirement age is: the plan falls back to a
 * default one, so every figure would otherwise rest on it unannounced. Spouse
 * gaps appear only while the plan covers a spouse, so a single person never
 * sees them.
 */
export function findDataGaps(profile: ProfileData): DataGap[] {
  const gaps: DataGap[] = [];
  const add = (id: DataGapId, step: DataGapStep, count = 1) => {
    if (count > 0) gaps.push({ id, step, count });
  };

  const isCouple = isHouseholdActive(profile);
  const assumed = assumedRetirementAges(profile);
  const counted = accountsInPlan(profile).filter(hasBalance);
  const own = ownAccounts(profile);
  const spouse = spouseAccounts(profile);
  const ownSalary = profile.personal.monthlyGrossSalary ?? 0;
  const spouseSalary = profile.spouse.monthlyGrossSalary ?? 0;

  if (assumed.self) add("retirementAge", "personal");
  if (assumed.spouse) add("spouseRetirementAge", "personal");
  if ((desiredRetirementMonthly(profile.expenses) ?? 0) <= 0) add("retirementSpending", "expenses");
  if (aggregateCurrentNetWorth(profile) <= 0) add("noSavings", "pension-savings");
  if (profile.personal.maritalStatus === "married" && !isCouple) add("spouseMissing", "personal");

  add("accountType", "pension-savings", counted.filter((a) => a.productCategory === null).length);
  add("accountStatus", "pension-savings", counted.filter((a) => a.accountStatus === null).length);
  add("annuityInputs", "pension-savings", counted.filter(lacksAnnuityInputs).length);

  const hasTikun190 = counted.some((a) => (a.balanceBreakdown.tikun190CapitalBalance ?? 0) > 0);
  if (hasTikun190) {
    const eligibility = evaluatePayoutEligibility(profile);
    add(
      "tikun190MinimumPension",
      "pension-savings",
      eligibility.members.filter((member) => member.tikun190Blocked).length,
    );
  }
  add("legacyTaxBreakdown", "pension-savings", counted.filter(needsLegacyTaxBreakdown).length);

  const usesPersonalSalary = (account: PensionAccount) =>
    isContributing(account) && (account.contributions.monthlySalaryBase ?? 0) <= 0;
  if (ownSalary <= 0) add("salary", "personal", own.filter(usesPersonalSalary).length);
  if (isCouple && spouseSalary <= 0) {
    add("spouseSalary", "personal", spouse.filter(usesPersonalSalary).length);
  }

  const withoutRates = (accounts: PensionAccount[], salary: number) =>
    accounts.filter(
      (a) => isContributing(a) && contributionSalaryBase(a, salary) > 0 && totalRatePercent(a) === 0,
    ).length;
  add(
    "contributionRates",
    "pension-savings",
    withoutRates(own, ownSalary) + (isCouple ? withoutRates(spouse, spouseSalary) : 0),
  );

  if (profile.personal.gender === null) add("gender", "personal");
  if (isCouple && profile.spouse.gender === null) add("spouseGender", "personal");

  const valuedWithoutGainBasis = (holding: StockHolding) =>
    (holding.quantity ?? 0) > 0 && (holding.currentMarketPriceUSD ?? 0) > 0 && !hasGainBasis(holding);
  add("holdingGain", "equity", profile.equity.holdings.filter(valuedWithoutGainBasis).length);

  return gaps;
}
