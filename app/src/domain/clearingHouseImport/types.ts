import type {
  AccountStatus,
  AnnuityTaxType,
  Gender,
  LegacyPolicyModel,
  MaritalStatus,
  PensionProductRef,
  ProductCategory,
} from "../../types";

/**
 * How far an imported value can be trusted:
 * - official: read straight from a coded element of the report;
 * - derived: computed from report values (a rate from an amount and a salary);
 * - uncertain: an interpretation the user should confirm, so it starts unticked.
 */
export type ImportConfidence = "official" | "derived" | "uncertain";

export interface ImportedValue<T> {
  value: T;
  confidence: ImportConfidence;
  /** The element the value came from. Names only: never a value or a file name. */
  source: string;
}

export interface ImportedFieldValues {
  providerName: string;
  policyNumber: string;
  productCategory: ProductCategory;
  legacyPolicyModel: LegacyPolicyModel;
  accountStatus: AccountStatus;
  joinDate: string;
  liquidityDate: string;
  totalAccumulatedBalance: number;
  monthlySalaryBase: number;
  employeeRatePercent: number;
  employerRatePercent: number;
  severanceRatePercent: number;
  pre2008CapitalBalance: number;
  post2008AnnuityBalance: number;
  tikun190CapitalBalance: number;
  severanceBalance: number;
  deathCoverageAmount: number;
  monthlyDisabilityAmount: number;
  monthlyRiskDeduction: number;
  monthlySurvivorsSpousePension: number;
  survivorSpousePercent: number;
  investmentTrackName: string;
  pensionProductRef: PensionProductRef;
  feeFromAccumulationPercent: number;
  feeFromDepositPercent: number;
  feeDiscountEndDate: string;
  expectedAllInFeePercent: number;
  hasActiveLoan: boolean;
  reportedYtdReturnPercent: number;
  hasGuaranteedFactor: boolean;
  conversionFactor: number;
  estimatedMonthlyAnnuity: number;
  annuityTaxType: AnnuityTaxType;
}

export type AccountFieldKey = keyof ImportedFieldValues;

export const ACCOUNT_FIELD_KEYS: readonly AccountFieldKey[] = [
  "providerName",
  "policyNumber",
  "productCategory",
  "accountStatus",
  "legacyPolicyModel",
  "joinDate",
  "liquidityDate",
  "totalAccumulatedBalance",
  "monthlySalaryBase",
  "employeeRatePercent",
  "employerRatePercent",
  "severanceRatePercent",
  "pre2008CapitalBalance",
  "post2008AnnuityBalance",
  "tikun190CapitalBalance",
  "severanceBalance",
  "deathCoverageAmount",
  "monthlyDisabilityAmount",
  "monthlyRiskDeduction",
  "monthlySurvivorsSpousePension",
  "survivorSpousePercent",
  "investmentTrackName",
  "pensionProductRef",
  "feeFromAccumulationPercent",
  "feeFromDepositPercent",
  "feeDiscountEndDate",
  "expectedAllInFeePercent",
  "hasActiveLoan",
  "reportedYtdReturnPercent",
  "hasGuaranteedFactor",
  "conversionFactor",
  "estimatedMonthlyAnnuity",
  "annuityTaxType",
];

export type ImportedFields = { [K in AccountFieldKey]?: ImportedValue<ImportedFieldValues[K]> };

export type ImportWarningCode =
  | "policyNumberIsHolderId"
  | "productTypeUnknown"
  | "pensionTypeUnknown"
  | "pensionTypeBasic"
  | "oldPensionFund"
  | "statusUnknown"
  | "contributionRatesDerived"
  | "contributionRatesMissingSalary"
  | "contributionTypeNotModelled"
  | "feeRowsDiffer"
  | "feesAllZero"
  | "feeAccumulationMismatch"
  | "trackFromDepositOnly"
  | "trackDiffersFromDeposit"
  | "negativeBalance"
  | "joinDateImplausible"
  | "controlCountMismatch"
  | "staleReport"
  | "newerSchemaVersion"
  | "personalConflict"
  | "manualLayerCalculation"
  | "clientChoiceBalance"
  | "trackNotFoundInCatalogue"
  | "importedYtdMismatch"
  | "importedCategoryMismatch"
  | "activeLoanDetected";

export interface ImportWarning {
  code: ImportWarningCode;
  /** Plain values for the message (counts, codes, percents); never identifiers. */
  params?: Record<string, string | number>;
}

/** Notes that explain the data versus problems the user should look at. */
export const WARNING_SEVERITY: Record<ImportWarningCode, "info" | "warning"> = {
  policyNumberIsHolderId: "info",
  productTypeUnknown: "warning",
  pensionTypeUnknown: "warning",
  pensionTypeBasic: "warning",
  oldPensionFund: "info",
  statusUnknown: "warning",
  contributionRatesDerived: "info",
  contributionRatesMissingSalary: "warning",
  contributionTypeNotModelled: "warning",
  feeRowsDiffer: "warning",
  feesAllZero: "warning",
  feeAccumulationMismatch: "warning",
  trackFromDepositOnly: "info",
  trackDiffersFromDeposit: "info",
  negativeBalance: "warning",
  joinDateImplausible: "info",
  controlCountMismatch: "warning",
  staleReport: "warning",
  newerSchemaVersion: "info",
  personalConflict: "warning",
  manualLayerCalculation: "warning",
  clientChoiceBalance: "info",
  trackNotFoundInCatalogue: "info",
  importedYtdMismatch: "info",
  importedCategoryMismatch: "warning",
  activeLoanDetected: "info",
};

export type SkipReason = "noRetirementBalance" | "closedOrCancelled" | "noBalanceData";

export interface SkippedRecord {
  reason: SkipReason;
  /** `SUG-MUTZAR`, so the page can name the product kind. */
  productTypeCode: number | null;
}

/**
 * The report's own projection at one retirement age. Shown for comparison; the annuity fields
 * are derived from it for the user's retirement age (see `annuityFieldsFor`).
 */
export interface ReportProjection {
  age: number;
  /** Accumulation at that age assuming deposits continue. */
  accumulation: number | null;
  /** Monthly pension at that age assuming deposits continue. */
  monthlyPension: number | null;
  /** The conversion factor the policy guarantees at that age, when it states one. */
  guaranteedFactor: number | null;
  /** Accumulation divided by monthly pension, when the report states both on the same basis. */
  impliedFactor: number | null;
}

/**
 * How an account's monthly annuity is best estimated from the report:
 * - pension: the provider's projected pension (old pension funds, whose pension follows the fund's rules, not a balance);
 * - factor: the accumulation divided by a conversion factor.
 * A candidate holds null when its product does not convert into an annuity.
 */
export type AnnuityBasis = "pension" | "factor";

export interface ImportedAccountCandidate {
  /** Unique within one import session. */
  key: string;
  productTypeCode: number | null;
  fields: ImportedFields;
  warnings: ImportWarning[];
  projections: ReportProjection[];
  annuityBasis: AnnuityBasis | null;
  /** For recognising the account on the review screen only: never stored or exported. */
  display: { planName: string | null; employerName: string | null };
  /** `yyyy-mm-dd` valuation date of the balance, if the report states one. */
  valuationDate: string | null;
  /** Raw 30-digit `<KOD-MASLUL-HASHKAA>` from XML for CMA catalogue auto-matching (never stored on profile). */
  cmaTrackCode?: string | null;
}

export interface PersonalSuggestions {
  gender?: ImportedValue<Gender>;
  maritalStatus?: ImportedValue<MaritalStatus>;
  age?: ImportedValue<number>;
  monthlyGrossSalary?: ImportedValue<number>;
}

/**
 * The customer a report is about, as its `YeshutLakoach` block states it. The identifying parts
 * (ID, family name, birth date) live in memory only: they are turned into `keys` and then only the
 * first name, the age and the keys are ever stored (see `ImportedReport`).
 */
export interface ReportPerson {
  idNumber: string | null;
  firstName: string | null;
  familyName: string | null;
  /** `yyyy-mm-dd` */
  birthDate: string | null;
  age: number | null;
  /** One-way fingerprints of the ID and of the name with birth date; empty until `fingerprintPeople` runs. */
  keys: string[];
}

export interface ReportMapResult {
  schemaVersion: number | null;
  candidates: ImportedAccountCandidate[];
  skipped: SkippedRecord[];
  personal: PersonalSuggestions;
  warnings: ImportWarning[];
  /**
   * The distinct ID numbers of the people the files are about. Held in memory only, to check the
   * report against the profile: never displayed, stored or exported.
   */
  holderIds: string[];
  /** The distinct customers the files are about; more than one means the files do not belong together. */
  people: ReportPerson[];
}

export interface MapOptions {
  now: Date;
  /** Distinguishes candidates from different files in one session. */
  fileIndex?: number;
}
