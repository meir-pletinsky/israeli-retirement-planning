import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  DATASET_KEYS,
  PENSION_PRODUCTS_FILE_NAME,
  PENSION_PRODUCTS_SCHEMA_VERSION,
  PENSION_PRODUCTS_STATE_FILE_NAME,
  type DatasetKey,
  type DatasetSectionMap,
  type DatasetState,
  type PensionProductsFile,
  type PensionProductsStateFile,
  type ResourceState,
} from "../../src/pensionProducts/format.ts";
import {
  assemblePensionProductsFile,
  buildDatasetSection,
  consecutiveMonthsEndingAt,
  DataValidationError,
  formatUtcTimestamp,
  monthsBetween,
  parseMonth,
  parseStampDate,
  sectionsEqualIgnoringUpdatedAt,
  serializePensionProducts,
  serializeState,
  validateOutputInvariants,
  type TaggedRawRecord,
} from "./build.ts";
import {
  COMPLETE_RATIO,
  DATASETS,
  FETCH_MONTHS,
  HASH_HORIZON_DAYS,
  MIN_TRACKS_RATIO,
  STALE_MONTHS,
  STALE_UPLOAD_DAYS,
  WINDOW_MONTHS,
  type DatasetConfig,
} from "./config.ts";
import { addDaysUtc, predictExpectedHashes } from "./hash.ts";
import {
  fetchCsvBytes,
  fetchNewestMonth,
  fetchPackageShow,
  fetchWindowRows,
  HttpClientError,
  type HttpOptions,
  type PackageCatalogue,
} from "./http.ts";

export type DiagnosticLevel = "notice" | "warning" | "error";

export interface Diagnostic {
  level: DiagnosticLevel;
  message: string;
}

export interface SyncOptions extends HttpOptions {
  outDir: string;
  force?: boolean;
  now?: Date;
  datasets?: readonly DatasetConfig[];
  rawDir?: string;
}

export interface SyncResult {
  diagnostics: Diagnostic[];
  summaries: string[];
  dataWritten: boolean;
  stateWritten: boolean;
  downloadedAny: boolean;
  hasErrors: boolean;
  exitCode: number;
}

const MS_PER_DAY = 86_400_000;

function parseCkanUtcTimestamp(raw: string): Date | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed) ? trimmed : `${trimmed}Z`;
  const parsed = new Date(withZone);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

async function readOptionalFile(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 10 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw error;
      await new Promise((done) => setTimeout(done, attempt * 200));
    }
  }
}

async function writeFileAtomic(targetPath: string, content: string): Promise<void> {
  await mkdir(dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    await writeFile(tempPath, content, "utf8");
    await renameWithRetry(tempPath, targetPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

function isUnchangedByPreCheck(
  config: DatasetConfig,
  catalogue: PackageCatalogue,
  prevData: PensionProductsFile | null,
  prevState: DatasetState | undefined,
  force: boolean,
): { unchanged: boolean; stampLabel: string | null } {
  if (force || !prevData || prevData.schemaVersion !== PENSION_PRODUCTS_SCHEMA_VERSION || !prevState) {
    return { unchanged: false, stampLabel: null };
  }

  const prevSection = prevData.datasets?.[config.key];
  if (!prevSection || prevSection.months.length !== WINDOW_MONTHS) {
    return { unchanged: false, stampLabel: null };
  }
  if (!stringArraysEqual(prevSection.resourceIds, config.resourceIds)) {
    return { unchanged: false, stampLabel: null };
  }

  let matchedStamp: string | null = null;

  for (const resourceId of config.resourceIds) {
    const cat = catalogue.resourcesById.get(resourceId);
    const prevRes = prevState.resources?.[resourceId];
    if (!cat || !prevRes) return { unchanged: false, stampLabel: null };

    if (cat.hash !== "") {
      const matchIndex = Array.isArray(prevRes.expectedHashes) ? prevRes.expectedHashes.indexOf(cat.hash) : -1;
      if (matchIndex === -1) return { unchanged: false, stampLabel: null };
      if (prevRes.stampDate) {
        matchedStamp = addDaysUtc(prevRes.stampDate, matchIndex);
      }
    } else {
      if (!cat.lastModified || cat.lastModified !== prevRes.lastModified) {
        return { unchanged: false, stampLabel: null };
      }
      matchedStamp = prevRes.stampDate ?? cat.lastModified.slice(0, 10);
    }
  }

  return { unchanged: true, stampLabel: matchedStamp };
}

export async function syncPensionProducts(options: SyncOptions): Promise<SyncResult> {
  const outDir = resolve(options.outDir);
  const dataPath = join(outDir, PENSION_PRODUCTS_FILE_NAME);
  const statePath = join(outDir, PENSION_PRODUCTS_STATE_FILE_NAME);
  const force = options.force ?? false;
  const now = options.now ?? new Date();
  const datasets = options.datasets ?? DATASETS;
  const httpOptions: HttpOptions = {
    apiBase: options.apiBase,
    fetch: options.fetch,
    timeoutMs: options.timeoutMs,
    retryDelaysMs: options.retryDelaysMs,
    sleep: options.sleep,
  };

  const diagnostics: Diagnostic[] = [];
  const summaries: string[] = [];
  let hasErrors = false;
  let downloadedAny = false;

  const report = (level: DiagnosticLevel, message: string): void => {
    diagnostics.push({ level, message });
    if (level === "error") hasErrors = true;
  };

  const prevDataRaw = await readOptionalFile(dataPath);
  const prevStateRaw = await readOptionalFile(statePath);

  let prevData: PensionProductsFile | null = null;
  if (prevDataRaw !== null) {
    try {
      const parsed = JSON.parse(prevDataRaw) as PensionProductsFile;
      if (parsed && typeof parsed === "object" && parsed.datasets && typeof parsed.datasets === "object") {
        prevData = parsed;
      } else {
        report("warning", `Existing ${PENSION_PRODUCTS_FILE_NAME} has unexpected structure; rebuilding.`);
      }
    } catch (error) {
      report(
        "warning",
        `Existing ${PENSION_PRODUCTS_FILE_NAME} could not be parsed (${error instanceof Error ? error.message : String(error)}); rebuilding.`,
      );
    }
  }

  let prevState: PensionProductsStateFile | null = null;
  if (prevStateRaw !== null) {
    try {
      const parsed = JSON.parse(prevStateRaw) as PensionProductsStateFile;
      if (parsed && typeof parsed === "object" && parsed.datasets && typeof parsed.datasets === "object") {
        prevState = parsed;
      } else {
        report("warning", `Existing ${PENSION_PRODUCTS_STATE_FILE_NAME} has unexpected structure; ignoring.`);
      }
    } catch (error) {
      report(
        "warning",
        `Existing ${PENSION_PRODUCTS_STATE_FILE_NAME} could not be parsed (${error instanceof Error ? error.message : String(error)}); ignoring.`,
      );
    }
  }

  const nextSections: Partial<DatasetSectionMap> = {};
  const nextStateDatasets: Partial<Record<DatasetKey, DatasetState>> = {};

  const keepAsIs = (key: DatasetKey, reason: string): void => {
    if (prevData?.datasets?.[key]) {
      (nextSections as Record<string, unknown>)[key] = prevData.datasets[key];
    }
    if (prevState?.datasets?.[key]) {
      nextStateDatasets[key] = prevState.datasets[key];
    }
    summaries.push(`${key}: kept as is (${reason})`);
  };

  const maybeSaveRaw = async (relativeName: string, content: string | Buffer): Promise<void> => {
    if (!options.rawDir) return;
    const dest = join(resolve(options.rawDir), relativeName);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, content);
  };

  for (const config of datasets) {
    const key = config.key;
    const prevSection = prevData?.datasets?.[key];
    const prevDatasetState = prevState?.datasets?.[key];

    // Step A: Read the catalogue.
    let catalogue: PackageCatalogue;
    try {
      catalogue = await fetchPackageShow(config.package, httpOptions);
    } catch (error) {
      if (error instanceof HttpClientError) {
        report(error.severity, `${key}: ${error.message}`);
        keepAsIs(key, error.message);
      } else {
        const msg = error instanceof Error ? error.message : String(error);
        report("warning", `${key}: catalogue request failed (${msg})`);
        keepAsIs(key, msg);
      }
      continue;
    }

    const missingResourceIds = config.resourceIds.filter((id) => !catalogue.resourcesById.has(id));
    if (missingResourceIds.length > 0) {
      const msg = `configured resource id(s) missing from package ${config.package}: ${missingResourceIds.join(", ")}`;
      report("error", `${key}: ${msg}`);
      keepAsIs(key, msg);
      continue;
    }

    if (
      prevDatasetState &&
      Array.isArray(prevDatasetState.packageResourceIds) &&
      !stringArraysEqual([...prevDatasetState.packageResourceIds].sort(), catalogue.allResourceIds)
    ) {
      report("warning", `${key}: files reorganised – check whether a new resource must be added to resourceIds`);
    }

    for (const resourceId of config.resourceIds) {
      const cat = catalogue.resourcesById.get(resourceId)!;
      const modified = parseCkanUtcTimestamp(cat.lastModified);
      if (!modified || now.getTime() - modified.getTime() > STALE_UPLOAD_DAYS * MS_PER_DAY) {
        report(
          "warning",
          `${key}: resource ${resourceId} last_modified (${cat.lastModified || "empty"}) is older than ${STALE_UPLOAD_DAYS} days`,
        );
      }
    }

    // Step B: Pre-check.
    const preCheck = isUnchangedByPreCheck(config, catalogue, prevData, prevDatasetState, force);
    if (preCheck.unchanged) {
      (nextSections as Record<string, unknown>)[key] = prevSection;
      nextStateDatasets[key] = prevDatasetState;
      const stampPart = preCheck.stampLabel ? ` (stamp ${preCheck.stampLabel})` : "";
      summaries.push(`${key}: no change${stampPart}`);
      continue;
    }

    downloadedAny = true;
    await maybeSaveRaw(`${key}/package_show.json`, catalogue.rawText);

    // Step C: Fetch rows from every configured resource and merge them.
    let largestNewestMonth = 0;
    const newestStampByResource = new Map<string, string>();
    let stepCFailed = false;

    for (const resourceId of config.resourceIds) {
      try {
        const newestRes = await fetchNewestMonth(resourceId, httpOptions);
        await maybeSaveRaw(`${key}/${resourceId}-newest.json`, newestRes.rawText);
        const month = parseMonth(newestRes.reportPeriod, "REPORT_PERIOD");
        const stamp = parseStampDate(newestRes.currentDate, "CURRENT_DATE");
        if (month > largestNewestMonth) largestNewestMonth = month;
        newestStampByResource.set(resourceId, stamp);
      } catch (error) {
        if (error instanceof HttpClientError) {
          report(error.severity, `${key}: ${error.message}`);
          keepAsIs(key, error.message);
        } else {
          const msg = error instanceof Error ? error.message : String(error);
          report("error", `${key}: invalid newest month response for ${resourceId} (${msg})`);
          keepAsIs(key, msg);
        }
        stepCFailed = true;
        break;
      }
    }
    if (stepCFailed) continue;

    const fetchMonths = consecutiveMonthsEndingAt(largestNewestMonth, FETCH_MONTHS);
    const mergedRecords: TaggedRawRecord[] = [];
    const stampDateByResource = new Map<string, string>();

    for (let sourceOrder = 0; sourceOrder < config.resourceIds.length; sourceOrder++) {
      const resourceId = config.resourceIds[sourceOrder];
      try {
        const rowsRes = await fetchWindowRows(resourceId, config.fields, fetchMonths, httpOptions);
        for (let pageIdx = 0; pageIdx < rowsRes.rawPages.length; pageIdx++) {
          await maybeSaveRaw(`${key}/${resourceId}-page-${pageIdx}.json`, rowsRes.rawPages[pageIdx]);
        }

        const distinctCurrentDates = new Set<string>();
        for (const record of rowsRes.records) {
          if (!Object.prototype.hasOwnProperty.call(record, "CURRENT_DATE")) {
            throw new DataValidationError(`${key}: record is missing CURRENT_DATE`);
          }
          // Validate CURRENT_DATE format and track exact values to detect mid-upload splits.
          parseStampDate(record.CURRENT_DATE, "CURRENT_DATE");
          distinctCurrentDates.add(String(record.CURRENT_DATE).trim());
        }

        if (distinctCurrentDates.size > 1) {
          const msg = `more than one CURRENT_DATE value in download for resource ${resourceId} (probably mid-upload)`;
          report("warning", `${key}: ${msg}`);
          keepAsIs(key, msg);
          stepCFailed = true;
          break;
        }

        if (distinctCurrentDates.size === 1) {
          const [onlyValue] = distinctCurrentDates;
          const rowStampDate = parseStampDate(onlyValue, "CURRENT_DATE");
          const newestStampDate = newestStampByResource.get(resourceId);
          if (newestStampDate && newestStampDate !== rowStampDate) {
            const msg = `CURRENT_DATE changed between newest-month and rows requests for resource ${resourceId} (${newestStampDate} -> ${rowStampDate}, probably mid-upload)`;
            report("warning", `${key}: ${msg}`);
            keepAsIs(key, msg);
            stepCFailed = true;
            break;
          }
          stampDateByResource.set(resourceId, rowStampDate);
        } else {
          stampDateByResource.set(resourceId, newestStampByResource.get(resourceId)!);
        }

        for (const record of rowsRes.records) {
          mergedRecords.push({ record, sourceOrder });
        }
      } catch (error) {
        if (error instanceof HttpClientError) {
          report(error.severity, `${key}: ${error.message}`);
          keepAsIs(key, error.message);
        } else {
          const msg = error instanceof Error ? error.message : String(error);
          report("error", `${key}: validation failed for ${resourceId} (${msg})`);
          keepAsIs(key, msg);
        }
        stepCFailed = true;
        break;
      }
    }
    if (stepCFailed) continue;

    // Step D: Build the section and run sanity checks.
    let builtSection: DatasetSectionMap[typeof key];
    try {
      const built = buildDatasetSection(config, mergedRecords, {
        updatedAt: formatUtcTimestamp(now),
        windowMonths: WINDOW_MONTHS,
        completeRatio: COMPLETE_RATIO,
      });
      for (const warning of built.warnings) {
        report("warning", warning);
      }
      builtSection = built.section;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      report("error", `${key}: failed to build section (${msg})`);
      keepAsIs(key, msg);
      continue;
    }

    // Step D4: Sanity checks against previous file and current calendar month.
    if (prevSection) {
      if (builtSection.newestMonth < prevSection.newestMonth) {
        const msg = `newestMonth (${builtSection.newestMonth}) is earlier than previous (${prevSection.newestMonth})`;
        report("warning", `${key}: ${msg}`);
        keepAsIs(key, msg);
        continue;
      }
      if (prevSection.tracks.length > 0 && builtSection.tracks.length < MIN_TRACKS_RATIO * prevSection.tracks.length) {
        const msg = `track count (${builtSection.tracks.length}) is below ${Math.round(MIN_TRACKS_RATIO * 100)}% of previous (${prevSection.tracks.length})`;
        report("error", `${key}: ${msg}`);
        keepAsIs(key, msg);
        continue;
      }
    }

    const currentMonth = now.getUTCFullYear() * 100 + (now.getUTCMonth() + 1);
    if (monthsBetween(builtSection.newestMonth, currentMonth) > STALE_MONTHS) {
      report(
        "warning",
        `${key}: newestMonth (${builtSection.newestMonth}) is more than ${STALE_MONTHS} months before current month (${currentMonth})`,
      );
    }

    // Step E: Predict next days' hashes (never blocks the update).
    const nextResources: Record<string, ResourceState> = {};
    for (const resourceId of config.resourceIds) {
      const cat = catalogue.resourcesById.get(resourceId)!;
      const stampDate = stampDateByResource.get(resourceId) ?? null;
      let expectedHashes: string[] = [];

      if (cat.hash !== "") {
        if (!cat.url) {
          report("notice", `${key}: hash prediction skipped for ${resourceId} (missing CSV url)`);
        } else if (!stampDate) {
          report("notice", `${key}: hash prediction skipped for ${resourceId} (missing CURRENT_DATE stamp)`);
        } else {
          try {
            const csvBytes = await fetchCsvBytes(cat.url, httpOptions);
            await maybeSaveRaw(`${key}/${resourceId}.csv`, csvBytes);
            const prediction = predictExpectedHashes(csvBytes, cat.size, cat.hash, stampDate, HASH_HORIZON_DAYS);
            if (prediction.ok) {
              expectedHashes = prediction.expectedHashes;
            } else {
              report("notice", `${key}: hash prediction skipped for ${resourceId} (${prediction.reason})`);
            }
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            report("notice", `${key}: CSV download failed for ${resourceId} (${msg}); expectedHashes set to []`);
          }
        }
      }

      nextResources[resourceId] = {
        hash: cat.hash,
        lastModified: cat.lastModified,
        stampDate,
        expectedHashes,
      };
    }

    // Step F: Record section (preserving updatedAt if content is unchanged) and state.
    if (prevSection && sectionsEqualIgnoringUpdatedAt(builtSection, prevSection)) {
      (nextSections as Record<string, unknown>)[key] = prevSection;
      summaries.push(
        `${key}: no content change (month ${builtSection.newestMonth}, ${builtSection.tracks.length} tracks)`,
      );
    } else {
      (nextSections as Record<string, unknown>)[key] = builtSection;
      summaries.push(
        `${key}: updated to month ${builtSection.newestMonth} with ${builtSection.tracks.length} tracks`,
      );
    }

    nextStateDatasets[key] = {
      packageResourceIds: catalogue.allResourceIds,
      resources: nextResources,
    };
  }

  // Writing the files: all three sections are required.
  const missingSections = DATASET_KEYS.filter((key) => !nextSections[key]);
  if (missingSections.length > 0) {
    report(
      "error",
      `Incomplete dataset set (missing: ${missingSections.join(", ")}); writing neither ${PENSION_PRODUCTS_FILE_NAME} nor ${PENSION_PRODUCTS_STATE_FILE_NAME}.`,
    );
    return {
      diagnostics,
      summaries,
      dataWritten: false,
      stateWritten: false,
      downloadedAny,
      hasErrors: true,
      exitCode: 1,
    };
  }

  const nextData = assemblePensionProductsFile(nextSections as DatasetSectionMap);
  const invariantErrors = validateOutputInvariants(nextData);
  if (invariantErrors.length > 0) {
    for (const err of invariantErrors) {
      report("error", `Output invariant check failed: ${err}`);
    }
    return {
      diagnostics,
      summaries,
      dataWritten: false,
      stateWritten: false,
      downloadedAny,
      hasErrors: true,
      exitCode: 1,
    };
  }

  const nextState: PensionProductsStateFile = {
    schemaVersion: PENSION_PRODUCTS_SCHEMA_VERSION,
    datasets: nextStateDatasets,
  };

  const nextDataText = serializePensionProducts(nextData);
  const nextStateText = serializeState(nextState);

  let dataWritten = false;
  let stateWritten = false;

  if (nextDataText !== prevDataRaw) {
    await writeFileAtomic(dataPath, nextDataText);
    dataWritten = true;
  }

  if (nextStateText !== prevStateRaw) {
    await writeFileAtomic(statePath, nextStateText);
    stateWritten = true;
  }

  return {
    diagnostics,
    summaries,
    dataWritten,
    stateWritten,
    downloadedAny,
    hasErrors,
    exitCode: hasErrors ? 1 : 0,
  };
}
