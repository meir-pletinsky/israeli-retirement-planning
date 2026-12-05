/**
 * Shared schema and TypeScript types for the cached Israeli pension product datasets
 * (`pension-products.json` and `pension-products.state.json`).
 *
 * Kept free of browser/app dependencies so Node can run `scripts/pension-data` directly on the
 * TypeScript sources while future UI code can import the exact same types.
 */

/** Folder under `public/` that holds the cached pension product files. */
export const PENSION_DATA_DIR = "pension-data";

export const PENSION_PRODUCTS_FILE_NAME = "pension-products.json";
export const PENSION_PRODUCTS_STATE_FILE_NAME = "pension-products.state.json";

export const PENSION_PRODUCTS_SCHEMA_VERSION = 1;

export const PENSION_PRODUCTS_SOURCE = {
  publisher: "רשות שוק ההון, ביטוח וחיסכון (Capital Market, Insurance and Savings Authority)",
  site: "https://data.gov.il",
} as const;

export const PENSION_PRODUCTS_UNITS = {
  amounts: "ILS millions (totalAssets and the three exposure fields)",
  returns: "percent, nominal, gross (before management fees)",
  fees: "percent (managementFee: of assets per year; depositFee: of each deposit)",
} as const;

export type DatasetKey = "gemelNet" | "pensiaNet" | "bituachNet";

export const DATASET_KEYS: readonly DatasetKey[] = ["gemelNet", "pensiaNet", "bituachNet"] as const;

export interface CompanyInfo {
  name: string;
  controllingCorporation: string | null;
}

export interface PensionFundInfo {
  name: string;
}

export interface BaseTrack {
  id: number;
  name: string;
  classification: string | null;
  managerId: string;
  totalAssets: number | null;
  managementFee: number | null;
  depositFee: number | null;
  yearToDateYield: number | null;
  yield3Years: number | null;
  yield5Years: number | null;
  standardDeviation: number | null;
  sharpeRatio: number | null;
  stockExposure: number | null;
  foreignExposure: number | null;
  foreignCurrencyExposure: number | null;
  monthlyYield: (number | null)[];
}

export interface GemelNetTrack extends BaseTrack {
  targetPopulation: string | null;
  specialization: string | null;
  subSpecialization: string | null;
  inceptionDate: string | null;
}

export interface PensiaNetTrack extends BaseTrack {
  pensionFundId: string;
  inceptionDate: string | null;
  actuarialAdjustment: number | null;
  actuarialAdjustmentMonth: number | null;
}

export type BituachNetTrack = BaseTrack;

export interface BaseDatasetSection<TTrack> {
  package: string;
  resourceIds: string[];
  updatedAt: string;
  newestMonth: number;
  months: number[];
  companies: Record<string, CompanyInfo>;
  tracks: TTrack[];
}

export interface GemelNetSection extends BaseDatasetSection<GemelNetTrack> {
  package: "gemelnet";
}

export interface PensiaNetSection extends BaseDatasetSection<PensiaNetTrack> {
  package: "pensia-net";
  pensionFunds: Record<string, PensionFundInfo>;
}

export interface BituachNetSection extends BaseDatasetSection<BituachNetTrack> {
  package: "insurance";
}

export type DatasetSectionMap = {
  gemelNet: GemelNetSection;
  pensiaNet: PensiaNetSection;
  bituachNet: BituachNetSection;
};

export interface PensionProductsFile {
  schemaVersion: typeof PENSION_PRODUCTS_SCHEMA_VERSION;
  source: {
    publisher: string;
    site: string;
  };
  units: {
    amounts: string;
    returns: string;
    fees: string;
  };
  datasets: DatasetSectionMap;
}

export interface ResourceState {
  hash: string;
  lastModified: string;
  stampDate: string | null;
  expectedHashes: string[];
}

export interface DatasetState {
  packageResourceIds: string[];
  resources: Record<string, ResourceState>;
}

export interface PensionProductsStateFile {
  schemaVersion: typeof PENSION_PRODUCTS_SCHEMA_VERSION;
  datasets: Partial<Record<DatasetKey, DatasetState>>;
}
