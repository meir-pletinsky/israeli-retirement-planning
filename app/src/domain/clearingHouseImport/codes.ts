import type { AccountStatus, Gender, LegacyPolicyModel, MaritalStatus, ProductCategory } from "../../types";
import type { ImportConfidence, ImportWarning } from "./types";

/** Product types (`SUG-MUTZAR`) that carry no retirement balance. */
const NO_BALANCE_PRODUCT_TYPES = new Set([6, 7, 8, 10]);

export function isNoBalanceProduct(productType: number | null): boolean {
  return productType !== null && NO_BALANCE_PRODUCT_TYPES.has(productType);
}

export interface CategoryResolution {
  category: ProductCategory | null;
  confidence: ImportConfidence;
  warning?: ImportWarning;
}

export interface ProductCategoryHints {
  /** `SUG-POLISA`: 1 = classic, 2 = preferred (adif), 3 = 2004+, 4 = risk only. */
  policyType?: number | null;
  /** `SUG-TOCHNIT-O-CHESHBON`: 1 = employee, 2 = self-employed, 3 = controlling shareholder, 4 = other, 5 = individual. */
  planType?: number | null;
  /** True when any balance row is paying or non-paying annuity (`KOD-SUG-ITRA` in {2, 3}). */
  hasAnnuityBalance?: boolean;
  /** True when any retirement projection carries a positive `MEKADEM-MOVTACH-LEPRISHA`. */
  hasGuaranteedFactor?: boolean;
  /** Four-digit year parsed from `TAARICH-HITZTARFUT-MUTZAR`, if plausible. */
  joinYear?: number | null;
}

/**
 * Insurers emit `SUG-MUTZAR = 5` ("pure savings insurance policy") both for modern individual
 * Polisot Hisachon and for savings-only / paid-up managers' insurance policies without a risk rider.
 * Any pension-policy indicator below identifies the latter.
 */
function hasManagersInsuranceIndicators(hints?: ProductCategoryHints): boolean {
  if (!hints) return false;
  if (hints.policyType === 1 || hints.policyType === 2) return true;
  if (hints.planType === 1 || hints.planType === 2 || hints.planType === 3) return true;
  if (hints.hasAnnuityBalance || hints.hasGuaranteedFactor) return true;
  if (hints.joinYear !== null && hints.joinYear !== undefined && hints.joinYear < 2004) return true;
  return false;
}

/**
 * `SUG-MUTZAR` (+ `SUG-KEREN-PENSIA` for pension funds) to the app's product category.
 * `isOldPension` is `PENSIA-VATIKA-O-HADASHA`: an old fund reports kind 1, which is a known case, so it is
 * suggested as "derived" (pre-selected on the review screen) with an explanatory note.
 */
export function resolveProductCategory(
  productType: number | null,
  pensionKind: number | null,
  isOldPension = false,
  hints?: ProductCategoryHints,
): CategoryResolution {
  switch (productType) {
    case 1:
      return { category: "managersInsurance", confidence: "official" };
    case 5:
      if (hasManagersInsuranceIndicators(hints)) {
        return { category: "managersInsurance", confidence: "derived" };
      }
      return { category: "financialSavingsPolicy", confidence: "official" };
    case 3:
      return { category: "providentFund", confidence: "official" };
    case 4:
      return { category: "studyFund", confidence: "official" };
    case 9:
      return { category: "investmentProvidentFund", confidence: "official" };
    case 2:
      if (pensionKind === 2) return { category: "comprehensivePension", confidence: "official" };
      if (pensionKind === 3) return { category: "generalPension", confidence: "official" };
      if (pensionKind === 1) {
        if (isOldPension) {
          return { category: "generalPension", confidence: "derived", warning: { code: "oldPensionFund" } };
        }
        return { category: "generalPension", confidence: "uncertain", warning: { code: "pensionTypeBasic" } };
      }
      return { category: null, confidence: "uncertain", warning: { code: "pensionTypeUnknown" } };
    default:
      return { category: null, confidence: "uncertain", warning: { code: "productTypeUnknown" } };
  }
}

export type StatusResolution =
  | { kind: "status"; value: AccountStatus }
  | { kind: "skip" }
  | { kind: "unknown" };

/** `STATUS-POLISA-O-CHESHBON`. `payingAnnuity` is never inferred: no sample exists. */
export function resolveStatus(code: number | null): StatusResolution {
  switch (code) {
    case 1:
      return { kind: "status", value: "activeContributing" };
    case 2:
    case 6:
    case 7:
      return { kind: "status", value: "paidUpFrozen" };
    case 3:
    case 4:
    case 10:
      return { kind: "skip" };
    default:
      return { kind: "unknown" };
  }
}

/** `SUG-POLISA` for managers' insurance (including savings-only `SUG-MUTZAR = 5` policies), plus explicit `"oldPensionFund"` for `PENSIA-VATIKA-O-HADASHA=1`. */
export function resolveLegacyPolicyModel(
  productType: number | null,
  policyType: number | null,
  isOldPension: boolean,
  resolvedCategory: ProductCategory | null = null,
): LegacyPolicyModel | null {
  if (isOldPension) return "oldPensionFund";
  if (productType !== 1 && resolvedCategory !== "managersInsurance") return null;
  if (policyType === 2) return "adif";
  return policyType === null ? null : "none";
}

export function resolveGender(code: number | null): Gender | null {
  if (code === 1) return "male";
  if (code === 2) return "female";
  return null;
}

export function resolveMaritalStatus(code: number | null): MaritalStatus | null {
  switch (code) {
    case 1:
      return "single";
    case 2:
      return "married";
    case 3:
      return "divorced";
    case 4:
      return "widowed";
    default:
      return null;
  }
}

/** Deposit types (`SUG-HAFRASHA`) grouped by who pays and what they fund. */
export const EMPLOYEE_DEPOSIT_TYPES = [2, 8];
export const EMPLOYER_DEPOSIT_TYPES = [3, 9];
export const SEVERANCE_DEPOSIT_TYPE = 1;
/** Types known to be informational (section 47, loss-of-work-capacity premium). */
export const INFORMATIONAL_DEPOSIT_TYPES = [4, 5];
/** Depositors (`SUG-HAMAFKID`) whose rows are not ongoing salary-linked deposits. */
export const NON_ONGOING_DEPOSITORS = [4, 5, 6];

/** `SUG-KISUY-BITOCHI` blocks that feed the death and disability amounts. */
export const DEATH_COVER_TYPES = [1, 3];
export const DISABILITY_COVER_TYPES = [2, 4, 5];

export const FEE_FROM_ACCUMULATION = 1;
export const FEE_FROM_DEPOSIT = 2;
export const TRACK_FOR_ACCUMULATION = 1;
export const TRACK_FOR_DEPOSITS = 2;

/** `KOD-SUG-ITRA` (in `PerutYitrot`) and `SUG-ITRA-LETKUFA` (in `PerutYitraLeTkufa`). */
export const PAYOUT_KIND_CAPITAL = 1;
export const PAYOUT_KIND_PAYING_ANNUITY = 2;
export const PAYOUT_KIND_NON_PAYING_ANNUITY = 3;
export const PAYOUT_KIND_CLIENT_CHOICE = 4;

/** `KOD-TECHULAT-SHICHVA` period codes inside `PerutYitraLeTkufa` (CMA Holdings XSD v008/v009). */
export const PRE_2008_LAYER_CODES = new Set([1, 2, 3, 4, 5, 6, 8, 11]);
export const POST_2008_LAYER_CODES = new Set([7, 13, 14]);
/** Period 12 covers 2006–2011 and spans the 2008 reform; disambiguated by `SUG-ITRA-LETKUFA`. */
export const SPANNING_2008_LAYER_CODE = 12;
export const SEVERANCE_LAYER_CODE = 9;
/** Code 10: provider flagged that manual tax-layer calculation is required. */
export const MANUAL_LAYER_CODE = 10;

/** `TIKRAT-HAFKADA-MUTEVET` inside `PerutYitraLeTkufa`: 1 = up to cap (qualifying), 2 = above cap (recognized). */
export const DEPOSIT_CAP_UP_TO = 1;
export const DEPOSIT_CAP_ABOVE = 2;

/** `TIKUN-190` on `HeshbonOPolisa`: 1 = yes, 2 = no. */
export const TIKUN_190_YES = 1;

export const SUPPORTED_SCHEMA_VERSION = 9;
