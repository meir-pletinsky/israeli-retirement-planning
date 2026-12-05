import { DATASET_KEYS, type DatasetKey } from "../pensionProducts/format";

export type Gender = "male" | "female";

export type MaritalStatus = "single" | "married" | "divorced" | "widowed";

export type AssumptionPreset = "conservative" | "base" | "optimistic";

/**
 * Which savings are drawn first once spending starts (see `domain/drawdown.ts`):
 * every unlocked source at the same share, taxable investments before pension
 * money and the tax-free study fund last, the cheapest-taxed money first, or the user's own
 * split between study funds, shares and bank deposits (`WithdrawalMix`). The tax-smart bridge sells
 * the employer shares that carry the most ordinary income in the years between retirement and the
 * first pension payment, sized to the chosen tax bracket (`BridgeMode`), and draws the rest in the
 * lowest-tax order.
 */
export type WithdrawalStrategy = "proRata" | "taxableFirst" | "lowestTaxFirst" | "taxSmart" | "custom";

export const WITHDRAWAL_STRATEGIES: readonly WithdrawalStrategy[] = [
  "proRata",
  "taxableFirst",
  "lowestTaxFirst",
  "taxSmart",
  "custom",
];

export const DEFAULT_WITHDRAWAL_STRATEGY: WithdrawalStrategy = "proRata";

/**
 * How much of the employer shares the tax-smart bridge sells each year before the first pension
 * payment: enough to meet the spending, or only as much as keeps the owner's taxable income inside
 * a bracket. Money still comes from the other savings, so the spending is met either way.
 */
export type BridgeMode = "matchSpending" | "zeroTax" | "bracket10" | "bracket14";

export const BRIDGE_MODES: readonly BridgeMode[] = ["matchSpending", "zeroTax", "bracket10", "bracket14"];

export const DEFAULT_BRIDGE_MODE: BridgeMode = "matchSpending";

/**
 * The kinds of savings a custom withdrawal split is set over. `esop` is employer stock held through
 * a trustee (Section 102 and ordinary income); `shares` is every other share holding and the cash
 * and other assets kept with them.
 */
export type WithdrawalMixKey = "studyFund" | "esop" | "shares" | "deposits";

export const WITHDRAWAL_MIX_KEYS: readonly WithdrawalMixKey[] = ["studyFund", "esop", "shares", "deposits"];

/** What share of each year's withdrawals comes from each kind, in whole percent adding up to 100. */
export type WithdrawalMix = Record<WithdrawalMixKey, number>;

export const DEFAULT_WITHDRAWAL_MIX: WithdrawalMix = { studyFund: 34, esop: 0, shares: 33, deposits: 33 };

/**
 * Reads a possibly hand-edited mix: whole percents of 0 to 100 that add up to 100, or null when it
 * is anything else. A mix saved before the ESOP kind existed has no `esop` and keeps it at 0.
 */
export function readWithdrawalMix(value: unknown): WithdrawalMix | null {
  if (typeof value !== "object" || value === null) return null;
  const saved = value as Partial<Record<WithdrawalMixKey, unknown>>;
  const read = (key: WithdrawalMixKey) => (key === "esop" && saved.esop === undefined ? 0 : saved[key]);
  const parts = WITHDRAWAL_MIX_KEYS.map(read);
  const valid = parts.every(
    (part) => typeof part === "number" && Number.isInteger(part) && part >= 0 && part <= 100,
  );
  if (!valid || (parts as number[]).reduce((sum, part) => sum + part, 0) !== 100) return null;
  return Object.fromEntries(WITHDRAWAL_MIX_KEYS.map((key, index) => [key, parts[index]])) as WithdrawalMix;
}

/** `readWithdrawalMix`, with the default for anything that does not read. */
export function normalizeWithdrawalMix(value: unknown): WithdrawalMix {
  return readWithdrawalMix(value) ?? { ...DEFAULT_WITHDRAWAL_MIX };
}

/** The age the plan looks to: savings are sized, drawn and tested to last until a person reaches it. */
export const PLANNING_HORIZON_AGES = [90, 95, 100] as const;

export type PlanningHorizonAge = (typeof PLANNING_HORIZON_AGES)[number];

export const DEFAULT_PLANNING_HORIZON_AGE: PlanningHorizonAge = 90;

export interface Assumptions {
  /** The last preset picked. Whether the values still match it is `matchingPreset` (domain/profileBasics). */
  preset: AssumptionPreset;
  investmentReturnPct: number;
  inflationPct: number;
  /** Standard deviation of the yearly investment return; drives the Monte Carlo spread. */
  volatilityPct: number;
  /** The order the plan draws on unlocked savings; changes who pays how much tax, not how much is drawn. */
  withdrawalStrategy: WithdrawalStrategy;
  /** The split of withdrawals between study funds, shares and bank deposits; used by the "custom" strategy only. */
  withdrawalMix: WithdrawalMix;
  /** How much the "taxSmart" strategy sells of the employer shares in the years before the pension starts. */
  bridgeMode: BridgeMode;
  /**
   * True when a year's employer-share sales are all made in one month (January), so the Bituach Leumi
   * and health-tax ceiling is reached once instead of every month. Income tax does not change.
   */
  lumpSumSales: boolean;
  /** The age every result runs to; for a couple, the age the younger spouse reaches. */
  planningHorizonAge: PlanningHorizonAge;
  /** How far a year's income may rise above the planned spending, in percent, before the plan flags it. */
  incomeCapPct: number;
}

/** A typical mix of Israeli pension funds and global shares. */
export const DEFAULT_VOLATILITY_PCT = 12;

export const DEFAULT_INCOME_CAP_PCT = 5;

export const MAX_INCOME_CAP_PCT = 100;

/** The highest volatility the Monte Carlo accepts; beyond this, yearly returns stop being credible. */
export const MAX_VOLATILITY_PCT = 50;

export const ASSUMPTION_PRESET_KEYS: readonly AssumptionPreset[] = [
  "conservative",
  "base",
  "optimistic",
];

/** Both rates are yearly and nominal: inflation is taken off them when results are shown in today's money. */
export const ASSUMPTION_PRESETS: Record<
  AssumptionPreset,
  { investmentReturnPct: number; inflationPct: number }
> = {
  conservative: { investmentReturnPct: 4, inflationPct: 4 },
  base: { investmentReturnPct: 6, inflationPct: 2.5 },
  optimistic: { investmentReturnPct: 8, inflationPct: 1.5 },
};

export interface PersonalData {
  age: number | null;
  gender: Gender | null;
  retirementAge: number | null;
  /** Age from which pension-fund and insurance annuities start to be paid; null = as early as they may. */
  pensionStartAge: number | null;
  maritalStatus: MaritalStatus | null;
  /** Total personal tax credit points (Nekudot Zikui); null = the default for the user's gender. */
  creditPoints: number | null;
  /** Gross monthly salary in today's money; basis for ongoing pension/savings contributions. */
  monthlyGrossSalary: number | null;
  /** How the user covers the survivors' protection that lapses at retirement; null = not decided. */
  coverPlan: CoverPlan | null;
}

/**
 * What to do about the survivors' cover that stops when deposits stop (see
 * `docs/insurance-cover-design.md`). One plan per insured person: the primary
 * user's plan protects the spouse and the other way round.
 */
export const COVER_OPTIONS = ["none", "keepPensionInsurance", "termLife"] as const;
export type CoverOption = (typeof COVER_OPTIONS)[number];

export interface CoverPlan {
  option: CoverOption;
  /** Age until which the cover is needed; null = the earliest pension age. */
  needUntilAge: number | null;
  /** The monthly cost of the chosen option; null = the sum of the accounts' risk deductions (option 2) or unknown. */
  monthlyCost: number | null;
  /** Option 3: the age at which the term policy ends; null = the need-until age. */
  termEndAge: number | null;
  /** Option 2: assume personal deposits can go on after the 24-month insurance arrangement. */
  keepPayingAfterArrangement: boolean;
}

export function createCoverPlan(option: CoverOption = "none"): CoverPlan {
  return {
    option,
    needUntilAge: null,
    monthlyCost: null,
    termEndAge: null,
    keepPayingAfterArrangement: true,
  };
}

/** Reads a cover plan of a possibly hand-edited or older profile; anything unusable is "not decided". */
export function normalizeCoverPlan(value: unknown): CoverPlan | null {
  if (typeof value !== "object" || value === null) return null;
  const saved = value as Partial<CoverPlan>;
  if (!COVER_OPTIONS.includes(saved.option as CoverOption)) return null;
  const positive = (n: unknown) => {
    const x = finiteOrNull(n);
    return x !== null && x > 0 ? x : null;
  };
  const cost = finiteOrNull(saved.monthlyCost);
  return {
    option: saved.option as CoverOption,
    needUntilAge: positive(saved.needUntilAge),
    monthlyCost: cost !== null && cost >= 0 ? cost : null,
    termEndAge: positive(saved.termEndAge),
    keepPayingAfterArrangement: saved.keepPayingAfterArrangement !== false,
  };
}

/**
 * Tax exemption tracking under Kibua Zchuyot (Form 161D). Optional — most
 * users won't know these yet. They shape the primary user's retirement tax;
 * the spouse uses the statutory exemption.
 */
export interface TaxExemptionBasket {
  form161DSubmitted: boolean;
  pastTaxFreeSeveranceWithdrawn: number | null;
  remainingMonthlyExemptionCap: number | null;
}

export function createId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// --- Pension & savings accounts -------------------------------------------------

export type ProductCategory =
  | "comprehensivePension"
  | "generalPension"
  | "managersInsurance"
  | "providentFund"
  | "investmentProvidentFund"
  | "studyFund"
  | "iraProvidentFund"
  | "financialSavingsPolicy";

export type LegacyPolicyModel =
  | "none"
  | "adif"
  | "meitav"
  | "profitSharing1992"
  | "budgetary"
  | "oldPensionFund";

/** Composite link to a published track in `pension-products.json` (`trackId` is unique only within its dataset). */
export interface PensionProductRef {
  dataset: DatasetKey;
  trackId: number;
}

export function normalizePensionProductRef(value: unknown): PensionProductRef | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as Partial<PensionProductRef>;
  if (!DATASET_KEYS.includes(candidate.dataset as DatasetKey)) return null;
  if (
    typeof candidate.trackId !== "number" ||
    !Number.isInteger(candidate.trackId) ||
    candidate.trackId <= 0
  ) {
    return null;
  }
  return { dataset: candidate.dataset as DatasetKey, trackId: candidate.trackId };
}

export type AccountStatus =
  | "activeContributing"
  | "paidUpFrozen"
  | "payingAnnuity";

export type AnnuityTaxType = "recognizedAnnuity" | "qualifyingAnnuity";

export type GuaranteedPaymentMonths = 0 | 60 | 120 | 180 | 240;

export interface BalanceBreakdown {
  pre2008CapitalBalance: number | null;
  post2008AnnuityBalance: number | null;
  tikun190CapitalBalance: number | null;
  severanceBalance: number | null;
}

/** The conversion factors the annuity form accepts. */
export const CONVERSION_FACTOR_MIN = 100;
export const CONVERSION_FACTOR_MAX = 300;

export interface AnnuityParameters {
  hasGuaranteedFactor: boolean;
  conversionFactor: number | null;
  estimatedMonthlyAnnuity: number | null;
  annuityTaxType: AnnuityTaxType | null;
  guaranteedPaymentMonths: GuaranteedPaymentMonths | null;
}

export interface InsuranceCoverages {
  deathCoverageAmount: number | null;
  monthlyDisabilityAmount: number | null;
  monthlyRiskDeduction: number | null;
  /** Monthly survivors' pension to the spouse that the product insures, in today's money. Pension funds only. */
  monthlySurvivorsSpousePension: number | null;
  /** The same cover as a percent of the pensionable salary, as the report states it. Reference only. */
  survivorSpousePercent: number | null;
}

/** Fills the survivors' fields that accounts saved before they existed do not have. */
export function normalizeInsuranceCoverages(value: Partial<InsuranceCoverages> | undefined): InsuranceCoverages {
  return {
    deathCoverageAmount: finiteOrNull(value?.deathCoverageAmount),
    monthlyDisabilityAmount: finiteOrNull(value?.monthlyDisabilityAmount),
    monthlyRiskDeduction: finiteOrNull(value?.monthlyRiskDeduction),
    monthlySurvivorsSpousePension: finiteOrNull(value?.monthlySurvivorsSpousePension),
    survivorSpousePercent: finiteOrNull(value?.survivorSpousePercent),
  };
}

export interface InvestmentAndFees {
  investmentTrackName: string;
  feeFromAccumulationPercent: number | null;
  feeFromDepositPercent: number | null;
  profitSharingFeePercent: number | null;
  hasStateYieldGuarantee: boolean;
  /**
   * The net return the clearing house reported for the calendar year so far, in percent. It is
   * year-to-date, not annual, and the projection never uses it: it is shown as a reference only.
   */
  reportedYtdReturnPercent: number | null;
  /** `yyyy-mm-dd` expiry date of a negotiated management-fee discount, if reported or entered. */
  feeDiscountEndDate: string | null;
  /** Expected total annual cost % (management fee + direct investment expenses) from Mislaka XML, if reported. */
  expectedAllInFeePercent: number | null;
}

/** Ongoing deposit rates into an account, each as a percent of gross monthly salary. */
export interface AccountContributions {
  /**
   * The monthly gross salary these rates apply to. Empty: the owner's monthly gross salary
   * from the Personal step is used. Set it when accounts are funded from different salaries
   * (two employers, or a study fund covering the combined salary).
   */
  monthlySalaryBase: number | null;
  employeeRatePercent: number | null;
  employerRatePercent: number | null;
  severanceRatePercent: number | null;
}

export const EMPTY_ACCOUNT_CONTRIBUTIONS: AccountContributions = {
  monthlySalaryBase: null,
  employeeRatePercent: null,
  employerRatePercent: null,
  severanceRatePercent: null,
};

/** Whose account it is. Only meaningful for couples; everything else belongs to the primary user. */
export type AccountOwner = "self" | "spouse";

export const INHERITABLE_MODES = ["auto", "full", "partial", "none"] as const;
export type InheritableMode = (typeof INHERITABLE_MODES)[number];

/**
 * User preference for estimating how much of a pension account is inheritable by heirs:
 * - `auto`: determined from the product type, annuity conversion, and guaranteed payment months.
 * - `full`: counts the full remaining balance (and guaranteed annuity payments if annuitized).
 * - `partial`: counts a specified shekel share of today's balance (`amount`), scaled as the account grows or draws down.
 * - `none`: excluded from the inheritable pension estimate.
 */
export interface InheritableSettings {
  mode: InheritableMode;
  /** Today's shekel amount treated as inheritable when `mode` is `"partial"`; null otherwise. */
  amount: number | null;
}

export const EMPTY_INHERITABLE: InheritableSettings = {
  mode: "auto",
  amount: null,
};

export const PAYOUT_MODES = ["default", "drawdown", "annuity", "partial"] as const;
export type PayoutMode = (typeof PAYOUT_MODES)[number];

/**
 * How the user plans to take flexible capital in this account at retirement:
 * - `default`: product's natural default (drawdown for flexible capital/investment provident funds,
 *   annuity for mandatory pension layers).
 * - `drawdown`: keep flexible capital in the drawdown pool (lump-sum / periodic withdrawal).
 * - `annuity`: convert flexible capital into a life annuity from age 60 (or retirement if later).
 * - `partial`: split flexible capital — `annuityPercent`% to life annuity, remainder to drawdown.
 */
export interface PayoutPlan {
  mode: PayoutMode;
  /** Whole percent (1–99) converted to life annuity when `mode === "partial"`; null otherwise. */
  annuityPercent: number | null;
}

export const EMPTY_PAYOUT_PLAN: PayoutPlan = {
  mode: "default",
  annuityPercent: null,
};

export interface PensionAccount {
  id: string;
  /** Defaults to "self"; "spouse" accounts count only while the plan covers a spouse. */
  owner: AccountOwner;
  providerName: string;
  /** Policy or account number as printed on the statement. Reference only: not used in any calculation. */
  policyNumber: string;
  /** Fund / program identifier ("mispar kupa"), for matching the account to published fund data later. Reference only. */
  fundId: string;
  /** Link to the published CMA track in `pension-products.json` (`gemelNet` / `pensiaNet` / `bituachNet`), if matched. */
  pensionProductRef: PensionProductRef | null;
  /** True when the account currently carries an active loan (blocks external provider transfers until repaid). */
  hasActiveLoan: boolean;
  /** The imported report that last wrote to this account (see `PensionSavingsData.reports`); null = entered by hand. */
  reportId: string | null;
  productCategory: ProductCategory | null;
  legacyPolicyModel: LegacyPolicyModel | null;
  accountStatus: AccountStatus | null;
  /**
   * Legacy toggle for investment provident funds: kept for backwards compatibility with saved
   * profiles and synced with `payoutPlan`. Prefer `payoutPlan` for new code.
   */
  lifeAnnuityFrom60: boolean;
  /** How flexible capital in this account is taken at retirement (drawdown, annuity, or split). */
  payoutPlan: PayoutPlan;
  /** Estimated inheritance setting used in What-If projections. */
  inheritable: InheritableSettings;
  joinDate: string | null;
  liquidityDate: string | null;
  totalAccumulatedBalance: number | null;
  contributions: AccountContributions;
  balanceBreakdown: BalanceBreakdown;
  annuityParameters: AnnuityParameters;
  insuranceCoverages: InsuranceCoverages;
  investmentAndFees: InvestmentAndFees;
}

export function createEmptyPensionAccount(): PensionAccount {
  return {
    id: createId(),
    owner: "self",
    providerName: "",
    policyNumber: "",
    fundId: "",
    pensionProductRef: null,
    hasActiveLoan: false,
    reportId: null,
    productCategory: null,
    legacyPolicyModel: null,
    accountStatus: null,
    lifeAnnuityFrom60: false,
    payoutPlan: { ...EMPTY_PAYOUT_PLAN },
    inheritable: { ...EMPTY_INHERITABLE },
    joinDate: null,
    liquidityDate: null,
    totalAccumulatedBalance: null,
    contributions: { ...EMPTY_ACCOUNT_CONTRIBUTIONS },
    balanceBreakdown: {
      pre2008CapitalBalance: null,
      post2008AnnuityBalance: null,
      tikun190CapitalBalance: null,
      severanceBalance: null,
    },
    annuityParameters: {
      hasGuaranteedFactor: false,
      conversionFactor: null,
      estimatedMonthlyAnnuity: null,
      annuityTaxType: null,
      guaranteedPaymentMonths: null,
    },
    insuranceCoverages: {
      deathCoverageAmount: null,
      monthlyDisabilityAmount: null,
      monthlyRiskDeduction: null,
      monthlySurvivorsSpousePension: null,
      survivorSpousePercent: null,
    },
    investmentAndFees: {
      investmentTrackName: "",
      feeFromAccumulationPercent: null,
      feeFromDepositPercent: null,
      profitSharingFeePercent: null,
      hasStateYieldGuarantee: false,
      reportedYtdReturnPercent: null,
      feeDiscountEndDate: null,
      expectedAllInFeePercent: null,
    },
  };
}

/**
 * A Clearing House report that was imported. It lets the app say where an account came from and
 * recognise the same person's next report. The holder's ID, family name and birth date are never
 * kept: only a first name, an age and one-way fingerprints of the identifying details.
 */
export interface ImportedReport {
  id: string;
  /** Whose accounts the report was saved under. */
  owner: AccountOwner;
  /** One-way fingerprints of the person the report is about (see `reportPeople.ts`). May be empty. */
  personKeys: string[];
  /** The customer's first name as the report spells it; only for telling reports apart. */
  firstName: string | null;
  /** The person's age on the day of the import. */
  ageAtImport: number | null;
  /** `yyyy-mm-dd`: the newest balance date in the report. */
  reportDate: string | null;
  /** `yyyy-mm-dd`: the day it was imported. */
  importedAt: string;
  /** The bundled demonstration report. */
  sample: boolean;
}

export interface PensionSavingsData {
  accounts: PensionAccount[];
  /** The reports the accounts were imported from, oldest first. Accounts typed by hand are not listed here. */
  reports: ImportedReport[];
  /** Catch-all for assets not covered above (cash, bonds, etc.); pooled with investments and treated as spendable. */
  otherAssets: number | null;
}

// --- Equity & stock investments --------------------------------------------------

export type InvestmentCategory =
  | "employerGrantedStock"
  | "employerEsppDiscount"
  | "personalBrokeragePurchase";

export type TaxTrack =
  | "section102CapitalGainsTrustee"
  | "section102OrdinaryIncomeTrustee"
  | "section3iNonTrustee";

/**
 * A batch of an employer grant's shares that vests on its own date and,
 * optionally, has its own price at grant. Awards that vest in instalments are
 * entered this way. A batch that vests after the owner retires is lost unless
 * the grant keeps vesting after leaving.
 */
export interface VestingTranche {
  id: string;
  /** Date the batch vests. Empty = already vested. The 24-month holding period counts from the grant date, not from here. */
  vestDate: string | null;
  quantity: number | null;
  /** Share price at the grant date; null = the holding's own price at grant. */
  grantPriceUSD: number | null;
}

export function createEmptyVestingTranche(): VestingTranche {
  return { id: createId(), vestDate: null, quantity: null, grantPriceUSD: null };
}

/**
 * How an award vests, as the form asks for it: this many equal batches, the first this many months
 * after the grant date, then one every this many months. The batches themselves are derived from
 * it (see `vestingTranches`); all three left empty means everything is already vested.
 */
export interface VestingSchedule {
  batches: number | null;
  everyMonths: number | null;
  firstVestMonths: number | null;
}

export const EMPTY_VESTING_SCHEDULE: VestingSchedule = {
  batches: null,
  everyMonths: null,
  firstVestMonths: null,
};

export interface EmployerGrantDetails {
  /** Date of the award. The 24-month Section 102 holding period counts from here, for every batch of the award. */
  grantDate: string | null;
  taxTrack: TaxTrack | null;
  /** Not used by the engine; superseded by `vestingTranches`. */
  vestedQuantity: number | null;
  /** Not used by the engine; superseded by `vestingTranches`. */
  unvestedQuantity: number | null;
  /** True once the mandatory 24-month Section 102 trustee lockup period has passed. */
  trusteeHoldingPeriodMet: boolean;
  /** Share price at the grant date, for the shares not listed as a vesting tranche. */
  costBasisAtGrantUSD: number | null;
  /** Shekels per US dollar on the grant date; recorded for reference, not used in the calculations yet. */
  usdToIlsRateAtGrant: number | null;
  estimatedMarginalTaxOnVesting: number | null;
  /**
   * Batches of the holding's shares with their own vesting dates. They are
   * part of `StockHolding.quantity`; whatever is not covered by a batch is
   * already vested. The form derives them from `vestingSchedule`.
   */
  vestingTranches: VestingTranche[];
  /** The even schedule the form generates `vestingTranches` from. */
  vestingSchedule: VestingSchedule;
  /**
   * The plan lets unvested batches keep vesting after the owner leaves (a
   * retirement clause). Off: batches still unvested on the retirement date
   * are forfeited and do not count towards the retirement savings.
   */
  keepsVestingAfterLeaving: boolean;
  /**
   * Whose award it is. Unvested batches are lost when this person stops
   * working. Grants saved before the owner existed belong to the primary user.
   */
  owner: AccountOwner;
}

export const EMPTY_EMPLOYER_GRANT_DETAILS: EmployerGrantDetails = {
  grantDate: null,
  taxTrack: null,
  vestedQuantity: null,
  unvestedQuantity: null,
  trusteeHoldingPeriodMet: false,
  costBasisAtGrantUSD: null,
  usdToIlsRateAtGrant: null,
  estimatedMarginalTaxOnVesting: null,
  vestingTranches: [],
  vestingSchedule: EMPTY_VESTING_SCHEDULE,
  keepsVestingAfterLeaving: false,
  owner: "self",
};

export interface EsppDetails {
  purchaseDate: string | null;
  discountPercentage: number | null;
  purchasePriceUSD: number | null;
  fairMarketValueAtPurchaseUSD: number | null;
  /** Shekels per US dollar on the purchase date; with the price above it measures the taxable gain (rule R). */
  usdToIlsRateAtPurchase: number | null;
  taxedDiscountValueUSD: number | null;
  capitalGainsOnGrowthUSD: number | null;
}

export interface PersonalPurchaseDetails {
  purchaseDate: string | null;
  averageCostBasisUSD: number | null;
  /** Shekels per US dollar on the purchase date; with the price above it measures the taxable gain (rule R). */
  usdToIlsRateAtPurchase: number | null;
  unrealizedCapitalGainUSD: number | null;
  capitalGainsTaxRatePercent: number | null;
}

/**
 * One purchase of a private or ESPP holding's shares: when, how many, at what
 * price, and at which shekel rate. The lots are the holding's cost basis for
 * the capital gains tax; they are part of `StockHolding.quantity`.
 */
export interface PurchaseLot {
  id: string;
  purchaseDate: string | null;
  quantity: number | null;
  /** Price per share paid on the purchase date. For an ESPP, the market price that day (the discount was taxed as salary). */
  priceUSD: number | null;
  /** Shekels per US dollar on the purchase date; null = the rate used to value the holding. */
  usdToIlsRate: number | null;
}

export function createEmptyPurchaseLot(): PurchaseLot {
  return { id: createId(), purchaseDate: null, quantity: null, priceUSD: null, usdToIlsRate: null };
}

export interface StockHolding {
  id: string;
  investmentCategory: InvestmentCategory | null;
  tickerSymbol: string;
  companyName: string;
  custodianOrBroker: string;
  quantity: number | null;
  currentMarketPriceUSD: number | null;
  employerGrantDetails: EmployerGrantDetails;
  esppDetails: EsppDetails;
  personalPurchaseDetails: PersonalPurchaseDetails;
  /**
   * Purchases that make up an ESPP or private holding. When any has a
   * quantity and a price, their cost replaces `unrealizedCapitalGainUSD`.
   * With none, the holding's own purchase date and price stand in as one lot
   * (unless a private holding declares `unrealizedCapitalGainUSD`).
   */
  purchaseLots: PurchaseLot[];
}

export function createEmptyStockHolding(): StockHolding {
  return {
    id: createId(),
    investmentCategory: null,
    tickerSymbol: "",
    companyName: "",
    custodianOrBroker: "",
    quantity: null,
    currentMarketPriceUSD: null,
    employerGrantDetails: { ...EMPTY_EMPLOYER_GRANT_DETAILS, vestingTranches: [] },
    esppDetails: {
      purchaseDate: null,
      discountPercentage: null,
      purchasePriceUSD: null,
      fairMarketValueAtPurchaseUSD: null,
      usdToIlsRateAtPurchase: null,
      taxedDiscountValueUSD: null,
      capitalGainsOnGrowthUSD: null,
    },
    personalPurchaseDetails: {
      purchaseDate: null,
      averageCostBasisUSD: null,
      usdToIlsRateAtPurchase: null,
      unrealizedCapitalGainUSD: null,
      capitalGainsTaxRatePercent: 25,
    },
    purchaseLots: [],
  };
}

export interface EquityData {
  holdings: StockHolding[];
  /**
   * Shekels per US dollar used to value the holdings; null = the built-in fallback rate.
   * With a `usdToIlsRateDate` it is the Bank of Israel rate of that day, kept up to date by the
   * app. Without one the user typed it, and it is never replaced by a lookup.
   */
  usdToIlsRate: number | null;
  usdToIlsRateDate: string | null;
}

/** Whether a bank deposit's rate is fixed for its whole term or can change ("variable"/"prime-linked"). */
export type BankDepositRateType = "fixed" | "variable";

export const BANK_DEPOSIT_RATE_TYPES: readonly BankDepositRateType[] = ["fixed", "variable"];

/**
 * A bank deposit held at an Israeli bank: always in NIS (no currency field), either a fixed-term
 * or a variable-rate deposit, and optionally linked to the Consumer Price Index.
 */
export interface BankDeposit {
  id: string;
  bankName: string;
  /** Principal deposited, in NIS. */
  amount: number | null;
  startDate: string | null;
  maturityDate: string | null;
  rateType: BankDepositRateType | null;
  /** Annual interest rate, as a percentage (e.g. 4.5 for 4.5%/year). */
  annualInterestRatePercent: number | null;
  /** True when the principal and/or rate are linked to the Consumer Price Index. */
  cpiLinked: boolean;
  /** A fixed-term deposit that rolls over at maturity and keeps earning; otherwise interest stops then. */
  autoRenew: boolean;
}

export function createEmptyBankDeposit(): BankDeposit {
  return {
    id: createId(),
    bankName: "",
    amount: null,
    startDate: null,
    maturityDate: null,
    rateType: null,
    annualInterestRatePercent: null,
    cpiLinked: false,
    autoRenew: false,
  };
}

/** Where a household expense belongs, for grouping the itemised list. */
export const EXPENSE_CATEGORIES = [
  "housing",
  "food",
  "transport",
  "health",
  "communication",
  "lifestyle",
  "travel",
  "family",
  "financial",
  "other",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** How often an expense is paid. `everyYears` uses the item's `everyYears` count. */
export const EXPENSE_FREQUENCIES = ["monthly", "bimonthly", "quarterly", "yearly", "everyYears"] as const;
export type ExpenseFrequency = (typeof EXPENSE_FREQUENCIES)[number];

/** Essential items make the minimum budget; discretionary ones are added on top for the desired budget. */
export type ExpenseNecessity = "essential" | "discretionary";

/** One line of the itemised retirement budget. */
export interface ExpenseItem {
  id: string;
  /** Key of the built-in suggestion this item came from; null for items the user made up. */
  catalogKey: string | null;
  name: string;
  category: ExpenseCategory;
  /** What one payment is expected to cost in retirement, in today's money. */
  amount: number | null;
  frequency: ExpenseFrequency;
  /** Years between payments; used only when `frequency` is `everyYears`. */
  everyYears: number | null;
  necessity: ExpenseNecessity;
  notes: string;
}

export function createEmptyExpenseItem(): ExpenseItem {
  return {
    id: createId(),
    catalogKey: null,
    name: "",
    category: "other",
    amount: null,
    frequency: "monthly",
    everyYears: null,
    necessity: "essential",
    notes: "",
  };
}

/**
 * `totals`: the user types one monthly figure. `detailed`: the figure is the sum of `items`, each
 * converted to a monthly amount. The figure typed for `totals` is kept when the user switches.
 */
export type ExpensesMode = "totals" | "detailed";

export interface ExpensesData {
  mode: ExpensesMode;
  /** The typed monthly spending in retirement, in today's money. Used only in `totals` mode. */
  retirementMonthly: number | null;
  items: ExpenseItem[];
}

/** Inputs for the Bituach Leumi (National Insurance) old-age pension estimate. */
export interface BituachLeumiData {
  /** When false, the estimated state pension is left out of all retirement income projections. */
  includeInProjection: boolean;
  /** Full insured/resident years accrued so far; null = assume insured continuously since age 21. */
  insuredYearsToDate: number | null;
  /** Monthly pension in today's money from Bituach Leumi's own calculator; replaces the computed estimate when set. */
  monthlyPensionOverride: number | null;
}

export const EMPTY_BITUACH_LEUMI: BituachLeumiData = {
  includeInProjection: true,
  insuredYearsToDate: null,
  monthlyPensionOverride: null,
};

/**
 * The spouse's own basics. The spouse joins the plan once `maritalStatus` is
 * "married" and `age` is entered; their accounts are the ones owned by
 * "spouse". Expenses, assumptions, other assets and equity stay household-level.
 */
export interface SpouseData {
  age: number | null;
  gender: Gender | null;
  retirementAge: number | null;
  /** The spouse's pension start age; null = as early as their annuities may start. */
  pensionStartAge: number | null;
  /** Gross monthly salary in today's money; basis for the spouse's own account contributions. */
  monthlyGrossSalary: number | null;
  /** The spouse's own tax credit points; null = the default for their gender. */
  creditPoints: number | null;
  bituachLeumi: BituachLeumiData;
  /** How the spouse covers the survivors' protection that lapses when they retire; null = not decided. */
  coverPlan: CoverPlan | null;
}

export const EMPTY_SPOUSE: SpouseData = {
  age: null,
  gender: null,
  retirementAge: null,
  pensionStartAge: null,
  monthlyGrossSalary: null,
  creditPoints: null,
  bituachLeumi: { ...EMPTY_BITUACH_LEUMI },
  coverPlan: null,
};

export interface ProfileData {
  personal: PersonalData;
  spouse: SpouseData;
  taxExemptionBasket: TaxExemptionBasket;
  bituachLeumi: BituachLeumiData;
  pensionSavings: PensionSavingsData;
  equity: EquityData;
  bankDeposits: BankDeposit[];
  expenses: ExpensesData;
  assumptions: Assumptions;
  /** The three retirement ages last compared on Projections; null until the user changes them. */
  comparisonAges: [number, number, number] | null;
}

export const EMPTY_PROFILE: ProfileData = {
  personal: {
    age: null,
    gender: null,
    retirementAge: null,
    pensionStartAge: null,
    maritalStatus: null,
    creditPoints: null,
    monthlyGrossSalary: null,
    coverPlan: null,
  },
  spouse: { ...EMPTY_SPOUSE },
  taxExemptionBasket: {
    form161DSubmitted: false,
    pastTaxFreeSeveranceWithdrawn: null,
    remainingMonthlyExemptionCap: null,
  },
  bituachLeumi: { ...EMPTY_BITUACH_LEUMI },
  pensionSavings: { accounts: [], reports: [], otherAssets: null },
  equity: { holdings: [], usdToIlsRate: null, usdToIlsRateDate: null },
  bankDeposits: [],
  expenses: { mode: "totals", retirementMonthly: null, items: [] },
  assumptions: {
    preset: "base",
    ...ASSUMPTION_PRESETS.base,
    volatilityPct: DEFAULT_VOLATILITY_PCT,
    withdrawalStrategy: DEFAULT_WITHDRAWAL_STRATEGY,
    withdrawalMix: { ...DEFAULT_WITHDRAWAL_MIX },
    bridgeMode: DEFAULT_BRIDGE_MODE,
    lumpSumSales: false,
    planningHorizonAge: DEFAULT_PLANNING_HORIZON_AGE,
    incomeCapPct: DEFAULT_INCOME_CAP_PCT,
  },
  comparisonAges: null,
};

/** An exchange rate is a positive number; anything else (missing, zero, text from a hand-edited file) is no rate. */
function validRate(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/** Keeps the well-formed report records of a possibly hand-edited or older profile and drops the rest. */
function normalizeReports(value: unknown): ImportedReport[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): ImportedReport[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const report = entry as Partial<ImportedReport>;
    if (typeof report.id !== "string" || report.id === "") return [];
    return [
      {
        id: report.id,
        owner: report.owner === "spouse" ? "spouse" : "self",
        personKeys: Array.isArray(report.personKeys)
          ? report.personKeys.filter((key): key is string => typeof key === "string" && key !== "")
          : [],
        firstName: typeof report.firstName === "string" && report.firstName !== "" ? report.firstName : null,
        ageAtImport:
          typeof report.ageAtImport === "number" && Number.isFinite(report.ageAtImport) ? report.ageAtImport : null,
        reportDate: typeof report.reportDate === "string" ? report.reportDate : null,
        importedAt: typeof report.importedAt === "string" ? report.importedAt : "",
        sample: report.sample === true,
      },
    ];
  });
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function oneOf<T extends string>(options: readonly T[], value: unknown, fallback: T): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

function oneOfNumbers<T extends number>(options: readonly T[], value: unknown, fallback: T): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

/**
 * Reads the expenses of a possibly hand-edited or older profile. Anything unknown is dropped, which
 * also discards the "current monthly" figure that older profiles saved and nothing reads.
 */
function normalizeExpenses(value: unknown): ExpensesData {
  const saved = typeof value === "object" && value !== null ? (value as Partial<ExpensesData>) : {};
  const items = Array.isArray(saved.items) ? saved.items : [];
  return {
    mode: saved.mode === "detailed" ? "detailed" : "totals",
    retirementMonthly: finiteOrNull(saved.retirementMonthly),
    items: items.flatMap((entry): ExpenseItem[] => {
      if (typeof entry !== "object" || entry === null) return [];
      const item = entry as Partial<ExpenseItem>;
      if (typeof item.id !== "string" || item.id === "") return [];
      const everyYears = finiteOrNull(item.everyYears);
      return [
        {
          id: item.id,
          catalogKey: typeof item.catalogKey === "string" && item.catalogKey !== "" ? item.catalogKey : null,
          name: typeof item.name === "string" ? item.name : "",
          category: oneOf(EXPENSE_CATEGORIES, item.category, "other"),
          amount: finiteOrNull(item.amount),
          frequency: oneOf(EXPENSE_FREQUENCIES, item.frequency, "monthly"),
          everyYears: everyYears !== null && everyYears > 0 ? everyYears : null,
          necessity: item.necessity === "discretionary" ? "discretionary" : "essential",
          notes: typeof item.notes === "string" ? item.notes : "",
        },
      ];
    }),
  };
}

/**
 * Older profiles have no volatility, withdrawal order or mix, planning horizon or income cap, and a
 * hand-edited one may hold text or an unknown value; all of those get the default.
 */
function normalizeAssumptions(value: Partial<Assumptions> | undefined): Assumptions {
  const merged = { ...EMPTY_PROFILE.assumptions, ...value };
  return {
    ...merged,
    volatilityPct: finiteOrNull(merged.volatilityPct) ?? DEFAULT_VOLATILITY_PCT,
    withdrawalStrategy: oneOf(WITHDRAWAL_STRATEGIES, merged.withdrawalStrategy, DEFAULT_WITHDRAWAL_STRATEGY),
    withdrawalMix: normalizeWithdrawalMix(merged.withdrawalMix),
    bridgeMode: oneOf(BRIDGE_MODES, merged.bridgeMode, DEFAULT_BRIDGE_MODE),
    lumpSumSales: merged.lumpSumSales === true,
    planningHorizonAge: oneOfNumbers(PLANNING_HORIZON_AGES, merged.planningHorizonAge, DEFAULT_PLANNING_HORIZON_AGE),
    incomeCapPct: Math.min(
      Math.max(finiteOrNull(merged.incomeCapPct) ?? DEFAULT_INCOME_CAP_PCT, 0),
      MAX_INCOME_CAP_PCT,
    ),
  };
}

function normalizeInheritable(value: Partial<InheritableSettings> | undefined): InheritableSettings {
  const mode = oneOf(INHERITABLE_MODES, value?.mode, "auto");
  if (mode !== "partial") return { mode, amount: null };
  const amount = finiteOrNull(value?.amount);
  return { mode, amount: amount !== null && amount >= 0 ? amount : null };
}

export function normalizePayoutPlan(value: Partial<PayoutPlan> | undefined): PayoutPlan {
  const mode = oneOf(PAYOUT_MODES, value?.mode, "default");
  if (mode !== "partial") return { mode, annuityPercent: null };
  const raw = finiteOrNull(value?.annuityPercent);
  if (raw === null) return { mode: "partial", annuityPercent: 50 };
  const clamped = Math.round(Math.min(Math.max(raw, 1), 99));
  return { mode: "partial", annuityPercent: clamped };
}

function isComparisonAges(value: unknown): value is [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((age) => typeof age === "number" && Number.isFinite(age))
  );
}

/**
 * Defensively merges a possibly-partial/stale profile object (from an older
 * localStorage build, a hand-edited JSON import, etc.) onto `EMPTY_PROFILE`
 * so missing or mis-shaped fields fall back to safe defaults instead of
 * crashing the app.
 */
export function normalizeProfile(parsed: Partial<ProfileData> | null | undefined): ProfileData {
  const merged: ProfileData = {
    ...EMPTY_PROFILE,
    ...parsed,
    personal: {
      ...EMPTY_PROFILE.personal,
      ...parsed?.personal,
      pensionStartAge: finiteOrNull(parsed?.personal?.pensionStartAge),
      coverPlan: normalizeCoverPlan(parsed?.personal?.coverPlan),
    },
    spouse: {
      ...EMPTY_SPOUSE,
      ...parsed?.spouse,
      pensionStartAge: finiteOrNull(parsed?.spouse?.pensionStartAge),
      bituachLeumi: { ...EMPTY_BITUACH_LEUMI, ...parsed?.spouse?.bituachLeumi },
      coverPlan: normalizeCoverPlan(parsed?.spouse?.coverPlan),
    },
    taxExemptionBasket: {
      ...EMPTY_PROFILE.taxExemptionBasket,
      ...parsed?.taxExemptionBasket,
    },
    bituachLeumi: { ...EMPTY_PROFILE.bituachLeumi, ...parsed?.bituachLeumi },
    expenses: normalizeExpenses(parsed?.expenses),
    assumptions: normalizeAssumptions(parsed?.assumptions),
    comparisonAges: isComparisonAges(parsed?.comparisonAges) ? parsed.comparisonAges : null,
  };
  // Guard against the pre-schema-expansion shape (plain numeric fields
  // instead of an accounts/holdings array).
  if (!Array.isArray(merged.pensionSavings?.accounts)) {
    merged.pensionSavings = EMPTY_PROFILE.pensionSavings;
  } else {
    // Accounts saved before contribution rates existed lack `contributions`,
    // ones saved before couples were supported lack `owner`, older ones lack
    // the reference IDs, and those from before the annuity route for the
    // investment provident fund lack `lifeAnnuityFrom60`.
    merged.pensionSavings = {
      ...merged.pensionSavings,
      accounts: merged.pensionSavings.accounts.map((account) => ({
        ...account,
        owner: account.owner === "spouse" ? "spouse" : "self",
        policyNumber: account.policyNumber ?? "",
        fundId: account.fundId ?? "",
        pensionProductRef: normalizePensionProductRef(account.pensionProductRef),
        hasActiveLoan: account.hasActiveLoan === true,
        reportId: typeof account.reportId === "string" ? account.reportId : null,
        lifeAnnuityFrom60: account.lifeAnnuityFrom60 === true,
        payoutPlan: normalizePayoutPlan(account.payoutPlan),
        inheritable: normalizeInheritable(account.inheritable),
        insuranceCoverages: normalizeInsuranceCoverages(account.insuranceCoverages),
        investmentAndFees: {
          ...account.investmentAndFees,
          reportedYtdReturnPercent: finiteOrNull(account.investmentAndFees?.reportedYtdReturnPercent),
          feeDiscountEndDate:
            typeof account.investmentAndFees?.feeDiscountEndDate === "string" &&
            account.investmentAndFees.feeDiscountEndDate !== ""
              ? account.investmentAndFees.feeDiscountEndDate
              : null,
          expectedAllInFeePercent: finiteOrNull(account.investmentAndFees?.expectedAllInFeePercent),
        },
        contributions: {
          ...EMPTY_ACCOUNT_CONTRIBUTIONS,
          ...account.contributions,
        },
      })),
      reports: normalizeReports(merged.pensionSavings.reports),
    };
  }
  if (!Array.isArray(merged.equity?.holdings)) {
    merged.equity = EMPTY_PROFILE.equity;
  } else {
    // Holdings saved before vesting tranches or exchange rates existed lack those fields.
    merged.equity = {
      holdings: merged.equity.holdings.map((holding) => ({
        ...holding,
        employerGrantDetails: {
          ...EMPTY_EMPLOYER_GRANT_DETAILS,
          ...holding.employerGrantDetails,
          usdToIlsRateAtGrant: validRate(holding.employerGrantDetails?.usdToIlsRateAtGrant),
          keepsVestingAfterLeaving: holding.employerGrantDetails?.keepsVestingAfterLeaving === true,
          owner: holding.employerGrantDetails?.owner === "spouse" ? "spouse" : "self",
          vestingTranches: Array.isArray(holding.employerGrantDetails?.vestingTranches)
            ? holding.employerGrantDetails.vestingTranches.map((tranche) => ({
                ...createEmptyVestingTranche(),
                ...tranche,
              }))
            : [],
          vestingSchedule: {
            ...EMPTY_VESTING_SCHEDULE,
            ...holding.employerGrantDetails?.vestingSchedule,
          },
        },
        esppDetails: {
          ...holding.esppDetails,
          usdToIlsRateAtPurchase: validRate(holding.esppDetails?.usdToIlsRateAtPurchase),
        },
        personalPurchaseDetails: {
          ...holding.personalPurchaseDetails,
          usdToIlsRateAtPurchase: validRate(holding.personalPurchaseDetails?.usdToIlsRateAtPurchase),
        },
        purchaseLots: Array.isArray(holding.purchaseLots)
          ? holding.purchaseLots.map((lot) => ({
              ...createEmptyPurchaseLot(),
              ...lot,
              usdToIlsRate: validRate(lot?.usdToIlsRate),
            }))
          : [],
      })),
      usdToIlsRate: validRate(merged.equity.usdToIlsRate),
      usdToIlsRateDate:
        validRate(merged.equity.usdToIlsRate) !== null &&
        typeof merged.equity.usdToIlsRateDate === "string"
          ? merged.equity.usdToIlsRateDate
          : null,
    };
  }
  // Profiles saved before bank deposits existed lack the field entirely.
  merged.bankDeposits = Array.isArray(merged.bankDeposits)
    ? merged.bankDeposits.flatMap((entry): BankDeposit[] => {
        if (typeof entry !== "object" || entry === null) return [];
        const deposit = entry as Partial<BankDeposit>;
        if (typeof deposit.id !== "string" || deposit.id === "") return [];
        return [
          {
            id: deposit.id,
            bankName: typeof deposit.bankName === "string" ? deposit.bankName : "",
            amount: finiteOrNull(deposit.amount),
            startDate: typeof deposit.startDate === "string" ? deposit.startDate : null,
            maturityDate: typeof deposit.maturityDate === "string" ? deposit.maturityDate : null,
            rateType:
              deposit.rateType === "fixed" || deposit.rateType === "variable"
                ? deposit.rateType
                : null,
            annualInterestRatePercent: finiteOrNull(deposit.annualInterestRatePercent),
            cpiLinked: deposit.cpiLinked === true,
            autoRenew: deposit.autoRenew === true,
          },
        ];
      })
    : [];
  return merged;
}

function isSameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => isSameValue(left[key], right[key]));
}

/**
 * True once anything in the profile differs from a fresh one, whether it was typed, imported or
 * read from a clearing-house report. Comparing with `EMPTY_PROFILE` (rather than listing fields)
 * keeps this right when a field is added later.
 */
export function hasProfileData(profile: ProfileData): boolean {
  return !isSameValue(profile, EMPTY_PROFILE);
}

/** The top-level parts of a profile that an exported file carries, each of which can be present or absent. */
export const PROFILE_SECTIONS = [
  "personal",
  "spouse",
  "taxExemptionBasket",
  "bituachLeumi",
  "pensionSavings",
  "equity",
  "bankDeposits",
  "expenses",
  "assumptions",
] as const;

export type ProfileSection = (typeof PROFILE_SECTIONS)[number];

/** True once the section differs from a fresh profile's. */
export function profileSectionHasData(profile: ProfileData, section: ProfileSection): boolean {
  return !isSameValue(profile[section], EMPTY_PROFILE[section]);
}

export type RetirementScenario = "standard" | "early" | "delayed";
