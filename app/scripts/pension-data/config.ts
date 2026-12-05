import type { DatasetKey } from "../../src/pensionProducts/format.ts";

export interface DatasetConfig {
  readonly key: DatasetKey;
  readonly package: "gemelnet" | "pensia-net" | "insurance";
  readonly resourceIds: readonly string[];
  readonly fields: readonly string[];
}

export const API_BASE = "https://data.gov.il/api/3/action";
export const USER_AGENT = "datagov-external-client";
export const REQUEST_TIMEOUT_MS = 120_000;
export const RETRY_DELAYS_MS: readonly number[] = [10_000, 30_000, 90_000];
export const DATASTORE_PAGE_LIMIT = 100_000;

export const WINDOW_MONTHS = 12;
export const FETCH_MONTHS = WINDOW_MONTHS + 1;
export const COMPLETE_RATIO = 0.9;
export const MIN_TRACKS_RATIO = 0.8;
export const HASH_HORIZON_DAYS = 7;
export const STALE_UPLOAD_DAYS = 3;
export const STALE_MONTHS = 3;

export const DATASETS: readonly DatasetConfig[] = [
  {
    key: "gemelNet",
    package: "gemelnet",
    resourceIds: ["a30dcbea-a1d2-482c-ae29-8f781f5025fb"],
    fields: [
      "_id",
      "FUND_ID",
      "FUND_NAME",
      "FUND_CLASSIFICATION",
      "CONTROLLING_CORPORATION",
      "MANAGING_CORPORATION",
      "MANAGING_CORPORATION_LEGAL_ID",
      "REPORT_PERIOD",
      "INCEPTION_DATE",
      "TARGET_POPULATION",
      "SPECIALIZATION",
      "SUB_SPECIALIZATION",
      "TOTAL_ASSETS",
      "AVG_ANNUAL_MANAGEMENT_FEE",
      "AVG_DEPOSIT_FEE",
      "YEAR_TO_DATE_YIELD",
      "YIELD_TRAILING_3_YRS",
      "YIELD_TRAILING_5_YRS",
      "STANDARD_DEVIATION",
      "SHARPE_RATIO",
      "STOCK_MARKET_EXPOSURE",
      "FOREIGN_EXPOSURE",
      "FOREIGN_CURRENCY_EXPOSURE",
      "MONTHLY_YIELD",
      "CURRENT_DATE",
    ],
  },
  {
    key: "pensiaNet",
    package: "pensia-net",
    resourceIds: ["6d47d6b5-cb08-488b-b333-f1e717b1e1bd"],
    fields: [
      "_id",
      "FUND_ID",
      "FUND_NAME",
      "PARENT_COMPANY_ID",
      "PARENT_COMPANY_NAME",
      "FUND_CLASSIFICATION",
      "CONTROLLING_CORPORATION",
      "MANAGING_CORPORATION",
      "MANAGING_CORPORATION_LEGAL_ID",
      "REPORT_PERIOD",
      "INCEPTION_DATE",
      "ACTUARIAL_ADJUSTMENT",
      "TOTAL_ASSETS",
      "AVG_ANNUAL_MANAGEMENT_FEE",
      "AVG_DEPOSIT_FEE",
      "YEAR_TO_DATE_YIELD",
      "YIELD_TRAILING_3_YRS",
      "YIELD_TRAILING_5_YRS",
      "STANDARD_DEVIATION",
      "SHARPE_RATIO",
      "STOCK_MARKET_EXPOSURE",
      "FOREIGN_EXPOSURE",
      "FOREIGN_CURRENCY_EXPOSURE",
      "MONTHLY_YIELD",
      "CURRENT_DATE",
    ],
  },
  {
    key: "bituachNet",
    package: "insurance",
    resourceIds: ["c6c62cc7-fe02-4b18-8f3e-813abfbb4647"],
    fields: [
      "_id",
      "FUND_ID",
      "FUND_NAME",
      "PARENT_COMPANY_NAME",
      "PARENT_COMPANY_LEGAL_ID",
      "FUND_CLASSIFICATION",
      "REPORT_PERIOD",
      "TOTAL_ASSETS",
      "AVG_ANNUAL_MANAGEMENT_FEE",
      "AVG_DEPOSIT_FEE",
      "YEAR_TO_DATE_YIELD",
      "YIELD_TRAILING_3_YRS",
      "YIELD_TRAILING_5_YRS",
      "STANDARD_DEVIATION",
      "SHARPE_RATIO",
      "STOCK_MARKET_EXPOSURE",
      "FOREIGN_EXPOSURE",
      "FOREIGN_CURRENCY_EXPOSURE",
      "MONTHLY_YIELD",
      "CURRENT_DATE",
    ],
  },
] as const;
