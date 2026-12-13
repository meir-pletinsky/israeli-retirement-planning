import { resolveTrackByRef, type PensionProductsFile } from "../pensionProducts";
import type {
  AccountOwner,
  Gender,
  LegacyPolicyModel,
  PensionAccount,
  ProductCategory,
  ProfileData,
} from "../types";
import { engineNowMs } from "./trace";

export type AdvisorCategoryKey = ProductCategory | "uncategorized";

/**
 * Distinct, accessible (>= 3:1 against white) colours per pension product category.
 * Matches the app's income-band hues where possible and leaves shortfall red (#be123c) reserved.
 */
export const ADVISOR_CATEGORY_COLORS: Record<AdvisorCategoryKey, string> = {
  comprehensivePension: "#0b6e99",
  generalPension: "#2563eb",
  managersInsurance: "#6c7cb4",
  providentFund: "#2aa198",
  investmentProvidentFund: "#0f766e",
  studyFund: "#7a9a3a",
  iraProvidentFund: "#b06f12",
  financialSavingsPolicy: "#9333ea",
  uncategorized: "#64748b",
};

const LEGACY_MODEL_ORDER: readonly LegacyPolicyModel[] = [
  "oldPensionFund",
  "budgetary",
  "profitSharing1992",
  "adif",
  "meitav",
];

const EARLIEST_PLAUSIBLE_JOIN_YEAR = 1950;

export interface AdvisorCategorySlice {
  category: AdvisorCategoryKey;
  /** Number of accounts combined into this category. */
  accountCount: number;
  /** Number of distinct named providers across accounts in this category. */
  providerCount: number;
  /** Share of total positive balance in [0, 1]; 0 when category or total balance is 0. */
  share: number;
  /** True when this category holds positive balance and should be drawn as a pie slice. */
  hasPositiveBalance: boolean;
}

export interface ApproximateTotal {
  /** Order-of-magnitude rounded total in ILS (never the exact balance). */
  roundedIls: number;
  scale: "millions" | "thousands" | "shekels";
  /** Scaled numeric value matching `scale` (e.g. 4.5 for 4,500,000, 750 for 750,000). */
  scaledValue: number;
}

export interface AccountStatusCounts {
  total: number;
  active: number;
  frozen: number;
  payingAnnuity: number;
  unknown: number;
}

export interface AdvisorSpecialFlags {
  /** Distinct legacy policy models present (excluding "none"), in stable display order. */
  legacyModels: LegacyPolicyModel[];
  /** Accounts marked with a guaranteed annuity conversion factor. */
  guaranteedFactorCount: number;
  /** Any account carries a positive pre-2008 capital balance layer. */
  hasPre2008Capital: boolean;
  /** Any account carries a positive Tikun 190 capital balance layer. */
  hasTikun190Capital: boolean;
  /** Any account carries a positive severance balance layer. */
  hasSeveranceLayer: boolean;
  /** Accounts carrying an active loan (blocks external transfers). */
  activeLoanCount: number;
  /** Any account includes death, disability, or survivors' insurance coverage. */
  hasInsuranceCoverages: boolean;
}

/**
 * Privacy-safe overview of one person's pension & savings portfolio for quoting with an advisor.
 * Contains no exact balances, provider names, policy numbers, or personal identifiers.
 */
export interface AdvisorSummary {
  gender: Gender | null;
  age: number | null;
  /** Approximate calendar year of birth derived from age, null when age is missing. */
  approximateBirthYear: number | null;
  /** Earliest valid join year across the person's accounts, null when none recorded. */
  earliestJoinYear: number | null;
  /** Derived pension/career seniority in years since `earliestJoinYear`, null when unknown. */
  seniorityYears: number | null;
  /** Distinct named providers across all of this person's accounts. */
  totalProviders: number;
  statuses: AccountStatusCounts;
  /** Order-of-magnitude rounded total, or null when total balance is 0. */
  approximateTotal: ApproximateTotal | null;
  /** Category slices sorted largest-share first, with zero-balance categories last. */
  categories: AdvisorCategorySlice[];
  /** True when at least one category has a positive balance to plot in the pie chart. */
  hasChartData: boolean;
  flags: AdvisorSpecialFlags;
}

export interface AdvisorSummaryOptions {
  /** Calendar year used to derive approximate birth year and seniority; defaults to engine clock year. */
  referenceYear?: number;
  /** Optional published pension-products catalogue used as provider-name fallback for linked accounts. */
  pensionProducts?: PensionProductsFile | null;
}

/**
 * Rounds a total ILS amount to a coarse order-of-magnitude figure suitable for advisor scoping
 * without disclosing exact wealth.
 */
export function roundApproximateTotal(totalIls: number): ApproximateTotal | null {
  if (!Number.isFinite(totalIls) || totalIls <= 0) return null;

  if (totalIls < 10_000) {
    const rounded = Math.max(1_000, Math.round(totalIls / 1_000) * 1_000);
    return { roundedIls: rounded, scale: "shekels", scaledValue: rounded };
  }
  if (totalIls < 100_000) {
    const rounded = Math.round(totalIls / 10_000) * 10_000;
    return { roundedIls: rounded, scale: "thousands", scaledValue: rounded / 1_000 };
  }
  if (totalIls < 500_000) {
    const rounded = Math.round(totalIls / 50_000) * 50_000;
    return { roundedIls: rounded, scale: "thousands", scaledValue: rounded / 1_000 };
  }
  if (totalIls < 950_000) {
    const rounded = Math.round(totalIls / 100_000) * 100_000;
    return { roundedIls: rounded, scale: "thousands", scaledValue: rounded / 1_000 };
  }
  if (totalIls < 2_000_000) {
    const rounded = Math.round(totalIls / 100_000) * 100_000;
    return { roundedIls: rounded, scale: "millions", scaledValue: Number((rounded / 1_000_000).toFixed(1)) };
  }
  if (totalIls < 10_000_000) {
    const rounded = Math.round(totalIls / 500_000) * 500_000;
    return { roundedIls: rounded, scale: "millions", scaledValue: Number((rounded / 1_000_000).toFixed(1)) };
  }
  const rounded = Math.round(totalIls / 1_000_000) * 1_000_000;
  return { roundedIls: rounded, scale: "millions", scaledValue: Math.round(rounded / 1_000_000) };
}

function normalizeProviderKey(
  account: PensionAccount,
  pensionProducts: PensionProductsFile | null,
): string | null {
  let raw = account.providerName.trim();
  if (!raw && pensionProducts && account.pensionProductRef) {
    const linked = resolveTrackByRef(pensionProducts, account.pensionProductRef);
    raw = linked?.company?.name?.trim() ?? "";
  }
  if (!raw) return null;
  const normalized = raw
    .toLowerCase()
    .replace(/["'״׳.,\-()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return normalized || null;
}

function parseJoinYear(joinDate: string | null, referenceYear: number): number | null {
  if (!joinDate) return null;
  const match = /^(\d{4})-\d{2}-\d{2}/.exec(joinDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  if (year < EARLIEST_PLAUSIBLE_JOIN_YEAR || year > referenceYear) return null;
  return year;
}

function hasAnyInsuranceCoverage(account: PensionAccount): boolean {
  const { insuranceCoverages: cov } = account;
  return (
    (cov.deathCoverageAmount ?? 0) > 0 ||
    (cov.monthlyDisabilityAmount ?? 0) > 0 ||
    (cov.monthlyRiskDeduction ?? 0) > 0 ||
    (cov.monthlySurvivorsSpousePension ?? 0) > 0 ||
    (cov.survivorSpousePercent ?? 0) > 0
  );
}

/** Builds a privacy-safe advisor summary for one person ("self" or "spouse"). */
export function buildAdvisorSummary(
  profile: ProfileData,
  person: AccountOwner,
  options: AdvisorSummaryOptions = {},
): AdvisorSummary {
  const referenceYear = options.referenceYear ?? new Date(engineNowMs()).getUTCFullYear();
  const pensionProducts = options.pensionProducts ?? null;

  const ownerData = person === "spouse" ? profile.spouse : profile.personal;
  const accounts = profile.pensionSavings.accounts.filter((account) => account.owner === person);

  const age = ownerData.age !== null && Number.isFinite(ownerData.age) ? ownerData.age : null;
  const approximateBirthYear = age !== null ? referenceYear - Math.round(age) : null;

  const statuses: AccountStatusCounts = {
    total: accounts.length,
    active: 0,
    frozen: 0,
    payingAnnuity: 0,
    unknown: 0,
  };

  const allProviders = new Set<string>();
  const legacySet = new Set<LegacyPolicyModel>();
  let earliestJoinYear: number | null = null;
  let totalPositiveBalance = 0;

  let guaranteedFactorCount = 0;
  let hasPre2008Capital = false;
  let hasTikun190Capital = false;
  let hasSeveranceLayer = false;
  let activeLoanCount = 0;
  let hasInsuranceCoverages = false;

  const buckets = new Map<
    AdvisorCategoryKey,
    { accountCount: number; providers: Set<string>; balance: number }
  >();

  for (const account of accounts) {
    switch (account.accountStatus) {
      case "activeContributing":
        statuses.active += 1;
        break;
      case "paidUpFrozen":
        statuses.frozen += 1;
        break;
      case "payingAnnuity":
        statuses.payingAnnuity += 1;
        break;
      default:
        statuses.unknown += 1;
        break;
    }

    const joinYear = parseJoinYear(account.joinDate, referenceYear);
    if (joinYear !== null && (earliestJoinYear === null || joinYear < earliestJoinYear)) {
      earliestJoinYear = joinYear;
    }

    const providerKey = normalizeProviderKey(account, pensionProducts);
    if (providerKey) allProviders.add(providerKey);

    const balance =
      account.totalAccumulatedBalance !== null &&
      Number.isFinite(account.totalAccumulatedBalance) &&
      account.totalAccumulatedBalance > 0
        ? account.totalAccumulatedBalance
        : 0;
    totalPositiveBalance += balance;

    const category: AdvisorCategoryKey = account.productCategory ?? "uncategorized";
    let bucket = buckets.get(category);
    if (!bucket) {
      bucket = { accountCount: 0, providers: new Set<string>(), balance: 0 };
      buckets.set(category, bucket);
    }
    bucket.accountCount += 1;
    if (providerKey) bucket.providers.add(providerKey);
    bucket.balance += balance;

    if (account.legacyPolicyModel && account.legacyPolicyModel !== "none") {
      legacySet.add(account.legacyPolicyModel);
    }
    if (account.annuityParameters.hasGuaranteedFactor) {
      guaranteedFactorCount += 1;
    }
    if ((account.balanceBreakdown.pre2008CapitalBalance ?? 0) > 0) {
      hasPre2008Capital = true;
    }
    if ((account.balanceBreakdown.tikun190CapitalBalance ?? 0) > 0) {
      hasTikun190Capital = true;
    }
    if ((account.balanceBreakdown.severanceBalance ?? 0) > 0) {
      hasSeveranceLayer = true;
    }
    if (account.hasActiveLoan) {
      activeLoanCount += 1;
    }
    if (hasAnyInsuranceCoverage(account)) {
      hasInsuranceCoverages = true;
    }
  }

  const categories: AdvisorCategorySlice[] = [...buckets.entries()]
    .map(([category, bucket]) => ({
      category,
      accountCount: bucket.accountCount,
      providerCount: bucket.providers.size,
      share: totalPositiveBalance > 0 ? bucket.balance / totalPositiveBalance : 0,
      hasPositiveBalance: bucket.balance > 0,
    }))
    .sort((a, b) => {
      if (b.share !== a.share) return b.share - a.share;
      if (b.accountCount !== a.accountCount) return b.accountCount - a.accountCount;
      return a.category.localeCompare(b.category);
    });

  const legacyModels = LEGACY_MODEL_ORDER.filter((model) => legacySet.has(model));

  return {
    gender: ownerData.gender,
    age,
    approximateBirthYear,
    earliestJoinYear,
    seniorityYears: earliestJoinYear !== null ? Math.max(0, referenceYear - earliestJoinYear) : null,
    totalProviders: allProviders.size,
    statuses,
    approximateTotal: roundApproximateTotal(totalPositiveBalance),
    categories,
    hasChartData: totalPositiveBalance > 0,
    flags: {
      legacyModels,
      guaranteedFactorCount,
      hasPre2008Capital,
      hasTikun190Capital,
      hasSeveranceLayer,
      activeLoanCount,
      hasInsuranceCoverages,
    },
  };
}
