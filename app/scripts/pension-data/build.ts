import {
  DATASET_KEYS,
  PENSION_PRODUCTS_SCHEMA_VERSION,
  PENSION_PRODUCTS_SOURCE,
  PENSION_PRODUCTS_UNITS,
  type BituachNetSection,
  type BituachNetTrack,
  type CompanyInfo,
  type DatasetKey,
  type DatasetSectionMap,
  type GemelNetSection,
  type GemelNetTrack,
  type PensionFundInfo,
  type PensionProductsFile,
  type PensionProductsStateFile,
  type PensiaNetSection,
  type PensiaNetTrack,
} from "../../src/pensionProducts/format.ts";
import { COMPLETE_RATIO, WINDOW_MONTHS, type DatasetConfig } from "./config.ts";

export class DataValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataValidationError";
  }
}

export interface TaggedRawRecord {
  record: Record<string, unknown>;
  sourceOrder: number;
}

export interface BuildSectionOptions {
  updatedAt?: string;
  windowMonths?: number;
  completeRatio?: number;
}

export interface BuildSectionResult<K extends DatasetKey> {
  section: DatasetSectionMap[K];
  warnings: string[];
}

export function cleanText(value: string): string {
  return value.replace(/\s+/g, " ").trim().replace(/s1;p/gi, "S&P");
}

export function isValidMonth(value: number): boolean {
  if (!Number.isInteger(value)) return false;
  const year = Math.floor(value / 100);
  const month = value % 100;
  return year >= 1999 && year <= 2099 && month >= 1 && month <= 12;
}

export function shiftMonth(ym: number, deltaMonths: number): number {
  const year = Math.floor(ym / 100);
  const monthIndex = (ym % 100) - 1;
  const total = year * 12 + monthIndex + deltaMonths;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (((total % 12) + 12) % 12) + 1;
  return nextYear * 100 + nextMonth;
}

export function consecutiveMonthsEndingAt(endMonth: number, count: number): number[] {
  const months: number[] = [];
  for (let offset = count - 1; offset >= 0; offset--) {
    months.push(shiftMonth(endMonth, -offset));
  }
  return months;
}

export function monthsBetween(olderYm: number, newerYm: number): number {
  const olderTotal = Math.floor(olderYm / 100) * 12 + ((olderYm % 100) - 1);
  const newerTotal = Math.floor(newerYm / 100) * 12 + ((newerYm % 100) - 1);
  return newerTotal - olderTotal;
}

export function formatUtcTimestamp(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

const ISO_DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export function parseInceptionDate(raw: unknown, fieldName: string): string | null {
  if (raw === null) return null;
  if (typeof raw !== "string") {
    throw new DataValidationError(`${fieldName}: expected date string or null, got ${typeof raw}`);
  }
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const match = ISO_DATE_PREFIX.exec(trimmed);
  if (!match) {
    throw new DataValidationError(`${fieldName}: invalid date "${raw}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) {
    throw new DataValidationError(`${fieldName}: non-existent calendar date "${raw}"`);
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

export function parseStampDate(raw: unknown, fieldName = "CURRENT_DATE"): string {
  if (typeof raw !== "string") {
    throw new DataValidationError(`${fieldName}: expected date string, got ${typeof raw}`);
  }
  const trimmed = raw.trim();
  const match = ISO_DATE_PREFIX.exec(trimmed);
  if (!match) {
    throw new DataValidationError(`${fieldName}: invalid stamp date "${raw}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) {
    throw new DataValidationError(`${fieldName}: non-existent calendar date "${raw}"`);
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

export function parseMonth(raw: unknown, fieldName = "REPORT_PERIOD"): number {
  if (typeof raw !== "number" || !isValidMonth(raw)) {
    throw new DataValidationError(`${fieldName}: expected YYYYMM integer, got ${JSON.stringify(raw)}`);
  }
  return raw;
}

function parseRowId(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isInteger(raw)) {
    throw new DataValidationError(`_id: expected integer, got ${JSON.stringify(raw)}`);
  }
  return raw;
}

function parsePositiveInt(raw: unknown, fieldName: string): number {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) {
    throw new DataValidationError(`${fieldName}: expected positive integer, got ${JSON.stringify(raw)}`);
  }
  return raw;
}

function parseDigitId(raw: unknown, fieldName: string): string {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) {
    throw new DataValidationError(`${fieldName}: expected non-negative integer, got ${JSON.stringify(raw)}`);
  }
  return String(raw);
}

function parseNullableNumber(raw: unknown, fieldName: string): number | null {
  if (raw === null) return null;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new DataValidationError(`${fieldName}: expected number or null, got ${JSON.stringify(raw)}`);
  }
  return Object.is(raw, -0) ? 0 : raw;
}

function parseRequiredText(raw: unknown, fieldName: string): string {
  if (typeof raw !== "string") {
    throw new DataValidationError(`${fieldName}: expected string, got ${JSON.stringify(raw)}`);
  }
  const cleaned = cleanText(raw);
  if (cleaned.length === 0) {
    throw new DataValidationError(`${fieldName}: expected non-empty string`);
  }
  return cleaned;
}

function parseNullableText(raw: unknown, fieldName: string): string | null {
  if (raw === null) return null;
  if (typeof raw !== "string") {
    throw new DataValidationError(`${fieldName}: expected string or null, got ${JSON.stringify(raw)}`);
  }
  const cleaned = cleanText(raw);
  return cleaned.length === 0 ? null : cleaned;
}

interface ParsedRow {
  rowId: number;
  sourceOrder: number;
  fundId: number;
  reportPeriod: number;
  name: string;
  classification: string | null;
  managerId: string;
  companyName: string;
  controllingCorporation: string | null;
  pensionFundId: string | null;
  pensionFundName: string | null;
  targetPopulation: string | null;
  specialization: string | null;
  subSpecialization: string | null;
  inceptionDate: string | null;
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
  actuarialAdjustment: number | null;
  monthlyYield: number | null;
}

function parseRecord(config: DatasetConfig, record: Record<string, unknown>, sourceOrder: number): ParsedRow {
  for (const field of config.fields) {
    if (!Object.prototype.hasOwnProperty.call(record, field)) {
      throw new DataValidationError(`${config.key}: record is missing required field "${field}"`);
    }
  }

  // Validate CURRENT_DATE type even though it is not persisted in the output.
  parseStampDate(record.CURRENT_DATE, "CURRENT_DATE");

  const rowId = parseRowId(record._id);
  const fundId = parsePositiveInt(record.FUND_ID, "FUND_ID");
  const reportPeriod = parseMonth(record.REPORT_PERIOD, "REPORT_PERIOD");
  const name = parseRequiredText(record.FUND_NAME, "FUND_NAME");
  const classification = parseNullableText(record.FUND_CLASSIFICATION, "FUND_CLASSIFICATION");

  const isBituach = config.key === "bituachNet";
  const isGemel = config.key === "gemelNet";
  const isPensia = config.key === "pensiaNet";

  const managerId = parseDigitId(
    isBituach ? record.PARENT_COMPANY_LEGAL_ID : record.MANAGING_CORPORATION_LEGAL_ID,
    isBituach ? "PARENT_COMPANY_LEGAL_ID" : "MANAGING_CORPORATION_LEGAL_ID",
  );
  const companyName = parseRequiredText(
    isBituach ? record.PARENT_COMPANY_NAME : record.MANAGING_CORPORATION,
    isBituach ? "PARENT_COMPANY_NAME" : "MANAGING_CORPORATION",
  );
  const controllingCorporation = isBituach
    ? null
    : parseNullableText(record.CONTROLLING_CORPORATION, "CONTROLLING_CORPORATION");

  const pensionFundId = isPensia ? parseDigitId(record.PARENT_COMPANY_ID, "PARENT_COMPANY_ID") : null;
  const pensionFundName = isPensia ? parseRequiredText(record.PARENT_COMPANY_NAME, "PARENT_COMPANY_NAME") : null;

  const targetPopulation = isGemel ? parseNullableText(record.TARGET_POPULATION, "TARGET_POPULATION") : null;
  const specialization = isGemel ? parseNullableText(record.SPECIALIZATION, "SPECIALIZATION") : null;
  const subSpecialization = isGemel ? parseNullableText(record.SUB_SPECIALIZATION, "SUB_SPECIALIZATION") : null;
  const inceptionDate = isBituach ? null : parseInceptionDate(record.INCEPTION_DATE, "INCEPTION_DATE");
  const actuarialAdjustment = isPensia ? parseNullableNumber(record.ACTUARIAL_ADJUSTMENT, "ACTUARIAL_ADJUSTMENT") : null;

  return {
    rowId,
    sourceOrder,
    fundId,
    reportPeriod,
    name,
    classification,
    managerId,
    companyName,
    controllingCorporation,
    pensionFundId,
    pensionFundName,
    targetPopulation,
    specialization,
    subSpecialization,
    inceptionDate,
    totalAssets: parseNullableNumber(record.TOTAL_ASSETS, "TOTAL_ASSETS"),
    managementFee: parseNullableNumber(record.AVG_ANNUAL_MANAGEMENT_FEE, "AVG_ANNUAL_MANAGEMENT_FEE"),
    depositFee: parseNullableNumber(record.AVG_DEPOSIT_FEE, "AVG_DEPOSIT_FEE"),
    yearToDateYield: parseNullableNumber(record.YEAR_TO_DATE_YIELD, "YEAR_TO_DATE_YIELD"),
    yield3Years: parseNullableNumber(record.YIELD_TRAILING_3_YRS, "YIELD_TRAILING_3_YRS"),
    yield5Years: parseNullableNumber(record.YIELD_TRAILING_5_YRS, "YIELD_TRAILING_5_YRS"),
    standardDeviation: parseNullableNumber(record.STANDARD_DEVIATION, "STANDARD_DEVIATION"),
    sharpeRatio: parseNullableNumber(record.SHARPE_RATIO, "SHARPE_RATIO"),
    stockExposure: parseNullableNumber(record.STOCK_MARKET_EXPOSURE, "STOCK_MARKET_EXPOSURE"),
    foreignExposure: parseNullableNumber(record.FOREIGN_EXPOSURE, "FOREIGN_EXPOSURE"),
    foreignCurrencyExposure: parseNullableNumber(record.FOREIGN_CURRENCY_EXPOSURE, "FOREIGN_CURRENCY_EXPOSURE"),
    actuarialAdjustment,
    monthlyYield: parseNullableNumber(record.MONTHLY_YIELD, "MONTHLY_YIELD"),
  };
}

function sortNumericRecord<T>(map: Map<string, T>): Record<string, T> {
  const keys = [...map.keys()].sort((a, b) => {
    const ba = BigInt(a);
    const bb = BigInt(b);
    return ba < bb ? -1 : ba > bb ? 1 : 0;
  });
  const out: Record<string, T> = {};
  for (const key of keys) {
    out[key] = map.get(key)!;
  }
  return out;
}

export function buildDatasetSection<K extends DatasetKey>(
  config: DatasetConfig & { readonly key: K },
  rawRecords: readonly (Record<string, unknown> | TaggedRawRecord)[],
  options: BuildSectionOptions = {},
): BuildSectionResult<K> {
  const windowMonths = options.windowMonths ?? WINDOW_MONTHS;
  const completeRatio = options.completeRatio ?? COMPLETE_RATIO;
  const updatedAt = options.updatedAt ?? formatUtcTimestamp(new Date());
  const warnings: string[] = [];

  if (rawRecords.length === 0) {
    throw new DataValidationError(`${config.key}: cannot build section from 0 rows`);
  }

  // Parse and deduplicate by (FUND_ID, REPORT_PERIOD), keeping the row with the highest _id.
  const deduped = new Map<string, ParsedRow>();
  let duplicateCount = 0;
  const duplicateSamples: string[] = [];

  for (const item of rawRecords) {
    const record = "record" in item && "sourceOrder" in item ? (item as TaggedRawRecord).record : item;
    const sourceOrder = "record" in item && "sourceOrder" in item ? (item as TaggedRawRecord).sourceOrder : 0;
    const parsed = parseRecord(config, record as Record<string, unknown>, sourceOrder);
    const key = `${parsed.fundId}:${parsed.reportPeriod}`;
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, parsed);
    } else {
      duplicateCount += 1;
      if (duplicateSamples.length < 5) {
        duplicateSamples.push(`(${parsed.fundId}, ${parsed.reportPeriod})`);
      }
      if (
        parsed.rowId > existing.rowId ||
        (parsed.rowId === existing.rowId && parsed.sourceOrder > existing.sourceOrder)
      ) {
        deduped.set(key, parsed);
      }
    }
  }

  if (duplicateCount > 0) {
    warnings.push(
      `${config.key}: found ${duplicateCount} duplicate (FUND_ID, REPORT_PERIOD) row(s), e.g. ${duplicateSamples.join(", ")}; kept highest _id`,
    );
  }

  // Group rows by month and by track.
  const rowsByMonth = new Map<number, ParsedRow[]>();
  const rowsByTrack = new Map<number, Map<number, ParsedRow>>();
  let largestMonth = 0;

  for (const row of deduped.values()) {
    if (row.reportPeriod > largestMonth) largestMonth = row.reportPeriod;
    let monthList = rowsByMonth.get(row.reportPeriod);
    if (!monthList) {
      monthList = [];
      rowsByMonth.set(row.reportPeriod, monthList);
    }
    monthList.push(row);

    let trackMonths = rowsByTrack.get(row.fundId);
    if (!trackMonths) {
      trackMonths = new Map<number, ParsedRow>();
      rowsByTrack.set(row.fundId, trackMonths);
    }
    trackMonths.set(row.reportPeriod, row);
  }

  // Step D1: Partial month check.
  const prevMonth = shiftMonth(largestMonth, -1);
  const largestCount = rowsByMonth.get(largestMonth)?.length ?? 0;
  const prevCount = rowsByMonth.get(prevMonth)?.length ?? 0;

  let newestMonth = largestMonth;
  if (prevCount > 0 && largestCount < completeRatio * prevCount) {
    warnings.push(
      `${config.key}: newest month ${largestMonth} has only ${largestCount} tracks vs ${prevCount} in ${prevMonth} (< ${Math.round(completeRatio * 100)}%); using ${prevMonth}`,
    );
    newestMonth = prevMonth;
  }

  // Step D2: 12-month window, oldest first.
  const months = consecutiveMonthsEndingAt(newestMonth, windowMonths);
  for (const month of months) {
    if (!rowsByMonth.has(month)) {
      warnings.push(`${config.key}: month ${month} inside window has no rows; filling with nulls`);
    }
  }

  // Step D3: Only tracks with a row for newestMonth, sorted by id.
  const newestRows = [...(rowsByMonth.get(newestMonth) ?? [])].sort((a, b) => a.fundId - b.fundId);
  if (newestRows.length === 0) {
    throw new DataValidationError(`${config.key}: no tracks found for newestMonth ${newestMonth}`);
  }

  const companiesMap = new Map<string, CompanyInfo>();
  const pensionFundsMap = new Map<string, PensionFundInfo>();

  const buildMonthlyYield = (fundId: number): (number | null)[] => {
    const byMonth = rowsByTrack.get(fundId);
    return months.map((m) => byMonth?.get(m)?.monthlyYield ?? null);
  };

  if (config.key === "gemelNet") {
    const tracks: GemelNetTrack[] = [];
    for (const row of newestRows) {
      if (!companiesMap.has(row.managerId)) {
        companiesMap.set(row.managerId, {
          name: row.companyName,
          controllingCorporation: row.controllingCorporation,
        });
      }
      tracks.push({
        id: row.fundId,
        name: row.name,
        classification: row.classification,
        managerId: row.managerId,
        targetPopulation: row.targetPopulation,
        specialization: row.specialization,
        subSpecialization: row.subSpecialization,
        inceptionDate: row.inceptionDate,
        totalAssets: row.totalAssets,
        managementFee: row.managementFee,
        depositFee: row.depositFee,
        yearToDateYield: row.yearToDateYield,
        yield3Years: row.yield3Years,
        yield5Years: row.yield5Years,
        standardDeviation: row.standardDeviation,
        sharpeRatio: row.sharpeRatio,
        stockExposure: row.stockExposure,
        foreignExposure: row.foreignExposure,
        foreignCurrencyExposure: row.foreignCurrencyExposure,
        monthlyYield: buildMonthlyYield(row.fundId),
      });
    }

    const section: GemelNetSection = {
      package: "gemelnet",
      resourceIds: [...config.resourceIds],
      updatedAt,
      newestMonth,
      months,
      companies: sortNumericRecord(companiesMap),
      tracks,
    };
    return { section: section as DatasetSectionMap[K], warnings };
  }

  if (config.key === "pensiaNet") {
    const tracks: PensiaNetTrack[] = [];
    for (const row of newestRows) {
      if (!companiesMap.has(row.managerId)) {
        companiesMap.set(row.managerId, {
          name: row.companyName,
          controllingCorporation: row.controllingCorporation,
        });
      }
      const pensionFundId = row.pensionFundId!;
      if (!pensionFundsMap.has(pensionFundId)) {
        pensionFundsMap.set(pensionFundId, {
          name: row.pensionFundName!,
        });
      }

      // Latest non-null actuarialAdjustment within `months`.
      const byMonth = rowsByTrack.get(row.fundId);
      let actuarialAdjustment: number | null = null;
      let actuarialAdjustmentMonth: number | null = null;
      for (let i = months.length - 1; i >= 0; i--) {
        const m = months[i];
        const value = byMonth?.get(m)?.actuarialAdjustment ?? null;
        if (value !== null) {
          actuarialAdjustment = value;
          actuarialAdjustmentMonth = m;
          break;
        }
      }

      tracks.push({
        id: row.fundId,
        name: row.name,
        classification: row.classification,
        managerId: row.managerId,
        pensionFundId,
        inceptionDate: row.inceptionDate,
        totalAssets: row.totalAssets,
        managementFee: row.managementFee,
        depositFee: row.depositFee,
        yearToDateYield: row.yearToDateYield,
        yield3Years: row.yield3Years,
        yield5Years: row.yield5Years,
        standardDeviation: row.standardDeviation,
        sharpeRatio: row.sharpeRatio,
        stockExposure: row.stockExposure,
        foreignExposure: row.foreignExposure,
        foreignCurrencyExposure: row.foreignCurrencyExposure,
        actuarialAdjustment,
        actuarialAdjustmentMonth,
        monthlyYield: buildMonthlyYield(row.fundId),
      });
    }

    const section: PensiaNetSection = {
      package: "pensia-net",
      resourceIds: [...config.resourceIds],
      updatedAt,
      newestMonth,
      months,
      companies: sortNumericRecord(companiesMap),
      pensionFunds: sortNumericRecord(pensionFundsMap),
      tracks,
    };
    return { section: section as DatasetSectionMap[K], warnings };
  }

  const tracks: BituachNetTrack[] = [];
  for (const row of newestRows) {
    if (!companiesMap.has(row.managerId)) {
      companiesMap.set(row.managerId, {
        name: row.companyName,
        controllingCorporation: null,
      });
    }
    tracks.push({
      id: row.fundId,
      name: row.name,
      classification: row.classification,
      managerId: row.managerId,
      totalAssets: row.totalAssets,
      managementFee: row.managementFee,
      depositFee: row.depositFee,
      yearToDateYield: row.yearToDateYield,
      yield3Years: row.yield3Years,
      yield5Years: row.yield5Years,
      standardDeviation: row.standardDeviation,
      sharpeRatio: row.sharpeRatio,
      stockExposure: row.stockExposure,
      foreignExposure: row.foreignExposure,
      foreignCurrencyExposure: row.foreignCurrencyExposure,
      monthlyYield: buildMonthlyYield(row.fundId),
    });
  }

  const section: BituachNetSection = {
    package: "insurance",
    resourceIds: [...config.resourceIds],
    updatedAt,
    newestMonth,
    months,
    companies: sortNumericRecord(companiesMap),
    tracks,
  };
  return { section: section as DatasetSectionMap[K], warnings };
}

export function sectionsEqualIgnoringUpdatedAt<K extends DatasetKey>(
  a: DatasetSectionMap[K],
  b: DatasetSectionMap[K],
): boolean {
  const normA = { ...a, updatedAt: "" };
  const normB = { ...b, updatedAt: "" };
  return JSON.stringify(normA) === JSON.stringify(normB);
}

export function assemblePensionProductsFile(datasets: DatasetSectionMap): PensionProductsFile {
  return {
    schemaVersion: PENSION_PRODUCTS_SCHEMA_VERSION,
    source: {
      publisher: PENSION_PRODUCTS_SOURCE.publisher,
      site: PENSION_PRODUCTS_SOURCE.site,
    },
    units: {
      amounts: PENSION_PRODUCTS_UNITS.amounts,
      returns: PENSION_PRODUCTS_UNITS.returns,
      fees: PENSION_PRODUCTS_UNITS.fees,
    },
    datasets: {
      gemelNet: datasets.gemelNet,
      pensiaNet: datasets.pensiaNet,
      bituachNet: datasets.bituachNet,
    },
  };
}

/** Compact UTF-8 JSON without BOM, Hebrew unescaped, ending with one newline. */
export function serializePensionProducts(file: PensionProductsFile): string {
  return `${JSON.stringify(file)}\n`;
}

/** Deterministic state JSON, ending with one newline. */
export function serializeState(state: PensionProductsStateFile): string {
  const orderedDatasets: PensionProductsStateFile["datasets"] = {};
  for (const key of DATASET_KEYS) {
    const entry = state.datasets[key];
    if (!entry) continue;
    const orderedResources: typeof entry.resources = {};
    for (const resourceId of Object.keys(entry.resources).sort()) {
      const res = entry.resources[resourceId];
      orderedResources[resourceId] = {
        hash: res.hash,
        lastModified: res.lastModified,
        stampDate: res.stampDate,
        expectedHashes: [...res.expectedHashes],
      };
    }
    orderedDatasets[key] = {
      packageResourceIds: [...entry.packageResourceIds].sort(),
      resources: orderedResources,
    };
  }

  const normalized: PensionProductsStateFile = {
    schemaVersion: state.schemaVersion,
    datasets: orderedDatasets,
  };
  return `${JSON.stringify(normalized, null, 2)}\n`;
}

/**
 * Checks invariants that JSON Schema draft 2020-12 cannot express:
 * - monthlyYield.length === months.length for every track;
 * - track ids are unique within each dataset;
 * - every managerId exists in companies, and every pensionFundId exists in pensionFunds.
 */
export function validateOutputInvariants(file: PensionProductsFile): string[] {
  const errors: string[] = [];

  for (const key of DATASET_KEYS) {
    const section = file.datasets[key];
    const seenIds = new Set<number>();

    for (const track of section.tracks) {
      if (track.monthlyYield.length !== section.months.length) {
        errors.push(
          `${key} track ${track.id}: monthlyYield length (${track.monthlyYield.length}) !== months length (${section.months.length})`,
        );
      }
      if (seenIds.has(track.id)) {
        errors.push(`${key}: duplicate track id ${track.id}`);
      }
      seenIds.add(track.id);

      if (!Object.prototype.hasOwnProperty.call(section.companies, track.managerId)) {
        errors.push(`${key} track ${track.id}: managerId "${track.managerId}" missing from companies`);
      }

      if (key === "pensiaNet") {
        const pensiaTrack = track as PensiaNetTrack;
        const pensiaSection = section as PensiaNetSection;
        if (!Object.prototype.hasOwnProperty.call(pensiaSection.pensionFunds, pensiaTrack.pensionFundId)) {
          errors.push(
            `${key} track ${track.id}: pensionFundId "${pensiaTrack.pensionFundId}" missing from pensionFunds`,
          );
        }
      }
    }
  }

  return errors;
}
