import type { PensionAccount } from "../types";
import type { BaseTrack, DatasetKey, GemelNetTrack, PensionProductsFile } from "./format";
import { resolveTrackByRef } from "./matching";

/**
 * Converts a cumulative n-year return percentage (as published in `yield3Years` / `yield5Years`)
 * into its annualized equivalent: `((1 + cumulative/100)^(1/n) - 1) * 100`.
 */
export function annualizedReturn(cumulativePercent: number | null, years: number): number | null {
  if (cumulativePercent === null || !Number.isFinite(cumulativePercent) || years <= 0) return null;
  const growthFactor = 1 + cumulativePercent / 100;
  if (growthFactor <= 0) return null;
  return (Math.pow(growthFactor, 1 / years) - 1) * 100;
}

/**
 * Compounds all 12 entries of `monthlyYield` into a trailing 12-month return, returning null
 * whenever any of the 12 monthly figures is missing (per spec: do not rank incomplete histories).
 */
export function rolling12MonthReturn(monthlyYield: readonly (number | null)[]): number | null {
  if (monthlyYield.length !== 12) return null;
  let product = 1;
  for (const month of monthlyYield) {
    if (month === null || !Number.isFinite(month)) return null;
    product *= 1 + month / 100;
  }
  return (product - 1) * 100;
}

export interface DateAlignedYtdResult {
  grossYtdPercent: number;
  monthCount: number;
  year: number;
  throughMonth: number;
}

/**
 * Compounds `monthlyYield` from January of `targetMonthYyyymm`'s year through `targetMonthYyyymm`.
 * Used for date-aligned YTD sanity checks when a Mislaka XML valuation date precedes `newestMonth`.
 */
export function ytdReturnThroughMonth(
  months: readonly number[],
  monthlyYield: readonly (number | null)[],
  targetMonthYyyymm: number,
): DateAlignedYtdResult | null {
  if (months.length !== monthlyYield.length || !Number.isInteger(targetMonthYyyymm)) return null;
  const year = Math.floor(targetMonthYyyymm / 100);
  const targetMonth = targetMonthYyyymm % 100;
  if (targetMonth < 1 || targetMonth > 12) return null;

  const jan = year * 100 + 1;
  let product = 1;
  let count = 0;

  for (let i = 0; i < months.length; i++) {
    const m = months[i];
    if (m >= jan && m <= targetMonthYyyymm) {
      const value = monthlyYield[i];
      if (value === null || !Number.isFinite(value)) return null;
      product *= 1 + value / 100;
      count += 1;
    }
  }

  // Only valid when every calendar month from January through `targetMonth` was present.
  if (count !== targetMonth) return null;
  return {
    grossYtdPercent: (product - 1) * 100,
    monthCount: count,
    year,
    throughMonth: targetMonthYyyymm,
  };
}

/** Computes exposure share (`exposure / totalAssets * 100`). Foreign exposure may exceed 100%. */
export function exposurePercent(
  exposureMillions: number | null,
  totalAssetsMillions: number | null,
): number | null {
  if (
    exposureMillions === null ||
    totalAssetsMillions === null ||
    !Number.isFinite(exposureMillions) ||
    !Number.isFinite(totalAssetsMillions) ||
    totalAssetsMillions <= 0
  ) {
    return null;
  }
  return (exposureMillions / totalAssetsMillions) * 100;
}

/** Formats a `YYYYMM` integer (e.g. `202610`) as `YYYY-MM` (`"2026-10"`). */
export function formatYearMonth(yyyymm: number): string {
  const year = Math.floor(yyyymm / 100);
  const month = String(yyyymm % 100).padStart(2, "0");
  return `${year}-${month}`;
}

/** Converts an ISO date (`yyyy-mm-dd`) to a `YYYYMM` integer, or null if unparseable. */
export function dateToYearMonth(isoDate: string | null | undefined): number | null {
  if (!isoDate) return null;
  const match = /^(\d{4})-(\d{2})/.exec(isoDate.trim());
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  if (month < 1 || month > 12) return null;
  return year * 100 + month;
}

export type TrackRiskFamily =
  | "ageUnder50"
  | "age50To60"
  | "age60Plus"
  | "sp500"
  | "equities"
  | "bonds"
  | "moneyMarket"
  | "halacha"
  | "general"
  | "lowEquity"
  | "mediumEquity"
  | "highEquity";

/**
 * Infers a comparable risk / investment track family for Pensia-Net and Bituach-Net tracks
 * (which lack `specialization`/`subSpecialization` fields), falling back to equity-exposure bands.
 */
export function inferredRiskFamily(dataset: DatasetKey, track: BaseTrack): TrackRiskFamily {
  const text = `${track.name} ${dataset === "gemelNet" ? (track as GemelNetTrack).subSpecialization ?? "" : ""}`;

  if (/s&p\s*500|S&P/i.test(text)) return "sp500";
  if (/הלכה|הלכתי|שריעה|איסלאמית/.test(text)) return "halacha";
  if (/50\s*ומטה|עד\s*50|לבני\s*50\s*ומטה/.test(text)) return "ageUnder50";
  if (/50\s*[-–עד]+\s*60/.test(text)) return "age50To60";
  if (/60\s*ומעלה|מגיל\s*60|בני\s*60/.test(text)) return "age60Plus";
  if (/כספי|שקלי\s*טווח\s*קצר/.test(text)) return "moneyMarket";
  if (/מניות|מדדי\s*מניות/.test(text) && !/עד\s*(?:10|15|20|25)%/.test(text) && !/ללא\s*מניות/.test(text)) {
    return "equities";
  }
  if (/אג"ח|אגח|ללא\s*מניות|אשראי/.test(text)) return "bonds";
  if (/כללי/.test(text)) return "general";

  const equityPct = exposurePercent(track.stockExposure, track.totalAssets);
  if (equityPct !== null) {
    if (equityPct >= 70) return "highEquity";
    if (equityPct >= 30) return "mediumEquity";
    return "lowEquity";
  }
  return "general";
}

export interface PortfolioLookThroughExposure {
  /** Total balance of linked accounts that have exposure data, in ILS. */
  coveredBalanceIls: number;
  /** Total balance of all pension accounts passed in, in ILS. */
  totalPensionBalanceIls: number;
  /** Number of linked accounts contributing exposure data. */
  linkedAccountCount: number;
  /** Total number of pension accounts passed in. */
  totalAccountCount: number;
  /** Balance-weighted stock exposure %, or null when no linked accounts have balance + stock data. */
  weightedStockPct: number | null;
  /** Balance-weighted foreign exposure %, or null when unavailable. */
  weightedForeignPct: number | null;
  /** Balance-weighted FX exposure %, or null when unavailable. */
  weightedForeignCurrencyPct: number | null;
  /** Balance-weighted 60-month annualized standard deviation %, or null when unavailable. */
  weightedStdDevPct: number | null;
}

/**
 * Computes balance-weighted look-through equity, foreign, FX exposure, and volatility across all
 * pension accounts linked to `pension-products.json`.
 */
export function computePortfolioExposure(
  accounts: readonly PensionAccount[],
  data: PensionProductsFile,
): PortfolioLookThroughExposure {
  let totalPensionBalanceIls = 0;
  let coveredBalanceIls = 0;
  let linkedAccountCount = 0;

  let stockNum = 0;
  let stockDen = 0;
  let foreignNum = 0;
  let foreignDen = 0;
  let fxNum = 0;
  let fxDen = 0;
  let stdNum = 0;
  let stdDen = 0;

  for (const account of accounts) {
    const balance = Math.max(account.totalAccumulatedBalance ?? 0, 0);
    totalPensionBalanceIls += balance;
    const resolved = resolveTrackByRef(data, account.pensionProductRef);
    if (!resolved) continue;

    linkedAccountCount += 1;
    if (balance <= 0) continue;

    const stockPct = exposurePercent(resolved.track.stockExposure, resolved.track.totalAssets);
    const foreignPct = exposurePercent(resolved.track.foreignExposure, resolved.track.totalAssets);
    const fxPct = exposurePercent(resolved.track.foreignCurrencyExposure, resolved.track.totalAssets);

    if (stockPct !== null || foreignPct !== null || fxPct !== null) {
      coveredBalanceIls += balance;
    }
    if (stockPct !== null) {
      stockNum += stockPct * balance;
      stockDen += balance;
    }
    if (foreignPct !== null) {
      foreignNum += foreignPct * balance;
      foreignDen += balance;
    }
    if (fxPct !== null) {
      fxNum += fxPct * balance;
      fxDen += balance;
    }
    if (resolved.track.standardDeviation !== null && Number.isFinite(resolved.track.standardDeviation)) {
      stdNum += resolved.track.standardDeviation * balance;
      stdDen += balance;
    }
  }

  return {
    coveredBalanceIls,
    totalPensionBalanceIls,
    linkedAccountCount,
    totalAccountCount: accounts.length,
    weightedStockPct: stockDen > 0 ? stockNum / stockDen : null,
    weightedForeignPct: foreignDen > 0 ? foreignNum / foreignDen : null,
    weightedForeignCurrencyPct: fxDen > 0 ? fxNum / fxDen : null,
    weightedStdDevPct: stdDen > 0 ? stdNum / stdDen : null,
  };
}
