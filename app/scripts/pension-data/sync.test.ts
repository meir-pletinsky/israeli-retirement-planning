// @vitest-environment node
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  PENSION_PRODUCTS_FILE_NAME,
  PENSION_PRODUCTS_STATE_FILE_NAME,
  type DatasetKey,
  type PensionProductsFile,
  type PensionProductsStateFile,
} from "../../src/pensionProducts/format.ts";
import { consecutiveMonthsEndingAt, validateOutputInvariants } from "./build.ts";
import { DATASETS, type DatasetConfig } from "./config.ts";
import { md5Hex } from "./hash.ts";
import type { FetchLike } from "./http.ts";
import { validateAgainstPensionSchema } from "./schemaValidator.ts";
import { syncPensionProducts } from "./sync.ts";

const MONTHS_13 = consecutiveMonthsEndingAt(202610, 13);

interface MockDatasetServerState {
  config: DatasetConfig;
  extraResourceIds: string[];
  stampDate: string;
  lastModified: string;
  overrideHash?: string;
  overrideSize?: number;
  omitConfiguredResource?: boolean;
  emptyHash?: boolean;
  rows: Record<string, unknown>[];
  pageSize?: number;
  packageError?: { status: number; body?: string } | "network";
  rowsError?: { status: number; body?: string } | "network";
  csvError?: { status: number } | "network";
}

function makeCsvForDataset(key: DatasetKey, stampDate: string, extraSalt = ""): Buffer {
  const hebrew = Buffer.from([0xe0, 0xe1, 0xe2]);
  return Buffer.concat([
    Buffer.from(`FUND_ID,FUND_NAME,CURRENT_DATE\r\n`, "ascii"),
    Buffer.from(`1,${key}${extraSalt},`, "ascii"),
    hebrew,
    Buffer.from(`,${stampDate}T00:00:00\r\n`, "ascii"),
  ]);
}

function makeDefaultRows(key: DatasetKey, stampDate: string, months = MONTHS_13, trackCount = 5): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  let rowId = 1;
  for (const month of months) {
    for (let i = 1; i <= trackCount; i++) {
      const common = {
        _id: rowId++,
        FUND_ID: i * 10,
        FUND_NAME: `מסלול ${key} ${i}`,
        FUND_CLASSIFICATION: key === "gemelNet" ? "קרנות השתלמות" : key === "pensiaNet" ? "קרנות חדשות" : "פוליסות שהונפקו החל משנת 2004",
        REPORT_PERIOD: month,
        TOTAL_ASSETS: 100 + i,
        AVG_ANNUAL_MANAGEMENT_FEE: 0.5,
        AVG_DEPOSIT_FEE: i === 1 ? null : 0.1,
        YEAR_TO_DATE_YIELD: 5.5,
        YIELD_TRAILING_3_YRS: 20.1,
        YIELD_TRAILING_5_YRS: 40.2,
        STANDARD_DEVIATION: 4.1,
        SHARPE_RATIO: 0.9,
        STOCK_MARKET_EXPOSURE: 40,
        FOREIGN_EXPOSURE: 35,
        FOREIGN_CURRENCY_EXPOSURE: 20,
        MONTHLY_YIELD: 0.5,
        CURRENT_DATE: `${stampDate}T00:00:00`,
      };

      if (key === "gemelNet") {
        rows.push({
          ...common,
          CONTROLLING_CORPORATION: 'בעלים בע"מ',
          MANAGING_CORPORATION: 'מנהל גמל בע"מ',
          MANAGING_CORPORATION_LEGAL_ID: 510000001,
          INCEPTION_DATE: "2020-01-01T00:00:00",
          TARGET_POPULATION: "כלל האוכלוסיה",
          SPECIALIZATION: "כללי",
          SUB_SPECIALIZATION: "כללי",
        });
      } else if (key === "pensiaNet") {
        rows.push({
          ...common,
          PARENT_COMPANY_ID: 163,
          PARENT_COMPANY_NAME: "קרן פנסיה מקיפה",
          CONTROLLING_CORPORATION: 'בעלים בע"מ',
          MANAGING_CORPORATION: 'מנהל פנסיה בע"מ',
          MANAGING_CORPORATION_LEGAL_ID: 510000002,
          INCEPTION_DATE: "2018-06-15T00:00:00",
          ACTUARIAL_ADJUSTMENT: month === 202606 ? 0.03 : null,
        });
      } else {
        rows.push({
          ...common,
          PARENT_COMPANY_NAME: 'מבטח בע"מ',
          PARENT_COMPANY_LEGAL_ID: 520000003,
        });
      }
    }
  }
  return rows;
}

function createMockWorld(stampDate = "2026-12-04") {
  const datasets = new Map<DatasetKey, MockDatasetServerState>();
  for (const config of DATASETS) {
    datasets.set(config.key, {
      config,
      extraResourceIds: ["00000000-0000-4000-8000-000000000001"],
      stampDate,
      lastModified: `${stampDate}T05:00:30.000000`,
      rows: makeDefaultRows(config.key, stampDate),
    });
  }

  const requests: string[] = [];

  const getDatasetByPackage = (pkg: string) => [...datasets.values()].find((d) => d.config.package === pkg)!;
  const getDatasetByResource = (rid: string) =>
    [...datasets.values()].find((d) => d.config.resourceIds.includes(rid))!;

  const fetchMock: FetchLike = async (input: string, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string> | undefined;
    expect(headers?.["User-Agent"]).toBe("datagov-external-client");
    requests.push(input);

    const url = new URL(input);

    if (url.pathname.endsWith("/package_show")) {
      const pkg = url.searchParams.get("id")!;
      const ds = getDatasetByPackage(pkg);
      if (ds.packageError === "network") throw new TypeError("simulated network failure");
      if (ds.packageError) {
        return new Response(ds.packageError.body ?? "error", { status: ds.packageError.status });
      }
      const csv = makeCsvForDataset(ds.config.key, ds.stampDate);
      const resources = [
        ...ds.extraResourceIds.map((id) => ({ id, hash: "", size: 0, url: "", last_modified: "2024-07-01T00:00:00" })),
        ...(ds.omitConfiguredResource
          ? []
          : ds.config.resourceIds.map((id) => ({
              id,
              hash: ds.emptyHash ? "" : (ds.overrideHash ?? md5Hex(csv)),
              size: ds.overrideSize ?? csv.length,
              url: `https://mock.data.gov.il/csv/${ds.config.key}/${id}.csv`,
              last_modified: ds.lastModified,
            }))),
      ];
      return new Response(JSON.stringify({ success: true, result: { resources } }), { status: 200 });
    }

    if (url.pathname.endsWith("/datastore_search")) {
      const rid = url.searchParams.get("resource_id")!;
      const ds = getDatasetByResource(rid);
      if (ds.rowsError === "network") throw new TypeError("simulated rows network failure");
      if (ds.rowsError) {
        return new Response(ds.rowsError.body ?? "error", { status: ds.rowsError.status });
      }

      const fieldsParam = url.searchParams.get("fields")!.split(",");
      const sortParam = url.searchParams.get("sort");
      const filtersParam = url.searchParams.get("filters");
      const offset = Number(url.searchParams.get("offset") ?? "0");
      const limit = Number(url.searchParams.get("limit") ?? "100000");

      let filtered = [...ds.rows];
      if (filtersParam) {
        const filters = JSON.parse(filtersParam) as { REPORT_PERIOD?: number[] };
        if (filters.REPORT_PERIOD) {
          const allowed = new Set(filters.REPORT_PERIOD);
          filtered = filtered.filter((r) => allowed.has(r.REPORT_PERIOD as number));
        }
      }
      if (sortParam === "REPORT_PERIOD desc") {
        filtered.sort((a, b) => (b.REPORT_PERIOD as number) - (a.REPORT_PERIOD as number));
      } else if (sortParam === "_id") {
        filtered.sort((a, b) => (a._id as number) - (b._id as number));
      }

      const effectiveLimit = ds.pageSize ? Math.min(limit, ds.pageSize) : limit;
      const page = filtered.slice(offset, offset + effectiveLimit).map((row) => {
        const projected: Record<string, unknown> = {};
        for (const f of fieldsParam) {
          if (Object.prototype.hasOwnProperty.call(row, f)) projected[f] = row[f];
        }
        return projected;
      });

      return new Response(
        JSON.stringify({
          success: true,
          result: {
            total: filtered.length,
            fields: fieldsParam.map((id) => ({ id, type: "text" })),
            records: page,
          },
        }),
        { status: 200 },
      );
    }

    if (url.pathname.startsWith("/csv/")) {
      const key = url.pathname.split("/")[2] as DatasetKey;
      const ds = datasets.get(key)!;
      if (ds.csvError === "network") throw new TypeError("csv network failure");
      if (ds.csvError) return new Response("err", { status: ds.csvError.status });
      const csv = makeCsvForDataset(key, ds.stampDate);
      return new Response(new Uint8Array(csv), { status: 200 });
    }

    throw new Error(`Unexpected URL: ${input}`);
  };

  return { datasets, requests, fetchMock };
}

const fastSleep = async () => {};

describe("syncPensionProducts update cycle (AC #7 & edge cases)", () => {
  let outDir: string;

  beforeEach(async () => {
    outDir = await mkdtemp(join(tmpdir(), "pension-sync-"));
  });

  afterEach(async () => {
    await rm(outDir, { recursive: true, force: true });
  });

  it("runs the full 6-step AC #7 lifecycle with mocked HTTP", async () => {
    const world = createMockWorld("2026-12-04");
    const day1 = new Date("2026-12-04T06:00:00Z");

    // 7.1 First run builds both files.
    const run1 = await syncPensionProducts({
      outDir,
      fetch: world.fetchMock,
      sleep: fastSleep,
      retryDelaysMs: [1, 1, 1],
      now: day1,
    });
    expect(run1.exitCode).toBe(0);
    expect(run1.dataWritten).toBe(true);
    expect(run1.stateWritten).toBe(true);
    expect(run1.diagnostics).toEqual([]);

    const data1Raw = await readFile(join(outDir, PENSION_PRODUCTS_FILE_NAME), "utf8");
    const data1 = JSON.parse(data1Raw) as PensionProductsFile;
    const state1 = JSON.parse(await readFile(join(outDir, PENSION_PRODUCTS_STATE_FILE_NAME), "utf8")) as PensionProductsStateFile;
    expect(validateAgainstPensionSchema(data1)).toEqual([]);
    expect(validateOutputInvariants(data1)).toEqual([]);
    expect(state1.datasets.bituachNet!.resources[DATASETS[2].resourceIds[0]].expectedHashes).toHaveLength(8);

    // 7.2 Next day: catalogue hash equals expectedHashes[1] -> only 3 catalogue requests, no file changes.
    world.requests.length = 0;
    for (const ds of world.datasets.values()) {
      ds.stampDate = "2026-12-05";
      ds.lastModified = "2026-12-05T05:00:30.000000";
    }
    const day2 = new Date("2026-12-05T06:00:00Z");
    const run2 = await syncPensionProducts({
      outDir,
      fetch: world.fetchMock,
      sleep: fastSleep,
      retryDelaysMs: [1, 1, 1],
      now: day2,
    });
    expect(run2.exitCode).toBe(0);
    expect(run2.dataWritten).toBe(false);
    expect(run2.stateWritten).toBe(false);
    expect(world.requests).toHaveLength(3);
    expect(world.requests.every((u) => u.includes("package_show"))).toBe(true);
    expect(run2.summaries).toEqual([
      "gemelNet: no change (stamp 2026-12-05)",
      "pensiaNet: no change (stamp 2026-12-05)",
      "bituachNet: no change (stamp 2026-12-05)",
    ]);

    // 7.3 One corrected value in bituachNet: only bituachNet section and its updatedAt change.
    world.requests.length = 0;
    const bituach = world.datasets.get("bituachNet")!;
    bituach.stampDate = "2026-12-06";
    bituach.lastModified = "2026-12-06T05:00:30.000000";
    bituach.rows = makeDefaultRows("bituachNet", "2026-12-06").map((r) =>
      r.FUND_ID === 10 && r.REPORT_PERIOD === 202610 ? { ...r, TOTAL_ASSETS: 999.99 } : r,
    );
    // Simulate changed CSV bytes by setting a hash that is NOT in expectedHashes, then matching CSV below:
    // Actually give a real different hash AND test 7.4 separately; here keep CSV matching its real hash with salt!
    const customCsv = makeCsvForDataset("bituachNet", "2026-12-06", "-corrected");
    const day3 = new Date("2026-12-06T06:00:00Z");
    const customFetch: FetchLike = async (input, init) => {
      if (input.includes("/csv/bituachNet/")) {
        return new Response(new Uint8Array(customCsv), { status: 200 });
      }
      return world.fetchMock(input, init);
    };
    bituach.overrideHash = md5Hex(customCsv);
    bituach.overrideSize = customCsv.length;

    const run3 = await syncPensionProducts({
      outDir,
      fetch: customFetch,
      sleep: fastSleep,
      retryDelaysMs: [1, 1, 1],
      now: day3,
    });
    expect(run3.exitCode).toBe(0);
    expect(run3.dataWritten).toBe(true);
    expect(run3.stateWritten).toBe(true);

    const data3 = JSON.parse(await readFile(join(outDir, PENSION_PRODUCTS_FILE_NAME), "utf8")) as PensionProductsFile;
    expect(data3.datasets.gemelNet.updatedAt).toBe("2026-12-04T06:00:00Z");
    expect(data3.datasets.pensiaNet.updatedAt).toBe("2026-12-04T06:00:00Z");
    expect(data3.datasets.bituachNet.updatedAt).toBe("2026-12-06T06:00:00Z");
    expect(data3.datasets.bituachNet.tracks.find((t) => t.id === 10)!.totalAssets).toBe(999.99);

    // 7.4 CSV MD5 != catalogue hash: data still updates, and expectedHashes is [] with a notice.
    bituach.stampDate = "2026-12-07";
    bituach.lastModified = "2026-12-07T05:00:30.000000";
    bituach.rows = makeDefaultRows("bituachNet", "2026-12-07").map((r) =>
      r.FUND_ID === 10 && r.REPORT_PERIOD === 202610 ? { ...r, TOTAL_ASSETS: 1001.5 } : r,
    );
    bituach.overrideHash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    bituach.overrideSize = makeCsvForDataset("bituachNet", "2026-12-07").length;

    const day4 = new Date("2026-12-07T06:00:00Z");
    const run4 = await syncPensionProducts({
      outDir,
      fetch: world.fetchMock,
      sleep: fastSleep,
      retryDelaysMs: [1, 1, 1],
      now: day4,
    });
    expect(run4.exitCode).toBe(0);
    expect(run4.dataWritten).toBe(true);
    expect(run4.diagnostics.some((d) => d.level === "notice" && d.message.includes("MD5"))).toBe(true);
    const data4 = JSON.parse(await readFile(join(outDir, PENSION_PRODUCTS_FILE_NAME), "utf8")) as PensionProductsFile;
    const state4 = JSON.parse(await readFile(join(outDir, PENSION_PRODUCTS_STATE_FILE_NAME), "utf8")) as PensionProductsStateFile;
    expect(data4.datasets.bituachNet.tracks.find((t) => t.id === 10)!.totalAssets).toBe(1001.5);
    expect(state4.datasets.bituachNet!.resources[DATASETS[2].resourceIds[0]].expectedHashes).toEqual([]);

    // 7.5 Transient API error (503 after retries): previous section & state kept with a warning.
    bituach.overrideHash = undefined;
    bituach.overrideSize = undefined;
    bituach.packageError = { status: 503 };
    const run5 = await syncPensionProducts({
      outDir,
      fetch: world.fetchMock,
      sleep: fastSleep,
      retryDelaysMs: [1, 1, 1],
      now: new Date("2026-12-08T06:00:00Z"),
    });
    expect(run5.exitCode).toBe(0);
    expect(run5.dataWritten).toBe(false);
    expect(run5.stateWritten).toBe(false);
    expect(run5.diagnostics.some((d) => d.level === "warning" && d.message.includes("bituachNet"))).toBe(true);
    expect(run5.summaries.some((s) => s.startsWith("bituachNet: kept as is"))).toBe(true);

    // 7.6 Package resource list changes: warning emitted.
    bituach.packageError = undefined;
    bituach.stampDate = "2026-12-08";
    bituach.lastModified = "2026-12-08T05:00:30.000000";
    bituach.rows = makeDefaultRows("bituachNet", "2026-12-08").map((r) =>
      r.FUND_ID === 10 && r.REPORT_PERIOD === 202610 ? { ...r, TOTAL_ASSETS: 1001.5 } : r,
    );
    bituach.extraResourceIds.push("00000000-0000-4000-8000-000000000002");

    const run6 = await syncPensionProducts({
      outDir,
      fetch: world.fetchMock,
      sleep: fastSleep,
      retryDelaysMs: [1, 1, 1],
      now: new Date("2026-12-08T06:00:00Z"),
    });
    expect(run6.exitCode).toBe(0);
    expect(run6.diagnostics.some((d) => d.level === "warning" && d.message.includes("files reorganised"))).toBe(true);
    // Content did not change, so data file stays untouched while state updates with new resource list & hashes!
    expect(run6.dataWritten).toBe(false);
    expect(run6.stateWritten).toBe(true);
  });

  it("writes neither file and exits non-zero when any dataset fails on the very first run", async () => {
    const world = createMockWorld("2026-12-04");
    world.datasets.get("pensiaNet")!.packageError = { status: 403, body: "<html>Blocked</html>" };

    const result = await syncPensionProducts({
      outDir,
      fetch: world.fetchMock,
      sleep: fastSleep,
      retryDelaysMs: [1, 1, 1],
      now: new Date("2026-12-04T06:00:00Z"),
    });

    expect(result.exitCode).toBe(1);
    expect(result.dataWritten).toBe(false);
    expect(result.stateWritten).toBe(false);
    await expect(readFile(join(outDir, PENSION_PRODUCTS_FILE_NAME), "utf8")).rejects.toThrow();
    await expect(readFile(join(outDir, PENSION_PRODUCTS_STATE_FILE_NAME), "utf8")).rejects.toThrow();
  });

  it("handles pagination, FORCE skip, rollback, <80% track count error, multiple CURRENT_DATE, and staleness warnings", async () => {
    const world = createMockWorld("2026-12-04");
    // Force pagination on gemelNet (65 rows / 20 per page = 4 pages).
    world.datasets.get("gemelNet")!.pageSize = 20;

    const run1 = await syncPensionProducts({
      outDir,
      fetch: world.fetchMock,
      sleep: fastSleep,
      retryDelaysMs: [1, 1, 1],
      now: new Date("2026-12-04T06:00:00Z"),
    });
    expect(run1.exitCode).toBe(0);
    expect(run1.dataWritten).toBe(true);

    // FORCE skips Step B, downloads rows, keeps data file untouched when content matches.
    world.requests.length = 0;
    const runForce = await syncPensionProducts({
      outDir,
      force: true,
      fetch: world.fetchMock,
      sleep: fastSleep,
      retryDelaysMs: [1, 1, 1],
      now: new Date("2026-12-04T07:00:00Z"),
    });
    expect(runForce.exitCode).toBe(0);
    expect(runForce.dataWritten).toBe(false);
    expect(world.requests.some((u) => u.includes("datastore_search"))).toBe(true);

    // Test multiple CURRENT_DATE warning, <80% tracks error, and rollback warning on one run.
    const gemel = world.datasets.get("gemelNet")!;
    gemel.pageSize = undefined;
    gemel.rows = makeDefaultRows("gemelNet", "2026-12-05").map((r, i) =>
      i === 0 ? { ...r, CURRENT_DATE: "2026-12-04T00:00:00" } : r,
    );
    gemel.stampDate = "2026-12-05";
    gemel.overrideHash = "11111111111111111111111111111111";

    const pensia = world.datasets.get("pensiaNet")!;
    // Previous had 5 tracks; dropping to 3 tracks is 60% < 80% -> error, keep as is!
    pensia.rows = makeDefaultRows("pensiaNet", "2026-12-05", MONTHS_13, 3);
    pensia.stampDate = "2026-12-05";
    pensia.overrideHash = "22222222222222222222222222222222";

    const bituach = world.datasets.get("bituachNet")!;
    // Previous newestMonth was 202610; rolling back to 202609 -> warning, keep as is!
    bituach.rows = makeDefaultRows("bituachNet", "2026-12-05", consecutiveMonthsEndingAt(202609, 13), 5);
    bituach.stampDate = "2026-12-05";
    bituach.overrideHash = "33333333333333333333333333333333";

    const runChecks = await syncPensionProducts({
      outDir,
      fetch: world.fetchMock,
      sleep: fastSleep,
      retryDelaysMs: [1, 1, 1],
      now: new Date("2026-12-05T06:00:00Z"),
    });

    expect(runChecks.exitCode).toBe(1);
    expect(runChecks.dataWritten).toBe(false);
    expect(runChecks.diagnostics.some((d) => d.level === "warning" && d.message.includes("CURRENT_DATE"))).toBe(true);
    expect(runChecks.diagnostics.some((d) => d.level === "error" && d.message.includes("below 80%"))).toBe(true);
    expect(runChecks.diagnostics.some((d) => d.level === "warning" && d.message.includes("earlier than previous"))).toBe(true);
  });

  it("handles empty hash fallback via last_modified, missing resource id error, HTML block error, and staleness warnings", async () => {
    const world = createMockWorld("2026-12-04");
    for (const ds of world.datasets.values()) {
      ds.emptyHash = true;
    }

    const run1 = await syncPensionProducts({
      outDir,
      fetch: world.fetchMock,
      sleep: fastSleep,
      retryDelaysMs: [1, 1, 1],
      now: new Date("2026-12-04T06:00:00Z"),
    });
    expect(run1.exitCode).toBe(0);

    // Same last_modified with empty hash -> pre-check skips download; simulate 5 days later so STALE_UPLOAD_DAYS warns!
    world.requests.length = 0;
    const run2 = await syncPensionProducts({
      outDir,
      fetch: world.fetchMock,
      sleep: fastSleep,
      retryDelaysMs: [1, 1, 1],
      now: new Date("2026-12-09T06:00:00Z"),
    });
    expect(run2.exitCode).toBe(0);
    expect(world.requests).toHaveLength(3);
    expect(run2.diagnostics.filter((d) => d.level === "warning" && d.message.includes("older than 3 days"))).toHaveLength(3);

    // Missing configured resource id -> error; HTML block -> error.
    world.datasets.get("gemelNet")!.omitConfiguredResource = true;
    world.datasets.get("pensiaNet")!.packageError = { status: 200, body: "<html>Access Denied</html>" };
    // Stale newestMonth warning on bituachNet (force run in 2027-03 with newestMonth 2026-10 -> 5 months > 3).
    world.datasets.get("bituachNet")!.lastModified = "2027-03-01T05:00:00";

    const run3 = await syncPensionProducts({
      outDir,
      force: true,
      fetch: world.fetchMock,
      sleep: fastSleep,
      retryDelaysMs: [1, 1, 1],
      now: new Date("2027-03-02T06:00:00Z"),
    });
    expect(run3.exitCode).toBe(1);
    expect(run3.diagnostics.some((d) => d.level === "error" && d.message.includes("missing from package"))).toBe(true);
    expect(run3.diagnostics.some((d) => d.level === "error" && d.message.includes("HTML instead of JSON"))).toBe(true);
    expect(run3.diagnostics.some((d) => d.level === "warning" && d.message.includes("more than 3 months"))).toBe(true);
  });
});
