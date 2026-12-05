import {
  normalizePayoutPlan,
  type BankDepositRateType,
  type PensionAccount,
  type ProductCategory,
  type ProfileData,
  type StockHolding,
  type TaxTrack,
} from "../types";
import { ACCESS_RULES } from "./accessRules";
import {
  aggregateBankDepositsBalance,
  aggregateBankDepositsRealReturn,
  bankDepositRealReturn,
  bankDepositValueIls,
} from "./bankDeposits";
import { DEFAULT_CURRENT_AGE } from "./constants";
import {
  contributionSalaryBase,
  futureValueOfMonthlyContributions,
  monthlyContributionForAccount,
} from "./contributions";
import {
  accountsInPlan,
  holdingValueIls,
  ownAccounts,
  realAnnualReturnRate,
  resolveCurrentAge,
  usdToIlsRate,
} from "./profileBasics";
import { holdingLots } from "./purchaseLots";
import { TAX_RATES } from "./taxRates";
import {
  engineNowMs,
  fromConst,
  fromDerived,
  fromProfile,
  fromStep,
  input,
  isTracing,
  recordStep,
  recordTable,
  withScope,
  type TraceStepBody,
} from "./trace";
import {
  batchStatusAtRetirement,
  employerShareBatches,
  momentAfterYears,
  yearsBetween,
} from "./vesting";

/** The kinds of savings a retirement income can be drawn from. */
export type SourceKind =
  | "pensionFund"
  | "providentFund"
  | "managersInsurance"
  | "studyFund"
  | "otherInvestments";

export const SOURCE_KINDS: readonly SourceKind[] = [
  "pensionFund",
  "providentFund",
  "managersInsurance",
  "studyFund",
  "otherInvestments",
];

/** A fixed lifelong-style monthly payment an account converts into (today's money). */
export interface SourceAnnuity {
  monthly: number;
  /** Age the payments start (may be fractional). */
  startAge: number;
  /** `override`: the user's own estimate. `factor`: balance at the start age / conversion factor. */
  origin: "override" | "factor";
}

/**
 * How money taken out of a source is taxed in retirement:
 * - `pension`: pension-like income at the brackets, partly exempt from the
 *   statutory retirement age (Section 9A).
 * - `capitalGains`: only the real gain is taxed, at a flat rate; a source
 *   can also carry an `ordinaryLayer` taxed at the brackets (Section 102).
 * - `ordinaryIncome`: the whole withdrawal is ordinary income at the
 *   brackets, with no pension exemption (employer stock that is taxed as
 *   salary on sale).
 * - `exempt`: tax-free (study fund within the deposit ceilings).
 */
export type TaxTreatment = "pension" | "capitalGains" | "ordinaryIncome" | "exempt";

/**
 * How a pension account contributes to the estimated inheritable pension balance.
 * Non-pension investments omit this field and are excluded from the estimate.
 */
export interface SourceInheritable {
  /** Fraction (`0`..`1`) of this account treated as inheritable. */
  share: number;
  /** Guaranteed annuity payment months paid to heirs after the annuity starts (`0` when none). */
  guaranteedPaymentMonths: number;
  /** Account product category (null when uncategorized) for grouping in breakdown views. */
  productCategory: ProductCategory | null;
}

export interface RetirementSource {
  id: string;
  kind: SourceKind;
  /** Balance today, in ILS. */
  balance: number;
  /** Ongoing monthly deposits until retirement, in today's money. */
  monthlyContribution: number;
  /** Age from which the capital can be spent; 0 = always accessible. */
  unlockAge: number;
  /** Balance grown to retirement plus all deposits made until then, in today's money. */
  valueAtRetirement: number;
  /** Set when the account pays a fixed annuity instead of being drawn down as capital. */
  annuity: SourceAnnuity | null;
  taxTreatment: TaxTreatment;
  /** Part of today's balance that is not taxable gain (`capitalGains` sources only), in today's money. */
  costBasis: number;
  /**
   * Part of today's balance that is taxed as ordinary income when sold
   * instead of as a gain (`capitalGains` sources only): the grant-date value
   * of Section 102 shares. It stays fixed while the balance grows, so growth
   * above it is a capital gain.
   */
  ordinaryLayer: number;
  /** Tax rate on a realised gain (`capitalGains` sources only). */
  capitalGainsTaxRate: number;
  /**
   * The yearly return above inflation the source grows at, in today's money. The plan's real
   * return for every source except the bank deposits, which earn their own rates.
   */
  realReturn: number;
  /**
   * The employer-share lots the balance is made of, when the owner's grants can be sold one batch
   * at a time (the Section 102 and ordinary-income employer stock). Their balances add up to
   * `balance` and their ordinary layers to `ordinaryLayer`.
   */
  lots?: SourceLot[];
  /** Present on pension accounts only; omitted for non-pension investments. */
  inheritable?: SourceInheritable;
}

/** One batch of employer shares inside a source: what it holds today and the part of that taxed as ordinary income. */
export interface SourceLot {
  /** The holding's ticker, or its company name. */
  label: string;
  /** The award's grant date, for telling the lots of one holding apart; null when unknown. */
  grantDate: string | null;
  balance: number;
  ordinaryLayer: number;
  /** Part of `balance` that is neither ordinary income nor a taxable gain; it stays fixed while the balance grows. */
  exempt: number;
}

/** Ids of the sources made of investments rather than of a pension account. */
export const OTHER_INVESTMENTS_SOURCE_ID = "other-investments";
export const BANK_DEPOSITS_SOURCE_ID = "bank-deposits";
export const SECTION_102_SOURCE_ID = "employer-stock-section-102";
export const ORDINARY_STOCK_SOURCE_ID = "employer-stock-ordinary-income";

const NON_ACCOUNT_SOURCE_IDS = new Set([
  OTHER_INVESTMENTS_SOURCE_ID,
  BANK_DEPOSITS_SOURCE_ID,
  SECTION_102_SOURCE_ID,
  ORDINARY_STOCK_SOURCE_ID,
]);

/** The trace scope a source's steps are recorded under: the account, or the investment bucket. */
export function sourceTraceScope(source: Pick<RetirementSource, "id" | "kind">): string {
  return NON_ACCOUNT_SOURCE_IDS.has(source.id) ? source.id : `account[${source.id}]`;
}

export function sourceKindForCategory(category: ProductCategory | null): SourceKind {
  switch (category) {
    case "providentFund":
    case "investmentProvidentFund":
    case "iraProvidentFund":
      return "providentFund";
    case "managersInsurance":
      return "managersInsurance";
    case "studyFund":
      return "studyFund";
    case "financialSavingsPolicy":
      return "otherInvestments";
    case "comprehensivePension":
    case "generalPension":
    default:
      // Uncategorized accounts keep the pre-categorization behaviour: pension-like.
      return "pensionFund";
  }
}

/**
 * Only the investment provident fund (gemel lehashkaa), pure savings policies,
 * and non-pension investments are taxed as capital gains. Every other provident
 * fund defaults to pension-like taxation unless its tax-layer breakdown says
 * otherwise, and uncategorized accounts stay pension-like.
 */
function taxTreatmentForCategory(category: ProductCategory | null): TaxTreatment {
  switch (category) {
    case "investmentProvidentFund":
    case "financialSavingsPolicy":
      return "capitalGains";
    case "studyFund":
      return "exempt";
    default:
      return "pension";
  }
}

/** Where the dollar rate behind a trace note came from. */
function fxRateOrigin(profile: ProfileData): string {
  const { usdToIlsRate: stored, usdToIlsRateDate: date } = profile.equity;
  if (stored !== usdToIlsRate(profile)) return "FALLBACK_USD_TO_ILS_RATE, as the profile holds no rate";
  return date
    ? `Bank of Israel rate of ${date}, from profile.equity.usdToIlsRate`
    : "entered by the user, profile.equity.usdToIlsRate";
}

/** Today's balance of all bank deposits in ILS; they are a source of their own, taxed like other cash. */
function bankDepositsValue(profile: ProfileData): number {
  return aggregateBankDepositsBalance(
    profile.bankDeposits,
    profile.assumptions.inflationPct,
    engineNowMs(),
  );
}

/**
 * The part of a holding's value that is taxable gain, in shekels, for a holding that stays in the
 * generic investments bucket: worked out from its lots (rule R), which for an ESPP or private
 * holding without any are its own purchase date and price; else its declared unrealized gain,
 * capped at its value. Employer grants are taxed by route (see `employerLots`) and are not
 * covered here.
 */
export function holdingTaxableGainIls(holding: StockHolding, fxRate: number): number {
  const lots = holdingLots(holding, fxRate);
  if (lots) return lots.gainIls;
  const declaredUsd = Math.max(holding.personalPurchaseDetails.unrealizedCapitalGainUSD ?? 0, 0);
  return Math.min(declaredUsd * fxRate, holdingValueIls(holding, fxRate));
}

/**
 * Cost basis and tax rate of the non-pension investments bucket. Without
 * declared unrealized gains the whole balance counts as basis, so no gain is
 * taxed; entered equity gains are carved out of it, and each holding's own
 * tax rate is blended in by market value. A holding with purchase lots, or an
 * ESPP or private one with a purchase date and price, has its gain worked out
 * from them (rule R) instead of from its entered unrealized gain. Section 3(i)
 * employer shares have the value at grant as their basis (that part was
 * already taxed as income) and are taxed at the statutory rate.
 */
function otherInvestmentsTaxProfile(
  profile: ProfileData,
  holdings: StockHolding[],
  nonTrustee: EquitySplit["nonTrustee"],
): { costBasis: number; rate: number; value: number; gains: number; weightedRate: number } {
  const defaultRate = TAX_RATES.capitalGainsRate;
  const fxRate = usdToIlsRate(profile);
  const otherAssets = profile.pensionSavings.otherAssets ?? 0;
  let value = otherAssets + nonTrustee.value;
  let gains = nonTrustee.value - nonTrustee.grantValue;
  let weightedRate = (otherAssets + nonTrustee.value) * defaultRate;
  for (const holding of holdings) {
    const holdingValue = holdingValueIls(holding, fxRate);
    const details = holding.personalPurchaseDetails;
    gains += holdingTaxableGainIls(holding, fxRate);
    weightedRate +=
      holdingValue *
      (typeof details.capitalGainsTaxRatePercent === "number"
        ? details.capitalGainsTaxRatePercent / 100
        : defaultRate);
    value += holdingValue;
  }
  return {
    costBasis: Math.max(value - gains, 0),
    rate: value > 0 ? weightedRate / value : defaultRate,
    value,
    gains,
    weightedRate,
  };
}

const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

/** Years from now until an ISO date (negative when in the past); null when unparseable. */
function yearsUntilDate(isoDate: string | null): number | null {
  if (!isoDate) return null;
  const time = Date.parse(isoDate);
  return Number.isNaN(time) ? null : (time - engineNowMs()) / MS_PER_YEAR;
}

/**
 * How an employer-granted holding is taxed when sold in retirement:
 * - `section102Capital`: Section 102 capital-gains route with the holding
 *   period met. The lower of the value at grant and the proceeds is ordinary
 *   income at the brackets; anything above it is a flat-rate capital gain.
 * - `ordinaryIncome`: the whole proceeds are ordinary income (Section 102
 *   ordinary-income route, or a disqualifying disposal on the capital route).
 * - `nonTrustee`: Section 3(i); the value at grant was taxed as income, so
 *   only the growth above it is a flat-rate capital gain.
 */
export type EmployerStockRoute = "section102Capital" | "ordinaryIncome" | "nonTrustee";

/**
 * The route of an employer-granted holding's shares sold `yearsToSale` years
 * from now. A missing tax track is taken as the Section 102 capital-gains
 * route, the usual one. The 24-month holding period counts from the grant
 * date of the award, the same for every batch of it, and is met unless a
 * known grant date falls too close to the sale; with no date and no
 * confirmation the period is assumed to be met.
 */
function stockRoute(
  taxTrack: TaxTrack | null,
  grantDate: string | null,
  holdingPeriodConfirmed: boolean,
  yearsToSale: number,
): EmployerStockRoute {
  switch (taxTrack ?? "section102CapitalGainsTrustee") {
    case "section102OrdinaryIncomeTrustee":
      return "ordinaryIncome";
    case "section3iNonTrustee":
      return "nonTrustee";
    default: {
      const untilGrant = yearsUntilDate(grantDate);
      const heldAtSale = untilGrant === null ? null : yearsToSale - untilGrant;
      const periodMet =
        holdingPeriodConfirmed ||
        heldAtSale === null ||
        heldAtSale >= TAX_RATES.section102HoldingPeriodYears;
      return periodMet ? "section102Capital" : "ordinaryIncome";
    }
  }
}

/** The route of an employer holding's shares when they are sold at retirement, `yearsToRetirement` years from now. */
export function employerStockRoute(
  holding: StockHolding,
  yearsToRetirement: number,
): EmployerStockRoute {
  const { taxTrack, trusteeHoldingPeriodMet, grantDate } = holding.employerGrantDetails;
  return stockRoute(taxTrack, grantDate, trusteeHoldingPeriodMet, yearsToRetirement);
}

/** Shares of one employer holding that are taxed alike: their value, the part of it worth that at the grant, and the route. */
interface EmployerLot {
  value: number;
  /**
   * Value at the grant date, never above `value`; missing grant prices count as zero. On the Section 102
   * capital route it is worth the dollar rate at the grant when that is known, so it is what is taxed as salary.
   */
  grantValue: number;
  /** The part of `value` that is neither salary nor a taxed gain: the change in the dollar rate since the grant (Section 102 capital route only). */
  exempt: number;
  route: EmployerStockRoute;
  label: string;
  grantDate: string | null;
}

/**
 * Splits an employer holding into lots, one per batch of shares (see
 * `employerShareBatches`) that the owner still has when they retire. A batch
 * that vests after retirement is dropped unless the grant keeps vesting after
 * leaving; a kept one is sold when it vests. Every lot follows the award's
 * grant date for the 24-month test, and a batch's own price at grant when it
 * has one. Awards cost the employee nothing, so a lot's grant value is the
 * part of its proceeds that is ordinary income (Section 102) or
 * already-taxed income (Section 3(i)).
 */
function employerLots(
  holding: StockHolding,
  yearsToRetirement: number,
  fxRate: number,
  vestingRows: (string | number)[][] | null,
): EmployerLot[] {
  const details = holding.employerGrantDetails;
  const shareValue = (holding.currentMarketPriceUSD ?? 0) * fxRate;
  const holdingGrantPrice = Math.max(details.costBasisAtGrantUSD ?? 0, 0);
  const rateAtGrant =
    details.usdToIlsRateAtGrant !== null && Number.isFinite(details.usdToIlsRateAtGrant) && details.usdToIlsRateAtGrant > 0
      ? details.usdToIlsRateAtGrant
      : null;
  const nowMs = engineNowMs();
  const retirementMs = momentAfterYears(nowMs, yearsToRetirement);

  const lots: EmployerLot[] = [];
  for (const batch of employerShareBatches(holding)) {
    const status = batchStatusAtRetirement(holding, batch, retirementMs);
    vestingRows?.push([holding.id, batch.vestDate ?? "", batch.quantity, status]);
    if (status === "forfeited") continue;
    const yearsToSale =
      batch.vestMs === null
        ? yearsToRetirement
        : Math.max(yearsToRetirement, yearsBetween(nowMs, batch.vestMs));
    const value = batch.quantity * shareValue;
    const grantPriceUSD = Math.max(batch.grantPriceUSD ?? holdingGrantPrice, 0);
    const route = stockRoute(details.taxTrack, details.grantDate, details.trusteeHoldingPeriodMet, yearsToSale);
    const grantValueNow = batch.quantity * grantPriceUSD * fxRate;
    // On the capital route the salary part is the grant's price in shekels on the day of the grant; the
    // change in the dollar rate since then is neither salary nor a taxed gain, as with the rate rule of purchases.
    const grantValueThen =
      route === "section102Capital" && rateAtGrant !== null ? batch.quantity * grantPriceUSD * rateAtGrant : grantValueNow;
    const grantValue = Math.min(grantValueThen, value);
    lots.push({
      value,
      grantValue,
      exempt: Math.min(Math.max(grantValueNow - grantValueThen, 0), value - grantValue),
      route,
      label: holding.tickerSymbol || holding.companyName,
      grantDate: details.grantDate,
    });
  }
  return lots;
}

interface EquitySplit {
  /** Section 102 capital-route shares: value, the part taxed as ordinary income, and the lots they are made of. */
  capitalRoute: { value: number; ordinaryLayer: number; exempt: number; lots: SourceLot[] };
  /** Employer shares taxed entirely as ordinary income, by value, and the lots they are made of. */
  ordinaryValue: number;
  ordinaryLots: SourceLot[];
  /** Section 3(i) shares: value and the part already taxed as income at the grant. */
  nonTrustee: { value: number; grantValue: number };
  /** Every other holding, which stays in the generic investments bucket. */
  rest: StockHolding[];
}

/** Adds `lot` to `lots`, joining it to the lot of the same holding and grant date when there is one. */
function addSourceLot(lots: SourceLot[], lot: SourceLot): void {
  const same = lots.find(({ label, grantDate }) => label === lot.label && grantDate === lot.grantDate);
  if (same) {
    same.balance += lot.balance;
    same.ordinaryLayer += lot.ordinaryLayer;
    same.exempt += lot.exempt;
  } else {
    lots.push({ ...lot });
  }
}

function splitEquityByTaxRoute(profile: ProfileData, yearsToRetirement: number): EquitySplit {
  const split: EquitySplit = {
    capitalRoute: { value: 0, ordinaryLayer: 0, exempt: 0, lots: [] },
    ordinaryValue: 0,
    ordinaryLots: [],
    nonTrustee: { value: 0, grantValue: 0 },
    rest: [],
  };
  const lotRows: (string | number)[][] = [];
  const vestingRows: (string | number)[][] | null = isTracing() ? [] : null;
  const fxRate = usdToIlsRate(profile);
  for (const holding of profile.equity.holdings) {
    if (holding.investmentCategory !== "employerGrantedStock") {
      split.rest.push(holding);
      continue;
    }
    for (const lot of employerLots(holding, yearsToRetirement, fxRate, vestingRows)) {
      if (isTracing()) lotRows.push([holding.id, lot.value, lot.grantValue, lot.exempt, lot.route]);
      switch (lot.route) {
        case "section102Capital":
          split.capitalRoute.value += lot.value;
          split.capitalRoute.ordinaryLayer += lot.grantValue;
          split.capitalRoute.exempt += lot.exempt;
          addSourceLot(split.capitalRoute.lots, {
            label: lot.label,
            grantDate: lot.grantDate,
            balance: lot.value,
            ordinaryLayer: lot.grantValue,
            exempt: lot.exempt,
          });
          break;
        case "ordinaryIncome":
          split.ordinaryValue += lot.value;
          addSourceLot(split.ordinaryLots, {
            label: lot.label,
            grantDate: lot.grantDate,
            balance: lot.value,
            ordinaryLayer: 0,
            exempt: 0,
          });
          break;
        default:
          split.nonTrustee.value += lot.value;
          split.nonTrustee.grantValue += lot.grantValue;
      }
    }
  }
  if (vestingRows && vestingRows.length > 0) {
    recordTable("employerVesting", () => ({
      title: "Employer-granted share batches and whether the owner still has them at retirement",
      columns: ["holdingId", "vestDate", "quantity", "status"],
      rows: vestingRows,
      note: "A batch is vested when its vest date is on or before the retirement date (an empty date counts as vested). status is vested, keptByGrant (still unvested, but the grant keeps vesting after leaving) or forfeited (still unvested and lost). Forfeited batches are left out of the employerLots table. Batches kept by the grant are counted from retirement and sold when they vest.",
    }));
  }
  if (lotRows.length > 0) {
    recordTable("employerLots", () => ({
      title: "Employer-granted share lots and their tax route",
      columns: ["holdingId", "valueIls", "grantValueIls", "fxExemptIls", "route"],
      rows: lotRows,
      note: `Values are quantity × price in USD × ${fxRate} (${fxRateOrigin(profile)}); grantValueIls is the part worth that at the grant (ordinary income on the Section 102 capital route, already-taxed income on Section 3(i)). On the Section 102 capital route, when the dollar rate at the grant is known, grantValueIls uses it instead of the current rate, and fxExemptIls is the grant price in dollars × the rise of the rate since the grant, which is neither ordinary income nor taxed gain (never below 0, never above the rest of the value). It is 0 on the other routes and when the rate at the grant is unknown. One lot per batch in the employerVesting table that is not forfeited. A lot is sold at the later of retirement and its vest date, and on the Section 102 capital route it stays on that route when the sale falls at least ${TAX_RATES.section102HoldingPeriodYears} years after the award's grant date (or the holding period is confirmed, or the grant date is unknown).`,
    }));
  }
  return split;
}

/** Years until a study fund can be withdrawn without tax: its liquidity date, else the join date plus the waiting period; null when neither is known. */
function studyFundYearsToLiquidity(account: PensionAccount): number | null {
  return (
    yearsUntilDate(account.liquidityDate) ??
    (() => {
      const sinceJoin = yearsUntilDate(account.joinDate);
      return sinceJoin === null ? null : sinceJoin + ACCESS_RULES.studyFundLiquidityYears;
    })()
  );
}

/**
 * Age from which an account's capital can be spent. An uncategorized account
 * is treated as accessible (the pre-categorization behaviour); the dashboard
 * flags those accounts so the user can set the product type.
 */
export function accountUnlockAge(account: PensionAccount, currentAge: number): number {
  switch (account.productCategory) {
    case "comprehensivePension":
    case "generalPension":
    case "managersInsurance":
    case "providentFund":
    case "iraProvidentFund":
      return ACCESS_RULES.earliestAnnuityAge;
    case "studyFund": {
      const yearsToLiquidity = studyFundYearsToLiquidity(account);
      return yearsToLiquidity === null
        ? ACCESS_RULES.alwaysAccessibleAge
        : currentAge + Math.max(yearsToLiquidity, 0);
    }
    case "investmentProvidentFund":
    case "financialSavingsPolicy":
    default:
      return ACCESS_RULES.alwaysAccessibleAge;
  }
}

/** Resolved payout intent for an account (or its flexible capital/Tikun-190 portion). */
export interface ResolvedPayoutPlan {
  mode: "drawdown" | "annuity" | "partial";
  /** Fraction (`0`..`1`) of the flexible portion taken as a lifelong annuity. */
  annuityShare: number;
  /** Whether the user explicitly chose a payout mode (vs. product default). */
  explicit: boolean;
}

/**
 * Whether an account gives the owner a genuine annuity-vs-drawdown choice:
 * - Investment provident funds (gemel lehashkaa): always flexible.
 * - Provident / IRA provident funds (not already paying): flexible unless 100% post-2008 annuity.
 * - Managers' insurance (not already paying): flexible only when it holds pre-2008 capital or Tikun 190 funds.
 * - Pension funds, study funds, pure savings policies, and uncategorized accounts: not flexible.
 */
export function isFlexiblePayoutAccount(account: PensionAccount): boolean {
  if (account.accountStatus === "payingAnnuity") return false;
  switch (account.productCategory) {
    case "investmentProvidentFund":
      return true;
    case "providentFund":
    case "iraProvidentFund": {
      const pre2008 = Math.max(account.balanceBreakdown.pre2008CapitalBalance ?? 0, 0);
      const tikun190 = Math.max(account.balanceBreakdown.tikun190CapitalBalance ?? 0, 0);
      if (pre2008 > 0 || tikun190 > 0) return true;
      const post2008 = Math.max(account.balanceBreakdown.post2008AnnuityBalance ?? 0, 0);
      const severance = Math.max(account.balanceBreakdown.severanceBalance ?? 0, 0);
      const nonSeverance = Math.max((account.totalAccumulatedBalance ?? 0) - severance, 0);
      if (post2008 > 0 && nonSeverance > 0 && post2008 >= nonSeverance * 0.99) return false;
      return true;
    }
    case "managersInsurance": {
      const pre2008 = Math.max(account.balanceBreakdown.pre2008CapitalBalance ?? 0, 0);
      const tikun190 = Math.max(account.balanceBreakdown.tikun190CapitalBalance ?? 0, 0);
      return pre2008 > 0 || tikun190 > 0;
    }
    default:
      return false;
  }
}

/**
 * Reconciles `account.payoutPlan` with legacy `lifeAnnuityFrom60` and product defaults.
 * For flexible accounts this describes how the flexible portion is taken; for annuity-only
 * accounts it resolves to `"annuity"`, and for drawdown-only accounts to `"drawdown"`.
 */
export function resolveAccountPayoutPlan(account: PensionAccount): ResolvedPayoutPlan {
  const category = account.productCategory;
  if (category === null || category === "studyFund" || category === "financialSavingsPolicy") {
    return { mode: "drawdown", annuityShare: 0, explicit: false };
  }
  if (account.accountStatus === "payingAnnuity") {
    return { mode: "annuity", annuityShare: 1, explicit: false };
  }
  const flexible = isFlexiblePayoutAccount(account);
  if (!flexible) {
    return { mode: "annuity", annuityShare: 1, explicit: false };
  }
  const plan = normalizePayoutPlan(account.payoutPlan);
  if (plan.mode === "drawdown") return { mode: "drawdown", annuityShare: 0, explicit: true };
  if (plan.mode === "annuity") return { mode: "annuity", annuityShare: 1, explicit: true };
  if (plan.mode === "partial") {
    const pct = Math.min(Math.max(plan.annuityPercent ?? 50, 1), 99);
    return { mode: "partial", annuityShare: pct / 100, explicit: true };
  }
  // Legacy `lifeAnnuityFrom60` stays effective only on investment provident funds.
  if (category === "investmentProvidentFund" && account.lifeAnnuityFrom60 === true) {
    return { mode: "annuity", annuityShare: 1, explicit: true };
  }
  return { mode: "drawdown", annuityShare: 0, explicit: false };
}

/**
 * An investment provident fund whose owner chose to take any share as a life annuity from age 60 (rule U).
 * The legacy `lifeAnnuityFrom60` toggle is ignored for every other product category.
 */
export function takesGemelAnnuity(account: PensionAccount): boolean {
  return account.productCategory === "investmentProvidentFund" && resolveAccountPayoutPlan(account).annuityShare > 0;
}

/**
 * Whether any part of this account intends to convert into a lifelong annuity:
 * - Pension funds: always.
 * - Managers' insurance: whenever any non-capital portion exists or the flexible layer annuitizes.
 * - Investment provident funds: when `payoutPlan` / `lifeAnnuityFrom60` selects an annuity share > 0.
 * - Provident / IRA provident funds: when already paying, holding post-2008 annuity funds, or selecting an annuity share > 0.
 */
export function accountWantsAnnuity(account: PensionAccount): boolean {
  switch (account.productCategory) {
    case "comprehensivePension":
    case "generalPension":
      return true;
    case "managersInsurance": {
      if (account.accountStatus === "payingAnnuity") return true;
      const balance = Math.max(account.totalAccumulatedBalance ?? 0, 0);
      const pre2008 = Math.max(account.balanceBreakdown.pre2008CapitalBalance ?? 0, 0);
      const tikun190 = Math.max(account.balanceBreakdown.tikun190CapitalBalance ?? 0, 0);
      const allCapitalLayer = balance > 0 && pre2008 + tikun190 >= balance * 0.99;
      if (allCapitalLayer) return resolveAccountPayoutPlan(account).annuityShare > 0;
      return true;
    }
    case "investmentProvidentFund":
      return resolveAccountPayoutPlan(account).annuityShare > 0;
    case "providentFund":
    case "iraProvidentFund":
      return (
        account.accountStatus === "payingAnnuity" ||
        (account.balanceBreakdown.post2008AnnuityBalance ?? 0) > 0 ||
        resolveAccountPayoutPlan(account).annuityShare > 0
      );
    default:
      return false;
  }
}

const GEMEL_ANNUITY_NOTE =
  "Investment provident fund taken as a life annuity from age 60 (rule U, not confirmed): the balance moves to a paying fund and the annuity is tax-free, so no tax is charged on it here.";

/**
 * Whether the conversion factor entered for an account can be used. A pension fund's factor is the
 * fund's own and applies whether or not the statement calls it guaranteed; managers insurance may
 * use a different one at retirement, so its factor counts only when the user marks it guaranteed.
 * Provident and investment provident funds have no factor of their own: the entered factor is the
 * receiving paying fund's, so it counts whenever the account annuitizes.
 */
function conversionFactorApplies(
  kind: SourceKind,
  hasGuaranteedFactor: boolean,
  providentOrGemelAnnuity: boolean,
): boolean {
  return hasGuaranteedFactor || kind === "pensionFund" || providentOrGemelAnnuity;
}

/**
 * Whether an account that intends to pay a lifelong annuity has neither a monthly estimate nor a usable
 * conversion factor, so the plan draws it down as capital instead. An account without a product
 * type is left out: the product-type gap asks for that first.
 */
export function lacksAnnuityInputs(account: PensionAccount): boolean {
  if (account.productCategory === null) return false;
  if (!accountWantsAnnuity(account)) return false;
  const kind = sourceKindForCategory(account.productCategory);
  const providentOrGemel = kind === "providentFund";
  const { estimatedMonthlyAnnuity, hasGuaranteedFactor, conversionFactor } = account.annuityParameters;
  if (estimatedMonthlyAnnuity !== null && estimatedMonthlyAnnuity > 0) return false;
  return !(
    conversionFactorApplies(kind, hasGuaranteedFactor, providentOrGemel) &&
    conversionFactor !== null &&
    conversionFactor > 0
  );
}

/** Step ids and the profile-path helper an account's trace steps refer back to. */
interface AccountTraceRefs {
  retirementAge: string;
  rate: string;
  unlockAge: string;
  valueAtRetirement: string;
  field: (name: string) => string;
}

/** Whether an account would pay a lifelong annuity that the owner can start later than the earliest age. */
export function startsAnnuityByChoice(account: PensionAccount): boolean {
  if (account.productCategory === null || lacksAnnuityInputs(account)) return false;
  if (!accountWantsAnnuity(account)) return false;
  return account.accountStatus !== "payingAnnuity" || takesGemelAnnuity(account);
}

function buildAnnuity(
  account: PensionAccount,
  kind: SourceKind,
  allowAnnuity: boolean,
  unlockAge: number,
  retirementAge: number,
  valueAtRetirement: number,
  rate: number,
  chosenStartAge: number | null,
  refs: AccountTraceRefs | null,
  overrideScale = 1,
): SourceAnnuity | null {
  const gemelAnnuity = takesGemelAnnuity(account);
  const providentOrGemel = kind === "providentFund";
  if (!allowAnnuity) {
    recordStep("annuity", () => ({
      title: "Monthly annuity",
      formula: "only pension funds, managers insurance, and annuitized provident balances convert into a monthly annuity",
      inputs: { kind: input(kind, fromDerived("source kind from the product category")) },
      output: "none",
      note: "This kind of savings is drawn down as capital.",
    }));
    return null;
  }
  const { estimatedMonthlyAnnuity, hasGuaranteedFactor, conversionFactor } =
    account.annuityParameters;
  // An account that already pays an annuity does so from the retirement age
  // regardless of the product's earliest-access age. An investment provident
  // fund never starts before 60: that is when the money can move to a paying fund.
  const paying = account.accountStatus === "payingAnnuity" && !gemelAnnuity;
  const earliestStartAge = gemelAnnuity
    ? Math.max(retirementAge, ACCESS_RULES.investmentGemelAnnuityAge)
    : paying
      ? retirementAge
      : Math.max(retirementAge, unlockAge);
  // The owner may start later, never earlier; an account that already pays has started.
  const chosen = paying ? null : chosenStartAge;
  const startAge = Math.max(earliestStartAge, chosen ?? 0);
  const startAgeId = recordStep("annuityStartAge", (): TraceStepBody => {
    const chosenInput = (expr: string) =>
      chosen === null
        ? {}
        : {
            expr: `max(${expr}, pensionStartAge)`,
            inputs: { pensionStartAge: input(chosen, fromProfile("personal.pensionStartAge")) },
          };
    const chosenFormula = chosen === null ? "" : ", or the pension start age the user chose if that is later";
    if (gemelAnnuity) {
      const pick = chosenInput("retirementAge, investmentGemelAnnuityAge");
      return {
        title: "Age the annuity starts",
        formula: `investment provident fund taken as an annuity: the later of the retirement age and the earliest age it can move to a paying fund${chosenFormula}`,
        expr: pick.expr ?? "max(retirementAge, investmentGemelAnnuityAge)",
        inputs: {
          retirementAge: input(retirementAge, fromStep(refs?.retirementAge ?? "")),
          investmentGemelAnnuityAge: input(
            ACCESS_RULES.investmentGemelAnnuityAge,
            fromConst("ACCESS_RULES.investmentGemelAnnuityAge"),
          ),
          ...pick.inputs,
        },
        output: startAge,
      };
    }
    const pick = chosenInput("retirementAge, unlockAge");
    return {
      title: "Age the annuity starts",
      formula: paying
        ? "an account already paying an annuity pays from the retirement age"
        : `the later of the retirement age and the earliest access age${chosenFormula}`,
      expr: paying ? "retirementAge" : (pick.expr ?? "max(retirementAge, unlockAge)"),
      inputs: {
        retirementAge: input(retirementAge, fromStep(refs?.retirementAge ?? "")),
        ...(paying ? {} : { unlockAge: input(unlockAge, fromStep(refs?.unlockAge ?? "")) }),
        ...pick.inputs,
      },
      output: startAge,
    };
  });
  const annuityNote = gemelAnnuity ? GEMEL_ANNUITY_NOTE : undefined;

  if (estimatedMonthlyAnnuity !== null && estimatedMonthlyAnnuity > 0) {
    const scaledMonthly = estimatedMonthlyAnnuity * overrideScale;
    const isScaled = Math.abs(overrideScale - 1) > 1e-9;
    recordStep("annuityMonthly", () => ({
      title: "Monthly annuity (the user's own estimate)",
      formula: isScaled
        ? "the estimate entered for this account multiplied by the annuitized share"
        : "the estimate entered for this account, used as is",
      expr: isScaled ? "estimatedMonthlyAnnuity * share" : "estimatedMonthlyAnnuity",
      inputs: {
        estimatedMonthlyAnnuity: input(
          estimatedMonthlyAnnuity,
          refs?.field("annuityParameters.estimatedMonthlyAnnuity") ?? "",
        ),
        ...(isScaled ? { share: input(overrideScale, fromDerived("annuitized share of the account")) } : {}),
      },
      output: scaledMonthly,
      note: annuityNote,
    }));
    return { monthly: scaledMonthly, startAge, origin: "override" };
  }
  const factorApplies = conversionFactorApplies(kind, hasGuaranteedFactor, providentOrGemel);
  if (factorApplies && conversionFactor !== null && conversionFactor > 0) {
    const balanceAtStart = valueAtRetirement * Math.pow(1 + rate, Math.max(startAge - retirementAge, 0));
    const balanceAtStartId = recordStep("annuityBalanceAtStart", () => ({
      title: "Balance when the annuity starts",
      formula: "value at retirement grown at the real rate until the annuity start age",
      expr: "valueAtRetirement * (1 + rate) ^ max(startAge - retirementAge, 0)",
      inputs: {
        valueAtRetirement: input(valueAtRetirement, fromStep(refs?.valueAtRetirement ?? "")),
        rate: input(rate, fromStep(refs?.rate ?? "")),
        startAge: input(startAge, fromStep(startAgeId)),
        retirementAge: input(retirementAge, fromStep(refs?.retirementAge ?? "")),
      },
      output: balanceAtStart,
    }));
    recordStep("annuityMonthly", () => ({
      title: "Monthly annuity from the conversion factor",
      formula: "balance at the start age / conversion factor",
      expr: "balanceAtStart / conversionFactor",
      inputs: {
        balanceAtStart: input(balanceAtStart, fromStep(balanceAtStartId)),
        conversionFactor: input(conversionFactor, refs?.field("annuityParameters.conversionFactor") ?? ""),
      },
      output: balanceAtStart / conversionFactor,
      note: annuityNote,
    }));
    return { monthly: balanceAtStart / conversionFactor, startAge, origin: "factor" };
  }
  recordStep("annuity", () => ({
    title: "Monthly annuity",
    formula: "needs the user's own estimate or a usable conversion factor",
    inputs: {
      estimatedMonthlyAnnuity: input(
        estimatedMonthlyAnnuity,
        refs?.field("annuityParameters.estimatedMonthlyAnnuity") ?? "",
      ),
      conversionFactor: input(conversionFactor, refs?.field("annuityParameters.conversionFactor") ?? ""),
      hasGuaranteedFactor: input(
        hasGuaranteedFactor,
        refs?.field("annuityParameters.hasGuaranteedFactor") ?? "",
      ),
    },
    output: "none",
    note: gemelAnnuity
      ? "No annuity is modelled yet: enter a conversion factor or a monthly annuity estimate. Until then the fund stays available as capital and its real gain is taxed."
      : "No annuity is modelled: the account is drawn down as capital.",
  }));
  return null;
}

interface MemberTraceIds {
  currentAge: string;
  retirementAge: string;
  years: string;
  rate: string;
  monthlyRate: string;
  growth: string;
  salary: string;
}

/** Records the figures every account of one person shares: ages, the real rate, growth and salary. */
function recordMemberBasics(
  profile: ProfileData,
  v: {
    currentAge: number;
    retirementAge: number;
    years: number;
    rate: number;
    growth: number;
    salary: number;
  },
): MemberTraceIds {
  const currentAge = recordStep("currentAge", () => ({
    title: "Current age",
    formula: "the age entered, or DEFAULT_CURRENT_AGE when it is blank",
    inputs: {
      age: input(profile.personal.age, fromProfile("personal.age")),
      defaultAge: input(DEFAULT_CURRENT_AGE, fromConst("DEFAULT_CURRENT_AGE")),
    },
    output: v.currentAge,
  }));
  const retirementAge = recordStep("retirementAge", () => ({
    title: "Retirement age in this scenario",
    formula: "set by the scenario's retirement timing (see scenario.timing in the pack)",
    inputs: { retirementAge: input(v.retirementAge, fromDerived("scenario.timing")) },
    output: v.retirementAge,
  }));
  const years = recordStep("years", () => ({
    title: "Years until retirement",
    formula: "max(retirement age - current age, 0)",
    expr: "max(retirementAge - currentAge, 0)",
    inputs: {
      retirementAge: input(v.retirementAge, fromStep(retirementAge)),
      currentAge: input(v.currentAge, fromStep(currentAge)),
    },
    output: v.years,
  }));
  const rate = recordStep("realRate", () => ({
    title: "Real annual return",
    formula: "(1 + nominal return) / (1 + inflation) - 1",
    expr: "(1 + investmentReturnPct / 100) / (1 + inflationPct / 100) - 1",
    inputs: {
      investmentReturnPct: input(
        profile.assumptions.investmentReturnPct,
        fromProfile("assumptions.investmentReturnPct"),
      ),
      inflationPct: input(profile.assumptions.inflationPct, fromProfile("assumptions.inflationPct")),
    },
    output: v.rate,
  }));
  const monthlyRate = recordStep("monthlyRate", () => ({
    title: "Equivalent monthly real rate",
    formula: "(1 + real rate) ^ (1/12) - 1",
    expr: "(1 + rate) ^ (1 / 12) - 1",
    inputs: { rate: input(v.rate, fromStep(rate)) },
    output: Math.pow(1 + v.rate, 1 / 12) - 1,
  }));
  const growth = recordStep("growth", () => ({
    title: "Growth factor until retirement",
    formula: "(1 + real rate) ^ years",
    expr: "(1 + rate) ^ years",
    inputs: { rate: input(v.rate, fromStep(rate)), years: input(v.years, fromStep(years)) },
    output: v.growth,
  }));
  const salary = recordStep("salary", () => ({
    title: "Monthly gross salary",
    formula: "the salary entered; 0 when blank",
    expr: "monthlyGrossSalary",
    inputs: {
      monthlyGrossSalary: input(
        profile.personal.monthlyGrossSalary,
        fromProfile("personal.monthlyGrossSalary"),
      ),
    },
    output: v.salary,
  }));
  return { currentAge, retirementAge, years, rate, monthlyRate, growth, salary };
}

function unlockAgeStep(
  account: PensionAccount,
  currentAge: number,
  unlockAge: number,
  field: (name: string) => string,
  currentAgeId: string,
): TraceStepBody {
  const productCategory = input(account.productCategory, field("productCategory"));
  switch (account.productCategory) {
    case "comprehensivePension":
    case "generalPension":
    case "managersInsurance":
    case "providentFund":
    case "iraProvidentFund":
      return {
        title: "Earliest age the money can be used",
        formula: "pension-like products: the earliest annuity age",
        expr: "earliestAnnuityAge",
        inputs: {
          productCategory,
          earliestAnnuityAge: input(
            ACCESS_RULES.earliestAnnuityAge,
            fromConst("ACCESS_RULES.earliestAnnuityAge"),
          ),
        },
        output: unlockAge,
      };
    case "studyFund": {
      const yearsToLiquidity = studyFundYearsToLiquidity(account);
      const always = input(
        ACCESS_RULES.alwaysAccessibleAge,
        fromConst("ACCESS_RULES.alwaysAccessibleAge"),
      );
      return yearsToLiquidity === null
        ? {
            title: "Earliest age the money can be used",
            formula: "study fund with no liquidity or join date: always accessible",
            expr: "alwaysAccessibleAge",
            inputs: { productCategory, alwaysAccessibleAge: always },
            output: unlockAge,
          }
        : {
            title: "Earliest age the money can be used",
            formula:
              "study fund: current age + years until the liquidity date (or join date + 6 years), never negative",
            expr: "currentAge + max(yearsToLiquidity, 0)",
            inputs: {
              productCategory,
              liquidityDate: input(account.liquidityDate, field("liquidityDate")),
              joinDate: input(account.joinDate, field("joinDate")),
              currentAge: input(currentAge, fromStep(currentAgeId)),
              yearsToLiquidity: input(
                yearsToLiquidity,
                fromDerived("years from evaluatedAt (meta) to the liquidity date, else to the join date + 6"),
              ),
            },
            output: unlockAge,
          };
    }
    default:
      return {
        title: "Earliest age the money can be used",
        formula: "investment provident funds and uncategorized accounts: always accessible",
        expr: "alwaysAccessibleAge",
        inputs: {
          productCategory,
          alwaysAccessibleAge: input(
            ACCESS_RULES.alwaysAccessibleAge,
            fromConst("ACCESS_RULES.alwaysAccessibleAge"),
          ),
        },
        output: unlockAge,
      };
  }
}

/**
 * Breaks one person's finances into the individual sources retirement income
 * is drawn from: one per pension/savings account they own plus a bucket for
 * non-pension investments. Employer-granted shares taxed as Section 102
 * (capital-gains route) or as ordinary income are separate sources of the
 * same kind, because they are taxed differently from other investments.
 * Values are in today's money (real terms), as everywhere in the engine. The
 * sum of `valueAtRetirement` equals `projectBalanceAtAge`. For a couple this
 * describes the primary user only; `household.ts` builds one set of sources
 * per spouse.
 */
/**
 * Resolves how much of a pension account counts toward the estimated inheritable pension balance:
 * - `none` (or `auto` on an unfunded budgetary pension): excluded (`share = 0`).
 * - `auto` / `full`: 100% of remaining balance (and guaranteed annuity months once annuitised).
 * - `partial`: today's entered inheritable amount as a share of today's balance, capped at 100%.
 */
export function resolveAccountInheritable(account: PensionAccount): SourceInheritable {
  const productCategory = account.productCategory;
  const mode = account.inheritable?.mode ?? "auto";
  if (mode === "none") return { share: 0, guaranteedPaymentMonths: 0, productCategory };
  if (mode === "auto" && account.legacyPolicyModel === "budgetary") {
    return { share: 0, guaranteedPaymentMonths: 0, productCategory };
  }
  const guaranteedPaymentMonths =
    productCategory === "financialSavingsPolicy"
      ? 0
      : Math.max(account.annuityParameters.guaranteedPaymentMonths ?? 0, 0);
  if (mode === "partial") {
    const balance = Math.max(account.totalAccumulatedBalance ?? 0, 0);
    const amount = Math.max(account.inheritable?.amount ?? 0, 0);
    const share = balance > 0 ? Math.min(amount / balance, 1) : 0;
    return { share, guaranteedPaymentMonths, productCategory };
  }
  return { share: 1, guaranteedPaymentMonths, productCategory };
}

interface AccountSliceSpec {
  suffix: string;
  balance: number;
  monthlyContribution: number;
  valueAtRetirement: number;
  unlockAge: number;
  allowAnnuity: boolean;
  drawdownTaxTreatment: TaxTreatment;
  annuityTaxTreatment: TaxTreatment;
  capitalGainsTaxRate: number;
  /** Weight applied when apportioning `estimatedMonthlyAnnuity` across slices. */
  overrideWeight: number;
}

function canBuildSliceAnnuity(account: PensionAccount, kind: SourceKind): boolean {
  const { estimatedMonthlyAnnuity, hasGuaranteedFactor, conversionFactor } = account.annuityParameters;
  if (estimatedMonthlyAnnuity !== null && estimatedMonthlyAnnuity > 0) return true;
  return (
    conversionFactorApplies(kind, hasGuaranteedFactor, kind === "providentFund") &&
    conversionFactor !== null &&
    conversionFactor > 0
  );
}

/**
 * Splits a pension/provident/managers-insurance account into layer and/or partial-payout slices
 * whose `balance`, `monthlyContribution`, and `valueAtRetirement` add up to the account totals.
 * Accounts with no tax-layer breakdown and no partial split yield a single slice (keeping `account.id`).
 */
function resolveAccountSlices(
  account: PensionAccount,
  kind: SourceKind,
  balance: number,
  monthlyContribution: number,
  unlockAge: number,
  growth: number,
  futureValue: number,
  valueAtRetirement: number,
): AccountSliceSpec[] {
  const category = account.productCategory;
  const recognized = account.annuityParameters.annuityTaxType === "recognizedAnnuity";
  const baseTax = taxTreatmentForCategory(category);
  const resolved = resolveAccountPayoutPlan(account);
  const hasAnnuityInputs = canBuildSliceAnnuity(account, kind);

  const singleSlice = (
    allowAnnuity: boolean,
    drawdownTaxTreatment: TaxTreatment,
    annuityTaxTreatment: TaxTreatment,
    capitalGainsTaxRate: number = TAX_RATES.capitalGainsRate,
  ): AccountSliceSpec[] => [
    {
      suffix: "",
      balance,
      monthlyContribution,
      valueAtRetirement,
      unlockAge,
      allowAnnuity,
      drawdownTaxTreatment,
      annuityTaxTreatment,
      capitalGainsTaxRate,
      overrideWeight: 1,
    },
  ];

  if (
    category === null ||
    category === "studyFund" ||
    category === "financialSavingsPolicy" ||
    category === "comprehensivePension" ||
    category === "generalPension"
  ) {
    const allowAnnuity = category === "comprehensivePension" || category === "generalPension";
    return singleSlice(allowAnnuity, baseTax, recognized ? "exempt" : "pension");
  }

  if (category === "investmentProvidentFund") {
    const share = resolved.annuityShare;
    if (share <= 0) return singleSlice(false, "capitalGains", "capitalGains");
    if (share >= 1 || !hasAnnuityInputs) {
      // Keep investment provident fund `taxTreatment: "capitalGains"`: its annuity is tax-free
      // in `memberTax.ts`, and if annuity inputs are missing it falls back to 25% CG drawdown.
      return singleSlice(true, "capitalGains", "capitalGains");
    }
    const drawShare = 1 - share;
    return [
      {
        suffix: "annuity",
        balance: balance * share,
        monthlyContribution: monthlyContribution * share,
        valueAtRetirement: valueAtRetirement * share,
        unlockAge,
        allowAnnuity: true,
        drawdownTaxTreatment: "capitalGains",
        annuityTaxTreatment: "capitalGains",
        capitalGainsTaxRate: TAX_RATES.capitalGainsRate,
        overrideWeight: share,
      },
      {
        suffix: "drawdown",
        balance: balance * drawShare,
        monthlyContribution: monthlyContribution * drawShare,
        valueAtRetirement: valueAtRetirement * drawShare,
        unlockAge,
        allowAnnuity: false,
        drawdownTaxTreatment: "capitalGains",
        annuityTaxTreatment: "capitalGains",
        capitalGainsTaxRate: TAX_RATES.capitalGainsRate,
        overrideWeight: 0,
      },
    ];
  }

  // Provident fund, IRA provident fund, or managers' insurance.
  const pre2008Raw = Math.max(account.balanceBreakdown.pre2008CapitalBalance ?? 0, 0);
  const post2008Raw = Math.max(account.balanceBreakdown.post2008AnnuityBalance ?? 0, 0);
  const tikun190Raw = Math.max(account.balanceBreakdown.tikun190CapitalBalance ?? 0, 0);
  const hasExplicitLayers = pre2008Raw > 0 || post2008Raw > 0 || tikun190Raw > 0;
  const standardAnnuityTax: TaxTreatment = recognized ? "exempt" : "pension";

  if (!hasExplicitLayers) {
    if (category === "managersInsurance" || account.accountStatus === "payingAnnuity") {
      return singleSlice(true, "pension", standardAnnuityTax);
    }
    const share = resolved.annuityShare;
    if (share <= 0) return singleSlice(false, "pension", standardAnnuityTax);
    if (share >= 1 || !hasAnnuityInputs) return singleSlice(true, "pension", standardAnnuityTax);
    const drawShare = 1 - share;
    return [
      {
        suffix: "annuity",
        balance: balance * share,
        monthlyContribution: monthlyContribution * share,
        valueAtRetirement: valueAtRetirement * share,
        unlockAge,
        allowAnnuity: true,
        drawdownTaxTreatment: "pension",
        annuityTaxTreatment: standardAnnuityTax,
        capitalGainsTaxRate: TAX_RATES.capitalGainsRate,
        overrideWeight: share,
      },
      {
        suffix: "drawdown",
        balance: balance * drawShare,
        monthlyContribution: monthlyContribution * drawShare,
        valueAtRetirement: valueAtRetirement * drawShare,
        unlockAge,
        allowAnnuity: false,
        drawdownTaxTreatment: "pension",
        annuityTaxTreatment: standardAnnuityTax,
        capitalGainsTaxRate: TAX_RATES.capitalGainsRate,
        overrideWeight: 0,
      },
    ];
  }

  // Normalize entered layer balances so they never exceed today's balance.
  const layerSum = pre2008Raw + post2008Raw + tikun190Raw;
  const scale = balance > 0 && layerSum > balance ? balance / layerSum : balance > 0 ? 1 : 0;
  let pre2008Bal = pre2008Raw * scale;
  let post2008Bal = post2008Raw * scale;
  let tikun190Bal = tikun190Raw * scale;
  let defaultBal = 0;

  const remainder = Math.max(balance - (pre2008Bal + post2008Bal + tikun190Bal), 0);
  if (remainder > 0) {
    if (category === "managersInsurance" || post2008Raw > 0) post2008Bal += remainder;
    else defaultBal += remainder;
  }

  // Ongoing deposits made today are post-2008, except on a pure Tikun 190 deposit account.
  let post2008Contrib = 0;
  let post2008Fv = 0;
  let tikun190Contrib = 0;
  let tikun190Fv = 0;
  if (futureValue > 0 || monthlyContribution > 0) {
    const pureTikun190 =
      category !== "managersInsurance" && tikun190Raw > 0 && pre2008Raw === 0 && post2008Raw === 0 && defaultBal === 0;
    if (pureTikun190) {
      tikun190Contrib = monthlyContribution;
      tikun190Fv = futureValue;
    } else {
      post2008Contrib = monthlyContribution;
      post2008Fv = futureValue;
    }
  }

  const slices: AccountSliceSpec[] = [];
  const flexShare = account.accountStatus === "payingAnnuity" ? 1 : resolved.annuityShare;

  const pushFlexibleLayer = (
    baseSuffix: string,
    layerBal: number,
    layerContrib: number,
    layerFv: number,
    drawdownTax: TaxTreatment,
    annuityTax: TaxTreatment,
    cgRate: number,
  ) => {
    const layerValue = layerBal * growth + layerFv;
    if (layerBal <= 0 && layerValue <= 0 && layerContrib <= 0) return;
    if (flexShare <= 0) {
      slices.push({
        suffix: baseSuffix,
        balance: layerBal,
        monthlyContribution: layerContrib,
        valueAtRetirement: layerValue,
        unlockAge,
        allowAnnuity: false,
        drawdownTaxTreatment: drawdownTax,
        annuityTaxTreatment: annuityTax,
        capitalGainsTaxRate: cgRate,
        overrideWeight: 0,
      });
    } else if (flexShare >= 1 || !hasAnnuityInputs) {
      slices.push({
        suffix: baseSuffix,
        balance: layerBal,
        monthlyContribution: layerContrib,
        valueAtRetirement: layerValue,
        unlockAge,
        allowAnnuity: true,
        drawdownTaxTreatment: drawdownTax,
        annuityTaxTreatment: annuityTax,
        capitalGainsTaxRate: cgRate,
        overrideWeight: flexShare,
      });
    } else {
      const drawShare = 1 - flexShare;
      slices.push({
        suffix: `${baseSuffix}-annuity`,
        balance: layerBal * flexShare,
        monthlyContribution: layerContrib * flexShare,
        valueAtRetirement: layerValue * flexShare,
        unlockAge,
        allowAnnuity: true,
        drawdownTaxTreatment: drawdownTax,
        annuityTaxTreatment: annuityTax,
        capitalGainsTaxRate: cgRate,
        overrideWeight: flexShare,
      });
      slices.push({
        suffix: `${baseSuffix}-drawdown`,
        balance: layerBal * drawShare,
        monthlyContribution: layerContrib * drawShare,
        valueAtRetirement: layerValue * drawShare,
        unlockAge,
        allowAnnuity: false,
        drawdownTaxTreatment: drawdownTax,
        annuityTaxTreatment: annuityTax,
        capitalGainsTaxRate: cgRate,
        overrideWeight: 0,
      });
    }
  };

  const post2008Value = post2008Bal * growth + post2008Fv;
  if (post2008Bal > 0 || post2008Value > 0 || post2008Contrib > 0) {
    slices.push({
      suffix: "post2008",
      balance: post2008Bal,
      monthlyContribution: post2008Contrib,
      valueAtRetirement: post2008Value,
      unlockAge,
      allowAnnuity: true,
      drawdownTaxTreatment: "pension",
      annuityTaxTreatment: standardAnnuityTax,
      capitalGainsTaxRate: TAX_RATES.capitalGainsRate,
      overrideWeight: 1,
    });
  }
  pushFlexibleLayer("pre2008", pre2008Bal, 0, 0, "exempt", standardAnnuityTax, TAX_RATES.capitalGainsRate);
  pushFlexibleLayer(
    "tikun190",
    tikun190Bal,
    tikun190Contrib,
    tikun190Fv,
    "capitalGains",
    "exempt",
    TAX_RATES.amendment190GainRate,
  );
  pushFlexibleLayer("default", defaultBal, 0, 0, "pension", standardAnnuityTax, TAX_RATES.capitalGainsRate);

  if (slices.length === 0) {
    return singleSlice(category === "managersInsurance", "pension", standardAnnuityTax);
  }
  return slices;
}

export function buildSources(profile: ProfileData, retirementAge: number): RetirementSource[] {
  const currentAge = resolveCurrentAge(profile);
  const rate = realAnnualReturnRate(profile.assumptions);
  const years = Math.max(retirementAge - currentAge, 0);
  const growth = Math.pow(1 + rate, years);
  const salary = profile.personal.monthlyGrossSalary ?? 0;

  const ids = isTracing()
    ? recordMemberBasics(profile, { currentAge, retirementAge, years, rate, growth, salary })
    : null;

  const sources: RetirementSource[] = ownAccounts(profile).flatMap((account) =>
    withScope(`account[${account.id}]`, () => {
      const kind = sourceKindForCategory(account.productCategory);
      const balance = account.totalAccumulatedBalance ?? 0;
      const monthlyContribution = monthlyContributionForAccount(account, salary);
      const unlockAge = accountUnlockAge(account, currentAge);
      const futureValue = futureValueOfMonthlyContributions(monthlyContribution, rate, years);
      const valueAtRetirement = balance * growth + futureValue;
      const inheritable = resolveAccountInheritable(account);

      let refs: AccountTraceRefs | null = null;
      if (ids) {
        const field = (name: string) => fromProfile(`pensionSavings.accounts[id=${account.id}].${name}`);
        const { contributions } = account;
        const base = contributionSalaryBase(account, salary);
        const depositing = account.accountStatus === "activeContributing" && base > 0;
        const contributionId = recordStep("monthlyDeposit", () => ({
          title: "Monthly deposit into the account",
          formula:
            "salary base × (employee + employer + severance rate) / 100, less the monthly risk premium deducted for the insurance cover (not below 0), only while the account is activeContributing",
          expr: depositing
            ? "max(salaryBase * (max(employeeRatePercent, 0) + max(employerRatePercent, 0) + max(severanceRatePercent, 0)) / 100 - max(monthlyRiskDeduction, 0), 0)"
            : undefined,
          inputs: {
            salaryBase: input(
              base,
              (contributions.monthlySalaryBase ?? 0) > 0
                ? field("contributions.monthlySalaryBase")
                : fromStep(ids.salary),
            ),
            employeeRatePercent: input(contributions.employeeRatePercent, field("contributions.employeeRatePercent")),
            employerRatePercent: input(contributions.employerRatePercent, field("contributions.employerRatePercent")),
            severanceRatePercent: input(contributions.severanceRatePercent, field("contributions.severanceRatePercent")),
            monthlyRiskDeduction: input(
              account.insuranceCoverages.monthlyRiskDeduction,
              field("insuranceCoverages.monthlyRiskDeduction"),
            ),
            accountStatus: input(account.accountStatus, field("accountStatus")),
          },
          output: monthlyContribution,
          note: depositing
            ? undefined
            : "No deposits: the account is not activeContributing, or it has no salary base.",
        }));
        const futureValueId = recordStep("futureValueOfDeposits", () => {
          const common = {
            title: "Deposits grown until retirement",
            inputs: {
              monthlyContribution: input(monthlyContribution, fromStep(contributionId)),
              rate: input(rate, fromStep(ids.rate)),
              years: input(years, fromStep(ids.years)),
              monthlyRate: input(Math.pow(1 + rate, 1 / 12) - 1, fromStep(ids.monthlyRate)),
            },
            output: futureValue,
          };
          if (monthlyContribution <= 0 || years <= 0) {
            return { ...common, formula: "0 when there are no deposits or no time left" };
          }
          if (Math.abs(Math.pow(1 + rate, 1 / 12) - 1) < 1e-9) {
            return {
              ...common,
              formula: "zero real rate: monthly deposit × 12 × years",
              expr: "monthlyContribution * 12 * years",
            };
          }
          return {
            ...common,
            formula: "monthly deposit × ((1 + rate)^years - 1) / monthly rate (end-of-month deposits)",
            expr: "monthlyContribution * ((1 + rate) ^ years - 1) / monthlyRate",
          };
        });
        const valueId = recordStep("valueAtRetirement", () => ({
          title: "Value at retirement (today's money)",
          formula: "balance × growth + deposits grown until retirement",
          expr: "balance * growth + futureValueOfDeposits",
          inputs: {
            balance: input(account.totalAccumulatedBalance, field("totalAccumulatedBalance")),
            growth: input(growth, fromStep(ids.growth)),
            futureValueOfDeposits: input(futureValue, fromStep(futureValueId)),
          },
          output: valueAtRetirement,
        }));
        const unlockId = recordStep("unlockAge", () =>
          unlockAgeStep(account, currentAge, unlockAge, field, ids.currentAge),
        );
        refs = {
          retirementAge: ids.retirementAge,
          rate: ids.rate,
          unlockAge: unlockId,
          valueAtRetirement: valueId,
          field,
        };
      }

      const slices = resolveAccountSlices(
        account,
        kind,
        balance,
        monthlyContribution,
        unlockAge,
        growth,
        futureValue,
        valueAtRetirement,
      );

      if (slices.length === 1) {
        const slice = slices[0];
        const annuity = buildAnnuity(
          account,
          kind,
          slice.allowAnnuity,
          slice.unlockAge,
          retirementAge,
          slice.valueAtRetirement,
          rate,
          profile.personal.pensionStartAge,
          refs,
        );
        return [
          {
            id: account.id,
            kind,
            balance: slice.balance,
            monthlyContribution: slice.monthlyContribution,
            unlockAge: slice.unlockAge,
            valueAtRetirement: slice.valueAtRetirement,
            annuity,
            taxTreatment: annuity ? slice.annuityTaxTreatment : slice.drawdownTaxTreatment,
            costBasis: slice.balance,
            ordinaryLayer: 0,
            capitalGainsTaxRate: slice.capitalGainsTaxRate,
            realReturn: rate,
            inheritable,
          },
        ];
      }

      const annuitizingSlices = slices.filter((slice) => slice.allowAnnuity);
      const totalAnnuityValue = annuitizingSlices.reduce((sum, slice) => sum + slice.valueAtRetirement, 0);

      return slices.map((slice): RetirementSource => {
        const subId = `${account.id}:${slice.suffix}`;
        const overrideScale =
          !slice.allowAnnuity
            ? 0
            : annuitizingSlices.length === 1
              ? slice.overrideWeight
              : totalAnnuityValue > 0
                ? slice.valueAtRetirement / totalAnnuityValue
                : 0;
        return withScope(`account[${subId}]`, () => {
          const sliceShare = valueAtRetirement > 0 ? slice.valueAtRetirement / valueAtRetirement : 0;
          const sliceValueId = refs
            ? recordStep("valueAtRetirement", () => ({
                title: "Sub-source value at retirement (today's money)",
                formula: "account value at retirement × slice share",
                expr: "accountValue * share",
                inputs: {
                  accountValue: input(valueAtRetirement, fromStep(refs.valueAtRetirement)),
                  share: input(sliceShare, fromDerived(`tax-layer / payout split (${slice.suffix})`)),
                },
                output: slice.valueAtRetirement,
              }))
            : "";
          const sliceRefs: AccountTraceRefs | null = refs
            ? { ...refs, valueAtRetirement: sliceValueId }
            : null;
          const annuity = buildAnnuity(
            account,
            kind,
            slice.allowAnnuity,
            slice.unlockAge,
            retirementAge,
            slice.valueAtRetirement,
            rate,
            profile.personal.pensionStartAge,
            sliceRefs,
            overrideScale,
          );
          return {
            id: subId,
            kind,
            balance: slice.balance,
            monthlyContribution: slice.monthlyContribution,
            unlockAge: slice.unlockAge,
            valueAtRetirement: slice.valueAtRetirement,
            annuity,
            taxTreatment: annuity ? slice.annuityTaxTreatment : slice.drawdownTaxTreatment,
            costBasis: slice.balance,
            ordinaryLayer: 0,
            capitalGainsTaxRate: slice.capitalGainsTaxRate,
            realReturn: rate,
            inheritable,
          };
        });
      });
    }),
  );

  const equity = splitEquityByTaxRoute(profile, years);
  const fxRate = usdToIlsRate(profile);
  const otherBalance =
    (profile.pensionSavings.otherAssets ?? 0) +
    equity.nonTrustee.value +
    equity.rest.reduce((sum, holding) => sum + holdingValueIls(holding, fxRate), 0);
  const otherTax = otherInvestmentsTaxProfile(profile, equity.rest, equity.nonTrustee);
  const otherBalanceId = withScope("other-investments", () =>
    ids ? recordOtherInvestmentsSteps(profile, equity, otherBalance, otherTax) : "",
  );
  const investment = (
    id: string,
    balance: number,
    tax: Pick<RetirementSource, "taxTreatment" | "costBasis" | "ordinaryLayer" | "capitalGainsTaxRate" | "lots">,
    balanceFrom: string,
    own?: { realReturn: number; growth: number; growthFrom: string },
  ): RetirementSource =>
    withScope(id, () => {
      const realReturn = own?.realReturn ?? rate;
      const growthOfSource = own?.growth ?? growth;
      const valueAtRetirement = balance * growthOfSource;
      recordStep("valueAtRetirement", () => ({
        title: "Value at retirement (today's money)",
        formula: "balance × growth (no deposits are made into these)",
        expr: "balance * growth",
        inputs: {
          balance: input(balance, balanceFrom),
          growth: input(growthOfSource, own?.growthFrom ?? fromStep(ids?.growth ?? "")),
        },
        output: valueAtRetirement,
      }));
      return {
        id,
        kind: "otherInvestments",
        balance,
        monthlyContribution: 0,
        unlockAge: ACCESS_RULES.alwaysAccessibleAge,
        valueAtRetirement,
        annuity: null,
        ...tax,
        realReturn,
      };
    });
  sources.push(
    investment(
      OTHER_INVESTMENTS_SOURCE_ID,
      otherBalance,
      {
        taxTreatment: "capitalGains",
        costBasis: otherTax.costBasis,
        ordinaryLayer: 0,
        capitalGainsTaxRate: otherTax.rate,
      },
      fromStep(otherBalanceId),
    ),
  );
  const depositsBalance = bankDepositsValue(profile);
  if (depositsBalance > 0) {
    const depositsRealReturn = aggregateBankDepositsRealReturn(
      profile.bankDeposits,
      profile.assumptions.inflationPct,
      rate,
      engineNowMs(),
    );
    const depositsGrowth = Math.pow(1 + depositsRealReturn, years);
    const depositsGrowthId = withScope(BANK_DEPOSITS_SOURCE_ID, () => {
      if (!ids) return "";
      const returnId = recordStep("realReturn", () => ({
        title: "Real return the bank deposits grow at",
        formula:
          "each deposit's rate above inflation, weighted by its current value: a CPI-linked deposit earns its quoted rate; any other earns (1 + quoted rate) / (1 + inflation) - 1; a deposit with no rate earns the plan's real return",
        inputs: {
          planRate: input(rate, fromStep(ids.rate)),
          inflationPct: input(profile.assumptions.inflationPct, fromProfile("assumptions.inflationPct")),
        },
        output: depositsRealReturn,
        note: "A deposit is assumed to roll over at its rate when it matures. Each deposit's own rate, CPI link and value are in profile.bankDeposits.",
      }));
      return recordStep("growth", () => ({
        title: "Growth of the bank deposits until retirement",
        formula: "(1 + real return) ^ years until retirement",
        expr: "(1 + realReturn) ^ years",
        inputs: {
          realReturn: input(depositsRealReturn, fromStep(returnId)),
          years: input(years, fromStep(ids.years)),
        },
        output: depositsGrowth,
      }));
    });
    const depositsBalanceId = withScope(BANK_DEPOSITS_SOURCE_ID, () =>
      ids
        ? recordStep("balance", () => ({
            title: "Balance of the bank deposits",
            formula: "sum of each deposit's amount compounded since its start date",
            expr: "bankDepositsValue",
            inputs: {
              bankDepositsValue: input(
                depositsBalance,
                fromDerived("profile.bankDeposits: amount compounded since the start date (see bankDepositValueIls)"),
              ),
            },
            output: depositsBalance,
          }))
        : "",
    );
    sources.push(
      investment(
        BANK_DEPOSITS_SOURCE_ID,
        depositsBalance,
        {
          taxTreatment: "capitalGains",
          costBasis: depositsBalance,
          ordinaryLayer: 0,
          capitalGainsTaxRate: TAX_RATES.capitalGainsRate,
        },
        fromStep(depositsBalanceId),
        {
          realReturn: depositsRealReturn,
          growth: depositsGrowth,
          growthFrom: fromStep(depositsGrowthId),
        },
      ),
    );
  }
  if (equity.capitalRoute.value > 0) {
    sources.push(
      investment(
        SECTION_102_SOURCE_ID,
        equity.capitalRoute.value,
        {
          taxTreatment: "capitalGains",
          costBasis: equity.capitalRoute.exempt,
          ordinaryLayer: equity.capitalRoute.ordinaryLayer,
          capitalGainsTaxRate: TAX_RATES.capitalGainsRate,
          lots: equity.capitalRoute.lots,
        },
        fromDerived("employerLots table: lots on the section102Capital route"),
      ),
    );
  }
  if (equity.ordinaryValue > 0) {
    sources.push(
      investment(
        ORDINARY_STOCK_SOURCE_ID,
        equity.ordinaryValue,
        {
          taxTreatment: "ordinaryIncome",
          costBasis: 0,
          ordinaryLayer: 0,
          capitalGainsTaxRate: TAX_RATES.capitalGainsRate,
          lots: equity.ordinaryLots,
        },
        fromDerived("employerLots table: lots on the ordinaryIncome route"),
      ),
    );
  }

  recordTable("sources", () => ({
    title: "Retirement sources of this person",
    columns: [
      "id",
      "kind",
      "balance",
      "monthlyContribution",
      "unlockAge",
      "valueAtRetirement",
      "annuityMonthly",
      "annuityStartAge",
      "annuityOrigin",
      "taxTreatment",
      "costBasis",
      "ordinaryLayer",
      "capitalGainsTaxRate",
      "realReturn",
    ],
    rows: sources.map((source) => [
      source.id,
      source.kind,
      source.balance,
      source.monthlyContribution,
      source.unlockAge,
      source.valueAtRetirement,
      source.annuity?.monthly ?? null,
      source.annuity?.startAge ?? null,
      source.annuity?.origin ?? null,
      source.taxTreatment,
      source.costBasis,
      source.ordinaryLayer,
      source.capitalGainsTaxRate,
      source.realReturn,
    ]),
    note: "All money amounts are in today's money (real terms). realReturn is the yearly return above inflation the source grows at: the plan's for every source but the bank deposits. These are the inputs of the retirement-income solver, the drawdown simulation and the tax step.",
  }));

  return sources;
}

/** What a bank deposit pays and how long, as the profile records it. */
export interface DepositTerms {
  rateType: BankDepositRateType | null;
  annualInterestPct: number | null;
  cpiLinked: boolean;
  maturityDate: string | null;
  autoRenew: boolean;
  /** The yearly return above inflation this deposit earns in the plan; null when no rate is recorded, so the plan's return applies. */
  realReturn: number | null;
}

/** One piece of the non-pension investments source, as the profile lists it. */
export type InvestmentPart =
  | { type: "otherAssets"; value: number }
  | { type: "bankDeposit"; bankName: string; value: number; terms: DepositTerms }
  | { type: "holding"; company: string; ticker: string; value: number }
  | { type: "employerShares"; value: number };

/**
 * What the non-pension investments source (`OTHER_INVESTMENTS_SOURCE_ID`) and the bank deposits
 * source (`BANK_DEPOSITS_SOURCE_ID`) are made of for a person retiring at `retirementAge`: the
 * pieces `buildSources` adds up, so the bank deposits sum to the second source's balance and the
 * rest to the first's. Employer shares taxed another way have their own sources and are not
 * listed here; Section 3(i) shares are one piece.
 */
export function investmentParts(profile: ProfileData, retirementAge: number): InvestmentPart[] {
  const years = Math.max(retirementAge - resolveCurrentAge(profile), 0);
  const fxRate = usdToIlsRate(profile);
  const nowMs = engineNowMs();
  const equity = splitEquityByTaxRoute(profile, years);

  const parts: InvestmentPart[] = [
    { type: "otherAssets", value: profile.pensionSavings.otherAssets ?? 0 },
    ...profile.bankDeposits.map((deposit) => ({
      type: "bankDeposit" as const,
      bankName: deposit.bankName,
      value: bankDepositValueIls(deposit, profile.assumptions.inflationPct, nowMs),
      terms: {
        rateType: deposit.rateType,
        annualInterestPct: deposit.annualInterestRatePercent,
        cpiLinked: deposit.cpiLinked,
        maturityDate: deposit.maturityDate,
        autoRenew: deposit.autoRenew,
        realReturn: bankDepositRealReturn(deposit, profile.assumptions.inflationPct),
      },
    })),
    { type: "employerShares", value: equity.nonTrustee.value },
    ...equity.rest.map((holding) => ({
      type: "holding" as const,
      company: holding.companyName,
      ticker: holding.tickerSymbol,
      value: holdingValueIls(holding, fxRate),
    })),
  ];
  return parts.filter((part) => part.value > 0);
}

/** Records how the non-pension investments bucket's balance, cost basis and tax rate are made up. Returns the balance step's id. */
function recordOtherInvestmentsSteps(
  profile: ProfileData,
  equity: EquitySplit,
  balance: number,
  tax: ReturnType<typeof otherInvestmentsTaxProfile>,
): string {
  const holdings = profile.equity.holdings;
  const fxRate = usdToIlsRate(profile);
  if (holdings.length > 0) {
    recordTable("holdings", () => ({
      title: "Equity holdings",
      columns: [
        "id",
        "investmentCategory",
        "quantity",
        "currentMarketPriceUSD",
        "valueIls",
        "unrealizedCapitalGainUSD",
        "capitalGainsTaxRatePercent",
      ],
      rows: holdings.map((holding) => [
        holding.id,
        holding.investmentCategory,
        holding.quantity,
        holding.currentMarketPriceUSD,
        holdingValueIls(holding, fxRate),
        holding.personalPurchaseDetails.unrealizedCapitalGainUSD,
        holding.personalPurchaseDetails.capitalGainsTaxRatePercent,
      ]),
      note: `valueIls = quantity × currentMarketPriceUSD × ${fxRate} (${fxRateOrigin(profile)}). It counts the whole quantity of an employer grant, including shares that have not vested; the employerVesting and employerLots tables show what is kept at retirement.`,
    }));
  }
  const lotRows = holdings.flatMap((holding) =>
    (holdingLots(holding, fxRate)?.lots ?? []).map((lot) => [
      holding.id,
      lot.purchaseDate,
      lot.quantity,
      lot.priceUSD,
      lot.purchaseRate,
      lot.valueIls,
      lot.nominalGainIls,
      lot.adjustedGainIls,
      lot.recognisedGainIls,
    ]),
  );
  if (lotRows.length > 0) {
    recordTable("purchaseLots", () => ({
      title: "Purchase lots of ESPP and private holdings and their taxable gain",
      columns: [
        "holdingId",
        "purchaseDate",
        "quantity",
        "priceUSD",
        "purchaseRate",
        "valueIls",
        "nominalGainIls",
        "adjustedGainIls",
        "recognisedGainIls",
      ],
      rows: lotRows,
      note: `Rule R, lot by lot. quantity is the lot's shares, scaled down when the lots of a holding exceed its quantity. purchaseRate is the lot's own dollar rate, or ${fxRate} (${fxRateOrigin(profile)}) when it has none. valueIls = quantity × currentMarketPriceUSD × ${fxRate}. nominalGainIls = valueIls - quantity × priceUSD × purchaseRate; adjustedGainIls = valueIls - quantity × priceUSD × ${fxRate}. recognisedGainIls is the lower of the two when both are gains, 0 when one is a gain and the other a loss, and the smaller loss when both are losses. A holding's taxable gain is the sum of its lots' recognisedGainIls, never below 0; the shares in no lot have no gain. An ESPP or private holding with no lot entered has its own purchase date, price and dollar rate as a single lot of all its shares, unless a private holding declares its unrealizedCapitalGainUSD. For these holdings it replaces the unrealizedCapitalGainUSD column of the holdings table.`,
    }));
  }
  const balanceId = recordStep("balance", () => ({
    title: "Balance of the non-pension investments bucket",
    formula:
      "other assets + Section 3(i) employer shares + every holding that is not employer-granted",
    expr: "otherAssets + nonTrusteeValue + otherHoldingsValue",
    inputs: {
      otherAssets: input(profile.pensionSavings.otherAssets, fromProfile("pensionSavings.otherAssets")),
      nonTrusteeValue: input(
        equity.nonTrustee.value,
        fromDerived("employerLots table: lots on the nonTrustee route"),
      ),
      otherHoldingsValue: input(
        equity.rest.reduce((sum, holding) => sum + holdingValueIls(holding, fxRate), 0),
        fromDerived("holdings table: valueIls of holdings that are not employerGrantedStock"),
      ),
    },
    output: balance,
  }));
  recordStep("costBasis", () => ({
    title: "Cost basis of the bucket (the part that is not taxable gain)",
    formula:
      "balance - gains, where gains are the Section 3(i) growth above the grant value plus each holding's declared unrealized gain (capped at its value)",
    expr: "max(balance - gains, 0)",
    inputs: {
      balance: input(tax.value, fromStep(balanceId)),
      gains: input(
        tax.gains,
        fromDerived(
          lotRows.length > 0
            ? "Section 3(i) growth + holdings table: min(unrealizedCapitalGainUSD × FX, valueIls), or for holdings in the purchaseLots table the sum of recognisedGainIls, not below 0"
            : "Section 3(i) growth + holdings table: min(unrealizedCapitalGainUSD × FX, valueIls)",
        ),
      ),
    },
    output: tax.costBasis,
  }));
  recordStep("capitalGainsTaxRate", () => ({
    title: "Capital-gains tax rate of the bucket",
    formula: "value-weighted average of each part's rate; the statutory rate when the bucket is empty",
    expr: tax.value > 0 ? "weightedRate / balance" : "defaultRate",
    inputs: {
      weightedRate: input(
        tax.weightedRate,
        fromDerived("sum of value × rate: other assets and 3(i) shares at the statutory rate, holdings at their own rate when set"),
      ),
      balance: input(tax.value, fromStep(balanceId)),
      defaultRate: input(TAX_RATES.capitalGainsRate, fromConst("TAX_RATES.capitalGainsRate")),
    },
    output: tax.rate,
  }));
  return balanceId;
}

/** Counted accounts that hold money but have no product type, so their access rules are unknown. */
export function countUncategorizedAccounts(profile: ProfileData): number {
  return accountsInPlan(profile).filter(
    (account) => account.productCategory === null && (account.totalAccumulatedBalance ?? 0) > 0,
  ).length;
}
