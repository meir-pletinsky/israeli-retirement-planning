import {
  futureValueOfMonthlyContributions,
  monthlyContributionForAccount,
} from "../domain/contributions";
import {
  realAnnualReturnRate,
  resolveCurrentAge,
  resolveRetirementAge,
  resolveSpouseCurrentAge,
  resolveSpouseRetirementAge,
} from "../domain/profileBasics";
import type { PensionAccount, ProfileData } from "../types";
import {
  annualizedReturn,
  dateToYearMonth,
  exposurePercent,
  inferredRiskFamily,
  ytdReturnThroughMonth,
  type TrackRiskFamily,
} from "./analytics";
import type {
  DatasetKey,
  GemelNetTrack,
  PensionProductsFile,
  PensiaNetTrack,
} from "./format";
import {
  expectedClassificationsForCategory,
  isIraTrack,
  isOldPensionAccount,
  isPubliclyJoinableTrack,
  resolveTrackByRef,
  usesProfitSharingFeeModel,
  type AnyTrack,
  type ResolvedTrack,
} from "./matching";

export const DEFAULT_MIN_AUM_MILLIONS = 100;

export type SwitchabilityTier = "locked" | "amber" | "green";

export type SwitchabilityReason =
  | "payingAnnuity"
  | "oldPensionFund"
  | "guaranteedFactor"
  | "legacyPolicyModel"
  | "financialSavingsTax"
  | "activeInsuranceCover"
  | "activePensionOrInsurance"
  | "activeLoan"
  | "clean";

export interface SwitchabilityAssessment {
  tier: SwitchabilityTier;
  reasons: SwitchabilityReason[];
  /** Whether an external provider transfer (`ניוד`) is allowed without destroying guaranteed rights/tax deferral. */
  allowsExternalTransfer: boolean;
  /** Whether switching investment track within the same fund/policy is possible. */
  allowsInternalTrackSwitch: boolean;
  /** Whether negotiating management fees is meaningful for this account. */
  allowsFeeNegotiation: boolean;
  /** Active loan blocks external transfer until repaid. */
  hasActiveLoan: boolean;
}

function hasActiveInsuranceCover(account: PensionAccount): boolean {
  const { deathCoverageAmount, monthlyDisabilityAmount, monthlySurvivorsSpousePension } =
    account.insuranceCoverages;
  return (
    (deathCoverageAmount ?? 0) > 0 ||
    (monthlyDisabilityAmount ?? 0) > 0 ||
    (monthlySurvivorsSpousePension ?? 0) > 0
  );
}

/**
 * Classifies an account into the 3-tier Israeli regulatory switchability gate:
 * - **locked**: paying annuity, old pension fund, guaranteed conversion factor, legacy guaranteed/profit-sharing policy,
 *   or financial savings policy (for external moves — 25% real capital-gains tax trigger).
 * - **amber**: active contributing pension/managers insurance or active disability/survivors/death cover
 *   (new underwriting + 60-month pre-existing qualifying period on external transfer).
 * - **green**: study fund, provident / investment provident fund, IRA, or paid-up/frozen account without protected rights.
 */
export function assessSwitchability(account: PensionAccount): SwitchabilityAssessment {
  const reasons: SwitchabilityReason[] = [];
  const hasActiveLoan = account.hasActiveLoan === true;

  if (account.accountStatus === "payingAnnuity") {
    reasons.push("payingAnnuity");
  }
  if (isOldPensionAccount(account)) {
    reasons.push("oldPensionFund");
  }
  if (reasons.length > 0) {
    return {
      tier: "locked",
      reasons,
      allowsExternalTransfer: false,
      allowsInternalTrackSwitch: false,
      allowsFeeNegotiation: false,
      hasActiveLoan,
    };
  }

  if (account.annuityParameters.hasGuaranteedFactor) {
    reasons.push("guaranteedFactor");
  }
  if (account.legacyPolicyModel !== null && account.legacyPolicyModel !== "none") {
    reasons.push("legacyPolicyModel");
  }
  if (reasons.length > 0) {
    const isBudgetary = account.legacyPolicyModel === "budgetary";
    return {
      tier: "locked",
      reasons,
      allowsExternalTransfer: false,
      allowsInternalTrackSwitch: !isBudgetary,
      allowsFeeNegotiation: !isBudgetary,
      hasActiveLoan,
    };
  }

  if (account.productCategory === "financialSavingsPolicy") {
    return {
      tier: "locked",
      reasons: ["financialSavingsTax"],
      allowsExternalTransfer: false,
      allowsInternalTrackSwitch: true,
      allowsFeeNegotiation: true,
      hasActiveLoan,
    };
  }

  const activeCover = hasActiveInsuranceCover(account);
  const isActivePensionOrInsurance =
    account.accountStatus === "activeContributing" &&
    (account.productCategory === "comprehensivePension" || account.productCategory === "managersInsurance");

  if (activeCover || isActivePensionOrInsurance) {
    if (activeCover) reasons.push("activeInsuranceCover");
    if (isActivePensionOrInsurance) reasons.push("activePensionOrInsurance");
    if (hasActiveLoan) reasons.push("activeLoan");
    return {
      tier: "amber",
      reasons,
      allowsExternalTransfer: true,
      allowsInternalTrackSwitch: true,
      allowsFeeNegotiation: true,
      hasActiveLoan,
    };
  }

  if (hasActiveLoan) {
    reasons.push("activeLoan");
  } else {
    reasons.push("clean");
  }

  return {
    tier: "green",
    reasons,
    allowsExternalTransfer: true,
    allowsInternalTrackSwitch: true,
    allowsFeeNegotiation: true,
    hasActiveLoan,
  };
}

// ---------------------------------------------------------------------------
// Cross-check engine
// ---------------------------------------------------------------------------

export type CrossCheckKind =
  | "feeAboveTrackAverage"
  | "profitSharingFeeCaveat"
  | "sameTrackFeeSpread"
  | "feeDiscountExpiring"
  | "feeDiscountExpired"
  | "ytdReturnMismatch"
  | "closedOrMissingTrack"
  | "categoryMismatch"
  | "actuarialDeficit";

export interface CrossCheckFinding {
  id: string;
  accountId: string;
  severity: "warning" | "info";
  kind: CrossCheckKind;
  /** Structured numeric/string parameters for i18n formatting. */
  params: Record<string, string | number>;
}

export interface CrossCheckOptions {
  /** Reference date for fee-discount expiry checks; defaults to `new Date()`. */
  now?: Date;
  /** Optional map of `reportId -> reportDate (yyyy-mm-dd)` for date-aligned YTD comparisons. */
  reportDatesById?: ReadonlyMap<string, string | null>;
}

const ACCUMULATION_FEE_TOLERANCE = 0.05;
const DEPOSIT_FEE_TOLERANCE = 0.1;
const YTD_MISMATCH_TOLERANCE_PP = 2.5;
const DISCOUNT_EXPIRY_WINDOW_DAYS = 180;
const ACTUARIAL_DEFICIT_THRESHOLD = -0.15;

/**
 * Runs deterministic cross-checks across all pension accounts against `pension-products.json`.
 * Old pension funds (`legacyPolicyModel === "oldPensionFund"`) are intentionally exempt from
 * track/fee alerts, and participating profit-sharing insurance policies avoid false fixed-vs-combined
 * management-fee comparisons.
 */
export function runPortfolioCrossChecks(
  accounts: readonly PensionAccount[],
  data: PensionProductsFile,
  options: CrossCheckOptions = {},
): CrossCheckFinding[] {
  const now = options.now ?? new Date();
  const findings: CrossCheckFinding[] = [];

  // Group linked accounts by exact (dataset, trackId) for same-track fee spread checks.
  const byTrackKey = new Map<string, { account: PensionAccount; resolved: ResolvedTrack }[]>();

  for (const account of accounts) {
    if (isOldPensionAccount(account)) continue;

    // 1. Fee discount expiry check (works even without a linked track)
    const endDateStr = account.investmentAndFees.feeDiscountEndDate;
    if (endDateStr) {
      const endMs = Date.parse(endDateStr);
      if (!Number.isNaN(endMs)) {
        const daysRemaining = Math.ceil((endMs - now.getTime()) / (24 * 60 * 60 * 1000));
        if (daysRemaining < 0) {
          findings.push({
            id: `${account.id}:feeDiscountExpired`,
            accountId: account.id,
            severity: "warning",
            kind: "feeDiscountExpired",
            params: { date: endDateStr },
          });
        } else if (daysRemaining <= DISCOUNT_EXPIRY_WINDOW_DAYS) {
          findings.push({
            id: `${account.id}:feeDiscountExpiring`,
            accountId: account.id,
            severity: "warning",
            kind: "feeDiscountExpiring",
            params: { date: endDateStr, days: daysRemaining },
          });
        }
      }
    }

    if (!account.pensionProductRef) continue;
    const resolved = resolveTrackByRef(data, account.pensionProductRef);

    // 2. Closed / missing track check
    if (!resolved) {
      findings.push({
        id: `${account.id}:closedOrMissingTrack`,
        accountId: account.id,
        severity: "warning",
        kind: "closedOrMissingTrack",
        params: {
          dataset: account.pensionProductRef.dataset,
          trackId: account.pensionProductRef.trackId,
        },
      });
      continue;
    }

    const trackKey = `${resolved.dataset}:${resolved.track.id}`;
    const bucket = byTrackKey.get(trackKey) ?? [];
    bucket.push({ account, resolved });
    byTrackKey.set(trackKey, bucket);

    // 3. Category vs CMA classification sanity check
    if (account.productCategory && resolved.track.classification) {
      const expected = expectedClassificationsForCategory(account.productCategory);
      if (expected.length > 0 && !expected.includes(resolved.track.classification)) {
        findings.push({
          id: `${account.id}:categoryMismatch`,
          accountId: account.id,
          severity: "warning",
          kind: "categoryMismatch",
          params: {
            classification: resolved.track.classification,
            trackName: resolved.track.name,
          },
        });
      }
    }

    // 4. Fee benchmark vs published track average (with profit-sharing guard)
    const profitSharing = usesProfitSharingFeeModel(account, resolved);
    if (profitSharing && resolved.dataset === "bituachNet") {
      findings.push({
        id: `${account.id}:profitSharingFeeCaveat`,
        accountId: account.id,
        severity: "info",
        kind: "profitSharingFeeCaveat",
        params: {
          publishedFee: resolved.track.managementFee !== null ? resolved.track.managementFee.toFixed(2) : "—",
        },
      });
    } else {
      const userAcc = account.investmentAndFees.feeFromAccumulationPercent;
      const trackAcc = resolved.track.managementFee;
      const userDep = account.investmentAndFees.feeFromDepositPercent;
      const trackDep = resolved.track.depositFee;

      const accAbove =
        userAcc !== null && trackAcc !== null && userAcc - trackAcc >= ACCUMULATION_FEE_TOLERANCE;
      const depAbove =
        userDep !== null && trackDep !== null && userDep - trackDep >= DEPOSIT_FEE_TOLERANCE;

      if (accAbove || depAbove) {
        findings.push({
          id: `${account.id}:feeAboveTrackAverage`,
          accountId: account.id,
          severity: "warning",
          kind: "feeAboveTrackAverage",
          params: {
            userAcc: userAcc !== null ? userAcc.toFixed(2) : "—",
            trackAcc: trackAcc !== null ? trackAcc.toFixed(2) : "—",
            userDep: userDep !== null ? userDep.toFixed(2) : "—",
            trackDep: trackDep !== null ? trackDep.toFixed(2) : "—",
          },
        });
      }
    }

    // 5. Date-aligned YTD return sanity check
    const reportedYtd = account.investmentAndFees.reportedYtdReturnPercent;
    if (reportedYtd !== null) {
      const reportDate = account.reportId ? options.reportDatesById?.get(account.reportId) ?? null : null;
      const targetMonth = dateToYearMonth(reportDate) ?? resolved.newestMonth;
      const aligned = ytdReturnThroughMonth(resolved.months, resolved.track.monthlyYield, targetMonth);
      if (aligned !== null) {
        const annualFee = account.investmentAndFees.feeFromAccumulationPercent ?? resolved.track.managementFee ?? 0;
        const expectedNetYtd = aligned.grossYtdPercent - (annualFee * aligned.monthCount) / 12;
        const diff = Math.abs(reportedYtd - expectedNetYtd);
        if (diff > YTD_MISMATCH_TOLERANCE_PP) {
          findings.push({
            id: `${account.id}:ytdReturnMismatch`,
            accountId: account.id,
            severity: "info",
            kind: "ytdReturnMismatch",
            params: {
              reported: reportedYtd.toFixed(2),
              expected: expectedNetYtd.toFixed(2),
              months: aligned.monthCount,
            },
          });
        }
      }
    }

    // 6. Pensia-Net actuarial deficit notice
    if (resolved.dataset === "pensiaNet") {
      const pensia = resolved.track as PensiaNetTrack;
      if (pensia.actuarialAdjustment !== null && pensia.actuarialAdjustment <= ACTUARIAL_DEFICIT_THRESHOLD) {
        findings.push({
          id: `${account.id}:actuarialDeficit`,
          accountId: account.id,
          severity: "info",
          kind: "actuarialDeficit",
          params: {
            adjustment: pensia.actuarialAdjustment.toFixed(2),
          },
        });
      }
    }
  }

  // 7. Cross-account same-track fee spread check
  for (const entries of byTrackKey.values()) {
    const withFees = entries.filter(
      (entry) =>
        entry.account.investmentAndFees.feeFromAccumulationPercent !== null &&
        !usesProfitSharingFeeModel(entry.account, entry.resolved),
    );
    if (withFees.length < 2) continue;
    let lowest = withFees[0];
    for (const entry of withFees) {
      if (
        (entry.account.investmentAndFees.feeFromAccumulationPercent ?? Infinity) <
        (lowest.account.investmentAndFees.feeFromAccumulationPercent ?? Infinity)
      ) {
        lowest = entry;
      }
    }
    const lowFee = lowest.account.investmentAndFees.feeFromAccumulationPercent!;
    for (const entry of withFees) {
      const fee = entry.account.investmentAndFees.feeFromAccumulationPercent!;
      if (fee - lowFee >= ACCUMULATION_FEE_TOLERANCE) {
        findings.push({
          id: `${entry.account.id}:sameTrackFeeSpread`,
          accountId: entry.account.id,
          severity: "warning",
          kind: "sameTrackFeeSpread",
          params: {
            higherFee: fee.toFixed(2),
            lowerFee: lowFee.toFixed(2),
            trackName: entry.resolved.track.name,
          },
        });
      }
    }
  }

  return findings;
}

// ---------------------------------------------------------------------------
// Lifetime shekel fee-impact simulation
// ---------------------------------------------------------------------------

export interface FeeSavingsImpact {
  /** Extra projected balance at retirement in today's NIS (can be negative if target fees are higher). */
  extraAtRetirementIls: number;
  /** Approximate monthly retirement-income delta in today's NIS (amortized over retirement horizon). */
  estimatedMonthlyDeltaIls: number;
  /** First-year fee savings in today's NIS based on current balance and annual deposits. */
  annualFeeSavingsTodayIls: number;
  /** Years to owner's retirement used for the simulation. */
  yearsToRetirement: number;
}

function ownerYearsToRetirement(account: PensionAccount, profile: ProfileData): {
  years: number;
  retirementAge: number;
  monthlySalary: number;
} {
  if (account.owner === "spouse") {
    const age = resolveSpouseCurrentAge(profile);
    const retirementAge = resolveSpouseRetirementAge(profile, "standard");
    return {
      years: Math.max(retirementAge - age, 0),
      retirementAge,
      monthlySalary: profile.spouse.monthlyGrossSalary ?? 0,
    };
  }
  const age = resolveCurrentAge(profile);
  const retirementAge = resolveRetirementAge(profile, "standard");
  return {
    years: Math.max(retirementAge - age, 0),
    retirementAge,
    monthlySalary: profile.personal.monthlyGrossSalary ?? 0,
  };
}

function projectBalanceWithFees(
  balance: number,
  monthlyContrib: number,
  realReturn: number,
  accFeePct: number,
  depFeePct: number,
  years: number,
): number {
  if (years <= 0) return balance;
  const netRate = Math.max(realReturn - accFeePct / 100, -0.95);
  const netMonthly = monthlyContrib * Math.max(1 - depFeePct / 100, 0);
  const grownBalance = balance * Math.pow(1 + netRate, years);
  const grownContribs = futureValueOfMonthlyContributions(netMonthly, netRate, years);
  return grownBalance + grownContribs;
}

/**
 * Estimates the lifetime shekel impact (in today's money) of changing an account's accumulation
 * and/or deposit management fees, using the household's real return assumption and ongoing deposits.
 */
export function simulateFeeSavingsImpact(
  account: PensionAccount,
  profile: ProfileData,
  targetAccumulationFeePct: number | null,
  targetDepositFeePct: number | null,
): FeeSavingsImpact {
  const balance = Math.max(account.totalAccumulatedBalance ?? 0, 0);
  const { years, retirementAge, monthlySalary } = ownerYearsToRetirement(account, profile);
  const monthlyContrib = monthlyContributionForAccount(account, monthlySalary);
  const realReturn = realAnnualReturnRate(profile.assumptions);

  const currentAcc = Math.max(account.investmentAndFees.feeFromAccumulationPercent ?? 0, 0);
  const currentDep = Math.max(account.investmentAndFees.feeFromDepositPercent ?? 0, 0);
  const nextAcc = targetAccumulationFeePct !== null ? Math.max(targetAccumulationFeePct, 0) : currentAcc;
  const nextDep = targetDepositFeePct !== null ? Math.max(targetDepositFeePct, 0) : currentDep;

  const currentProjected = projectBalanceWithFees(balance, monthlyContrib, realReturn, currentAcc, currentDep, years);
  const targetProjected = projectBalanceWithFees(balance, monthlyContrib, realReturn, nextAcc, nextDep, years);
  const extraAtRetirementIls = Math.round(targetProjected - currentProjected);

  const retirementMonths = Math.max((profile.assumptions.planningHorizonAge - retirementAge) * 12, 120);
  const monthlyRate = Math.pow(1 + realReturn, 1 / 12) - 1;
  const annuityDivisor =
    Math.abs(monthlyRate) < 1e-9
      ? retirementMonths
      : (1 - Math.pow(1 + monthlyRate, -retirementMonths)) / monthlyRate;
  const estimatedMonthlyDeltaIls = Math.round(extraAtRetirementIls / annuityDivisor);

  const annualFeeSavingsTodayIls = Math.round(
    balance * ((currentAcc - nextAcc) / 100) + monthlyContrib * 12 * ((currentDep - nextDep) / 100),
  );

  return {
    extraAtRetirementIls,
    estimatedMonthlyDeltaIls,
    annualFeeSavingsTodayIls,
    yearsToRetirement: years,
  };
}

// ---------------------------------------------------------------------------
// Deal Finder — peer filtering, same-provider actions, external alternatives
// ---------------------------------------------------------------------------

export interface PeerTrackComparison {
  resolved: ResolvedTrack;
  isCurrentTrack: boolean;
  isSameProvider: boolean;
  managementFee: number | null;
  depositFee: number | null;
  ytdYield: number | null;
  annualized3Yr: number | null;
  annualized5Yr: number | null;
  /** Rough net 3-year annualized return (`annualized3Yr - managementFee`); clearly labeled in UI. */
  netAnnualized3Yr: number | null;
  sharpeRatio: number | null;
  standardDeviation: number | null;
  stockExposurePct: number | null;
  foreignExposurePct: number | null;
  totalAssetsMillions: number | null;
  actuarialAdjustment: number | null;
  /** Simulated lifetime shekel delta compared to the account's current fees. */
  feeImpact: FeeSavingsImpact | null;
}

export interface SameProviderAction {
  kind: "matchOwnLowerFee" | "negotiateToTrackAverage";
  currentFeePct: number;
  targetFeePct: number;
  targetDepositFeePct: number | null;
  feeImpact: FeeSavingsImpact;
}

export interface PeerGroupStats {
  peerCount: number;
  excludedByAumCount: number;
  medianManagementFee: number | null;
  medianAnnualized3Yr: number | null;
  medianAnnualized5Yr: number | null;
  riskFamily: TrackRiskFamily | null;
  specializationLabel: string | null;
}

export interface AccountDealAnalysis {
  accountId: string;
  linked: ResolvedTrack | null;
  switchability: SwitchabilityAssessment;
  /** True when fixed-fee vs published-fee comparison is suppressed due to participating profit-sharing. */
  profitSharingFeeCaveat: boolean;
  sameProviderActions: SameProviderAction[];
  /** Alternative tracks at the exact same provider/fund (zero underwriting friction). */
  sameProviderTracks: PeerTrackComparison[];
  /** Comparable external peer tracks across other providers (gated by `switchability`). */
  externalPeers: PeerTrackComparison[];
  /** Current track summary metrics for side-by-side comparison. */
  currentMetrics: PeerTrackComparison | null;
  peerStats: PeerGroupStats;
}

export interface DealFinderOptions {
  /** Minimum AUM in NIS millions for peer candidates (default: 100). */
  minAumMillions?: number;
  /** Max external peer candidates to return (default: 15). */
  maxExternalPeers?: number;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function buildComparison(
  resolved: ResolvedTrack,
  account: PensionAccount,
  profile: ProfileData,
  currentRef: { dataset: DatasetKey; trackId: number } | null,
  currentManagerId: string | null,
  skipFeeImpact: boolean,
): PeerTrackComparison {
  const { track, dataset } = resolved;
  const ann3 = annualizedReturn(track.yield3Years, 3);
  const ann5 = annualizedReturn(track.yield5Years, 5);
  const netAnn3 = ann3 !== null && track.managementFee !== null ? ann3 - track.managementFee : null;
  const isCurrent = currentRef !== null && currentRef.dataset === dataset && currentRef.trackId === track.id;

  const canSimulate =
    !skipFeeImpact &&
    !isCurrent &&
    (account.investmentAndFees.feeFromAccumulationPercent !== null ||
      account.investmentAndFees.feeFromDepositPercent !== null) &&
    (track.managementFee !== null || track.depositFee !== null);

  return {
    resolved,
    isCurrentTrack: isCurrent,
    isSameProvider: currentManagerId !== null && track.managerId === currentManagerId,
    managementFee: track.managementFee,
    depositFee: track.depositFee,
    ytdYield: track.yearToDateYield,
    annualized3Yr: ann3,
    annualized5Yr: ann5,
    netAnnualized3Yr: netAnn3,
    sharpeRatio: track.sharpeRatio,
    standardDeviation: track.standardDeviation,
    stockExposurePct: exposurePercent(track.stockExposure, track.totalAssets),
    foreignExposurePct: exposurePercent(track.foreignExposure, track.totalAssets),
    totalAssetsMillions: track.totalAssets,
    actuarialAdjustment:
      dataset === "pensiaNet" ? (track as PensiaNetTrack).actuarialAdjustment : null,
    feeImpact: canSimulate
      ? simulateFeeSavingsImpact(account, profile, track.managementFee, track.depositFee)
      : null,
  };
}

function isSamePeerGroup(
  dataset: DatasetKey,
  anchor: AnyTrack,
  candidate: AnyTrack,
  anchorFamily: TrackRiskFamily,
  accountIsIra: boolean,
): boolean {
  if (candidate.classification !== anchor.classification) return false;
  if (!isPubliclyJoinableTrack(dataset, candidate)) return false;

  const candidateIsIra = isIraTrack(candidate);
  if (accountIsIra !== candidateIsIra) return false;

  if (dataset === "gemelNet") {
    const a = anchor as GemelNetTrack;
    const c = candidate as GemelNetTrack;
    if (a.specialization && c.specialization && a.specialization !== c.specialization) return false;
    if (a.subSpecialization && c.subSpecialization && a.subSpecialization !== c.subSpecialization) return false;
    return true;
  }

  return inferredRiskFamily(dataset, candidate) === anchorFamily;
}

/**
 * Analyzes a single pension account for zero-friction same-provider actions and apples-to-apples
 * peer alternatives, respecting the 3-tier Israeli switchability gate, IRA exclusion, public-only
 * filtering, AUM floor, and participating profit-sharing caveats.
 */
export function analyzeAccountDeals(
  account: PensionAccount,
  profile: ProfileData,
  data: PensionProductsFile,
  options: DealFinderOptions = {},
): AccountDealAnalysis {
  const minAum = options.minAumMillions ?? DEFAULT_MIN_AUM_MILLIONS;
  const maxExternalPeers = options.maxExternalPeers ?? 15;
  const switchability = assessSwitchability(account);
  const linked = resolveTrackByRef(data, account.pensionProductRef);
  const profitSharingFeeCaveat = usesProfitSharingFeeModel(account, linked);

  const emptyStats: PeerGroupStats = {
    peerCount: 0,
    excludedByAumCount: 0,
    medianManagementFee: null,
    medianAnnualized3Yr: null,
    medianAnnualized5Yr: null,
    riskFamily: null,
    specializationLabel: null,
  };

  if (!linked || (switchability.tier === "locked" && !switchability.allowsFeeNegotiation && !switchability.allowsInternalTrackSwitch)) {
    return {
      accountId: account.id,
      linked,
      switchability,
      profitSharingFeeCaveat,
      sameProviderActions: [],
      sameProviderTracks: [],
      externalPeers: [],
      currentMetrics: linked
        ? buildComparison(linked, account, profile, linked.ref, linked.track.managerId, profitSharingFeeCaveat)
        : null,
      peerStats: emptyStats,
    };
  }

  const currentMetrics = buildComparison(
    linked,
    account,
    profile,
    linked.ref,
    linked.track.managerId,
    profitSharingFeeCaveat,
  );

  // 1. Zero-friction same-provider actions
  const sameProviderActions: SameProviderAction[] = [];
  const userAccFee = account.investmentAndFees.feeFromAccumulationPercent;
  const userDepFee = account.investmentAndFees.feeFromDepositPercent;

  if (switchability.allowsFeeNegotiation && !profitSharingFeeCaveat && userAccFee !== null) {
    // Action A: match lower rate the user already has on another account in the exact same track
    const lowerOwnFees = profile.pensionSavings.accounts
      .filter(
        (other) =>
          other.id !== account.id &&
          other.pensionProductRef?.dataset === linked.dataset &&
          other.pensionProductRef?.trackId === linked.track.id &&
          other.investmentAndFees.feeFromAccumulationPercent !== null,
      )
      .map((other) => other.investmentAndFees.feeFromAccumulationPercent!);
    const bestOwnFee = lowerOwnFees.length > 0 ? Math.min(...lowerOwnFees) : null;
    if (bestOwnFee !== null && userAccFee - bestOwnFee >= ACCUMULATION_FEE_TOLERANCE) {
      sameProviderActions.push({
        kind: "matchOwnLowerFee",
        currentFeePct: userAccFee,
        targetFeePct: bestOwnFee,
        targetDepositFeePct: null,
        feeImpact: simulateFeeSavingsImpact(account, profile, bestOwnFee, null),
      });
    }

    // Action B: negotiate down to published track average
    const trackAcc = linked.track.managementFee;
    const trackDep = linked.track.depositFee;
    const accGap = trackAcc !== null && userAccFee - trackAcc >= ACCUMULATION_FEE_TOLERANCE;
    const depGap = trackDep !== null && userDepFee !== null && userDepFee - trackDep >= DEPOSIT_FEE_TOLERANCE;
    if (accGap || depGap) {
      const targetAcc = accGap && trackAcc !== null ? trackAcc : userAccFee;
      const targetDep = depGap && trackDep !== null ? trackDep : userDepFee;
      sameProviderActions.push({
        kind: "negotiateToTrackAverage",
        currentFeePct: userAccFee,
        targetFeePct: targetAcc,
        targetDepositFeePct: depGap ? targetDep : null,
        feeImpact: simulateFeeSavingsImpact(account, profile, targetAcc, targetDep),
      });
    }
  }

  // 2. Internal tracks at the same provider (and same pension fund for pensiaNet)
  const accountIsIra = account.productCategory === "iraProvidentFund" || isIraTrack(linked.track);
  const section = data.datasets[linked.dataset];
  const sameProviderTracks: PeerTrackComparison[] = [];

  if (switchability.allowsInternalTrackSwitch) {
    const anchorFundId =
      linked.dataset === "pensiaNet" ? (linked.track as PensiaNetTrack).pensionFundId : null;
    for (const candidate of section.tracks as AnyTrack[]) {
      if (candidate.id === linked.track.id) continue;
      if (candidate.managerId !== linked.track.managerId) continue;
      if (candidate.classification !== linked.track.classification) continue;
      if (anchorFundId && (candidate as PensiaNetTrack).pensionFundId !== anchorFundId) continue;
      if (!isPubliclyJoinableTrack(linked.dataset, candidate)) continue;
      if (accountIsIra !== isIraTrack(candidate)) continue;
      if ((candidate.totalAssets ?? 0) < minAum) continue;

      const resolvedCandidate = resolveTrackByRef(data, { dataset: linked.dataset, trackId: candidate.id });
      if (!resolvedCandidate) continue;
      sameProviderTracks.push(
        buildComparison(
          resolvedCandidate,
          account,
          profile,
          linked.ref,
          linked.track.managerId,
          profitSharingFeeCaveat,
        ),
      );
    }
    sameProviderTracks.sort(
      (a, b) =>
        (b.netAnnualized3Yr ?? b.annualized3Yr ?? -Infinity) -
          (a.netAnnualized3Yr ?? a.annualized3Yr ?? -Infinity) ||
        (a.managementFee ?? Infinity) - (b.managementFee ?? Infinity),
    );
  }

  // 3. Comparable peer group across all providers (stats computed even when external transfer is locked)
  const anchorFamily = inferredRiskFamily(linked.dataset, linked.track);
  const allPeersBeforeAum: AnyTrack[] = [];
  for (const candidate of section.tracks as AnyTrack[]) {
    if (isSamePeerGroup(linked.dataset, linked.track, candidate, anchorFamily, accountIsIra)) {
      allPeersBeforeAum.push(candidate);
    }
  }

  const eligiblePeers = allPeersBeforeAum.filter(
    (candidate) => candidate.id === linked.track.id || (candidate.totalAssets ?? 0) >= minAum,
  );
  const excludedByAumCount = allPeersBeforeAum.length - eligiblePeers.length;

  const peerFees = eligiblePeers
    .map((t) => t.managementFee)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const peerAnn3 = eligiblePeers
    .map((t) => annualizedReturn(t.yield3Years, 3))
    .filter((v): v is number => v !== null);
  const peerAnn5 = eligiblePeers
    .map((t) => annualizedReturn(t.yield5Years, 5))
    .filter((v): v is number => v !== null);

  const gemelAnchor = linked.dataset === "gemelNet" ? (linked.track as GemelNetTrack) : null;
  const specializationLabel = gemelAnchor
    ? [gemelAnchor.specialization, gemelAnchor.subSpecialization].filter(Boolean).join(" · ") || null
    : null;

  const externalPeers: PeerTrackComparison[] = [];
  if (switchability.allowsExternalTransfer) {
    for (const candidate of eligiblePeers) {
      if (candidate.id === linked.track.id) continue;
      if (candidate.managerId === linked.track.managerId) continue;
      const resolvedCandidate = resolveTrackByRef(data, { dataset: linked.dataset, trackId: candidate.id });
      if (!resolvedCandidate) continue;
      externalPeers.push(
        buildComparison(
          resolvedCandidate,
          account,
          profile,
          linked.ref,
          linked.track.managerId,
          profitSharingFeeCaveat,
        ),
      );
    }

    // Rank by guaranteed lifetime fee savings first when available, then rough net 3-yr return, then AUM.
    externalPeers.sort((a, b) => {
      const aNet = a.netAnnualized3Yr ?? a.annualized3Yr ?? -Infinity;
      const bNet = b.netAnnualized3Yr ?? b.annualized3Yr ?? -Infinity;
      const aFee = a.managementFee ?? Infinity;
      const bFee = b.managementFee ?? Infinity;
      if (bNet !== aNet) return bNet - aNet;
      if (aFee !== bFee) return aFee - bFee;
      return (b.totalAssetsMillions ?? 0) - (a.totalAssetsMillions ?? 0);
    });
  }

  return {
    accountId: account.id,
    linked,
    switchability,
    profitSharingFeeCaveat,
    sameProviderActions,
    sameProviderTracks,
    externalPeers: externalPeers.slice(0, maxExternalPeers),
    currentMetrics,
    peerStats: {
      peerCount: eligiblePeers.length,
      excludedByAumCount,
      medianManagementFee: median(peerFees),
      medianAnnualized3Yr: median(peerAnn3),
      medianAnnualized5Yr: median(peerAnn5),
      riskFamily: linked.dataset === "gemelNet" ? null : anchorFamily,
      specializationLabel,
    },
  };
}
