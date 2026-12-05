import type { TFunction } from "i18next";

import type { AccountFieldKey, PersonalFieldKey } from "../../domain/clearingHouseImport";
import { formatDate, formatNumber } from "../../i18n/formatters";
import { resolveTrackByRef, type PensionProductsFile } from "../../pensionProducts";
import type { PensionProductRef } from "../../types";

const MONEY_KEYS: ReadonlySet<AccountFieldKey> = new Set([
  "totalAccumulatedBalance",
  "monthlySalaryBase",
  "pre2008CapitalBalance",
  "post2008AnnuityBalance",
  "tikun190CapitalBalance",
  "severanceBalance",
  "deathCoverageAmount",
  "monthlyDisabilityAmount",
  "monthlyRiskDeduction",
  "monthlySurvivorsSpousePension",
  "estimatedMonthlyAnnuity",
]);

const PERCENT_KEYS: ReadonlySet<AccountFieldKey> = new Set([
  "employeeRatePercent",
  "employerRatePercent",
  "severanceRatePercent",
  "survivorSpousePercent",
  "feeFromAccumulationPercent",
  "feeFromDepositPercent",
  "expectedAllInFeePercent",
  "reportedYtdReturnPercent",
]);

const DATE_KEYS: ReadonlySet<AccountFieldKey> = new Set([
  "joinDate",
  "liquidityDate",
  "feeDiscountEndDate",
]);

const OPTION_KEYS: ReadonlySet<AccountFieldKey> = new Set([
  "productCategory",
  "accountStatus",
  "legacyPolicyModel",
  "annuityTaxType",
]);

const EMPTY = "\u2014";

export function formatMoney(value: number, currency: string): string {
  return `${currency}${formatNumber(value, { maximumFractionDigits: 2 })}`;
}

export function formatAccountValue(
  key: AccountFieldKey,
  value: string | number | boolean | PensionProductRef | null | undefined,
  t: TFunction,
  currency: string,
  pensionProducts?: PensionProductsFile | null,
): string {
  if (value === null || value === undefined || value === "") return EMPTY;
  if (typeof value === "object") {
    const resolved = pensionProducts ? resolveTrackByRef(pensionProducts, value) : null;
    if (resolved) return `${resolved.track.name} (#${value.trackId})`;
    return `#${value.trackId}`;
  }
  if (typeof value === "boolean") return t(value ? "clearingHouse.review.yes" : "clearingHouse.review.no");
  if (OPTION_KEYS.has(key)) return t(`myData.steps.pensionSavings.options.${key}.${value}`);
  if (typeof value === "number") {
    if (MONEY_KEYS.has(key)) return formatMoney(value, currency);
    const formatted = formatNumber(value, { maximumFractionDigits: 2 });
    return PERCENT_KEYS.has(key) ? `${formatted}%` : formatted;
  }
  if (DATE_KEYS.has(key)) return formatDate(value);
  return value;
}

/** `SUG-MUTZAR` 1–10; any other code reads as an unknown product. */
export function productKindLabel(code: number | null, t: TFunction): string {
  const known = code !== null && Number.isInteger(code) && code >= 1 && code <= 10;
  return t(`clearingHouse.review.productKind.${known ? code : "unknown"}`);
}

function capitalise(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function formatPersonalValue(
  key: PersonalFieldKey,
  value: string | number | null | undefined,
  t: TFunction,
  currency: string,
): string {
  if (value === null || value === undefined || value === "") return EMPTY;
  if (key === "gender" || key === "maritalStatus") {
    return t(`myData.steps.personal.${key}${capitalise(String(value))}`);
  }
  if (typeof value === "number" && key === "monthlyGrossSalary") return formatMoney(value, currency);
  return String(value);
}
