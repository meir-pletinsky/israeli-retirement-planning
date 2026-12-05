import {
  API_BASE,
  DATASTORE_PAGE_LIMIT,
  REQUEST_TIMEOUT_MS,
  RETRY_DELAYS_MS,
  USER_AGENT,
} from "./config.ts";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export type SleepFn = (ms: number) => Promise<void>;

export interface HttpOptions {
  apiBase?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  retryDelaysMs?: readonly number[];
  sleep?: SleepFn;
}

export class HttpClientError extends Error {
  readonly severity: "warning" | "error";
  readonly status?: number;

  constructor(message: string, severity: "warning" | "error", status?: number) {
    super(message);
    this.name = "HttpClientError";
    this.severity = severity;
    this.status = status;
  }
}

export interface CatalogueResource {
  id: string;
  hash: string;
  size: number | null;
  url: string;
  lastModified: string;
}

export interface PackageCatalogue {
  allResourceIds: string[];
  resourcesById: Map<string, CatalogueResource>;
  rawText: string;
}

export interface DatastoreField {
  id: string;
  type?: string;
}

export interface NewestMonthResult {
  reportPeriod: unknown;
  currentDate: unknown;
  rawText: string;
}

export interface WindowRowsResult {
  total: number;
  records: Record<string, unknown>[];
  rawPages: string[];
}

const defaultSleep: SleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function buildUrl(base: string, action: string, params: Record<string, string>): string {
  const query = Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
  return `${base}/${action}?${query}`;
}

async function fetchWithRetry<T>(
  url: string,
  readBody: (response: Response) => Promise<T>,
  options: HttpOptions,
): Promise<{ status: number; data: T }> {
  const fetchImpl = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const retryDelaysMs = options.retryDelaysMs ?? RETRY_DELAYS_MS;
  const sleep = options.sleep ?? defaultSleep;

  let lastMessage = "unknown network error";
  let lastStatus: number | undefined;

  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
    try {
      const response = await fetchImpl(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.ok) {
        const data = await readBody(response);
        return { status: response.status, data };
      }

      lastStatus = response.status;
      lastMessage = `HTTP ${response.status} ${response.statusText}`.trim();

      if (!isRetryableStatus(response.status)) {
        throw new HttpClientError(`Request failed (${lastMessage}) for ${url}`, "error", response.status);
      }
    } catch (error) {
      if (error instanceof HttpClientError) throw error;
      lastStatus = undefined;
      lastMessage = error instanceof Error ? error.message : String(error);
    }

    if (attempt < retryDelaysMs.length) {
      await sleep(retryDelaysMs[attempt]);
    }
  }

  throw new HttpClientError(
    `Request failed after ${retryDelaysMs.length + 1} attempts (${lastMessage}) for ${url}`,
    "warning",
    lastStatus,
  );
}

function parseCkanJson(rawText: string, url: string): { result: Record<string, unknown> } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const trimmed = rawText.trimStart();
    const looksHtml = trimmed.startsWith("<") || trimmed.toLowerCase().includes("<html");
    const detail = looksHtml ? "received HTML instead of JSON (possible block or WAF page)" : "invalid JSON response";
    throw new HttpClientError(`${detail} from ${url}`, "error");
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new HttpClientError(`Unexpected JSON root from ${url}`, "error");
  }

  const envelope = parsed as { success?: unknown; error?: unknown; result?: unknown };
  if (envelope.success !== true) {
    const errDetail = formatCkanError(envelope.error);
    throw new HttpClientError(`CKAN API returned success=false (${errDetail}) for ${url}`, "error");
  }

  if (typeof envelope.result !== "object" || envelope.result === null) {
    throw new HttpClientError(`CKAN API response missing result object for ${url}`, "error");
  }

  return { result: envelope.result as Record<string, unknown> };
}

function formatCkanError(error: unknown): string {
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null) {
    const obj = error as Record<string, unknown>;
    if (typeof obj.message === "string") return obj.message;
    try {
      return JSON.stringify(obj);
    } catch {
      return "unserializable error";
    }
  }
  return "no error details";
}

export async function fetchPackageShow(packageId: string, options: HttpOptions = {}): Promise<PackageCatalogue> {
  const apiBase = options.apiBase ?? API_BASE;
  const url = buildUrl(apiBase, "package_show", { id: packageId });
  const { data: rawText } = await fetchWithRetry(url, (res) => res.text(), options);
  const { result } = parseCkanJson(rawText, url);

  if (!Array.isArray(result.resources)) {
    throw new HttpClientError(`package_show(${packageId}) missing result.resources array`, "error");
  }

  const resourcesById = new Map<string, CatalogueResource>();
  const allResourceIds: string[] = [];

  for (const item of result.resources) {
    if (typeof item !== "object" || item === null) {
      throw new HttpClientError(`package_show(${packageId}) contains non-object resource`, "error");
    }
    const raw = item as Record<string, unknown>;
    if (typeof raw.id !== "string" || raw.id.length === 0) {
      throw new HttpClientError(`package_show(${packageId}) contains resource without id`, "error");
    }
    allResourceIds.push(raw.id);

    let size: number | null = null;
    if (typeof raw.size === "number" && Number.isFinite(raw.size)) {
      size = raw.size;
    } else if (typeof raw.size === "string" && /^\d+$/.test(raw.size)) {
      size = Number(raw.size);
    }

    resourcesById.set(raw.id, {
      id: raw.id,
      hash: typeof raw.hash === "string" ? raw.hash.trim().toLowerCase() : "",
      size,
      url: typeof raw.url === "string" ? raw.url : "",
      lastModified: typeof raw.last_modified === "string" ? raw.last_modified : "",
    });
  }

  allResourceIds.sort();
  return { allResourceIds, resourcesById, rawText };
}

function assertFieldsPresent(
  result: Record<string, unknown>,
  requestedFields: readonly string[],
  context: string,
): void {
  if (!Array.isArray(result.fields)) {
    throw new HttpClientError(`${context}: missing result.fields array`, "error");
  }
  const returned = new Set<string>();
  for (const field of result.fields) {
    if (typeof field === "object" && field !== null && typeof (field as DatastoreField).id === "string") {
      returned.add((field as DatastoreField).id);
    }
  }
  const missing = requestedFields.filter((field) => !returned.has(field));
  if (missing.length > 0) {
    throw new HttpClientError(`${context}: requested field(s) missing from response: ${missing.join(", ")}`, "error");
  }
}

export async function fetchNewestMonth(resourceId: string, options: HttpOptions = {}): Promise<NewestMonthResult> {
  const apiBase = options.apiBase ?? API_BASE;
  const requestedFields = ["REPORT_PERIOD", "CURRENT_DATE"];
  const url = buildUrl(apiBase, "datastore_search", {
    resource_id: resourceId,
    fields: requestedFields.join(","),
    sort: "REPORT_PERIOD desc",
    limit: "1",
  });

  const { data: rawText } = await fetchWithRetry(url, (res) => res.text(), options);
  const { result } = parseCkanJson(rawText, url);
  assertFieldsPresent(result, requestedFields, `newest month (${resourceId})`);

  if (!Array.isArray(result.records) || result.records.length === 0) {
    throw new HttpClientError(`newest month (${resourceId}): no records returned`, "error");
  }
  const first = result.records[0];
  if (typeof first !== "object" || first === null) {
    throw new HttpClientError(`newest month (${resourceId}): first record is not an object`, "error");
  }
  const record = first as Record<string, unknown>;
  return {
    reportPeriod: record.REPORT_PERIOD,
    currentDate: record.CURRENT_DATE,
    rawText,
  };
}

export async function fetchWindowRows(
  resourceId: string,
  fields: readonly string[],
  months: readonly number[],
  options: HttpOptions = {},
): Promise<WindowRowsResult> {
  const apiBase = options.apiBase ?? API_BASE;
  const fieldsParam = fields.join(",");
  const filtersParam = JSON.stringify({ REPORT_PERIOD: months });

  const allRecords: Record<string, unknown>[] = [];
  const rawPages: string[] = [];
  let expectedTotal: number | null = null;
  let offset = 0;

  while (true) {
    const params: Record<string, string> = {
      resource_id: resourceId,
      fields: fieldsParam,
      filters: filtersParam,
      sort: "_id",
      limit: String(DATASTORE_PAGE_LIMIT),
    };
    if (offset > 0) {
      params.offset = String(offset);
    }

    const url = buildUrl(apiBase, "datastore_search", params);
    const { data: rawText } = await fetchWithRetry(url, (res) => res.text(), options);
    rawPages.push(rawText);
    const { result } = parseCkanJson(rawText, url);
    assertFieldsPresent(result, fields, `datastore_search (${resourceId})`);

    if (typeof result.total !== "number" || !Number.isInteger(result.total) || result.total < 0) {
      throw new HttpClientError(`datastore_search (${resourceId}): invalid result.total`, "error");
    }
    if (!Array.isArray(result.records)) {
      throw new HttpClientError(`datastore_search (${resourceId}): missing result.records array`, "error");
    }

    if (expectedTotal === null) {
      expectedTotal = result.total;
    } else if (result.total !== expectedTotal) {
      throw new HttpClientError(
        `datastore_search (${resourceId}): result.total changed during pagination (${expectedTotal} -> ${result.total})`,
        "error",
      );
    }

    for (const item of result.records) {
      if (typeof item !== "object" || item === null) {
        throw new HttpClientError(`datastore_search (${resourceId}): record is not an object`, "error");
      }
      allRecords.push(item as Record<string, unknown>);
    }

    if (allRecords.length >= expectedTotal) {
      break;
    }

    if (result.records.length === 0) {
      throw new HttpClientError(
        `datastore_search (${resourceId}): pagination stopped early (received ${allRecords.length} of ${expectedTotal} rows)`,
        "error",
      );
    }

    offset = allRecords.length;
  }

  if (allRecords.length !== expectedTotal) {
    throw new HttpClientError(
      `datastore_search (${resourceId}): received ${allRecords.length} rows, expected result.total=${expectedTotal}`,
      "error",
    );
  }

  return { total: expectedTotal, records: allRecords, rawPages };
}

/**
 * data.gov.il's `package_show` currently returns resource download URLs on its internal
 * IAP-protected editor host (`e.data.gov.il`), which redirects to a Google sign-in HTML page.
 * The same path on `data.gov.il` serves the public raw CSV bytes directly.
 */
export function normalizeDataGovCsvUrl(url: string): string {
  return url.replace(/^https?:\/\/e\.data\.gov\.il\//i, "https://data.gov.il/");
}

export async function fetchCsvBytes(url: string, options: HttpOptions = {}): Promise<Buffer> {
  const normalizedUrl = normalizeDataGovCsvUrl(url);
  const { data } = await fetchWithRetry(normalizedUrl, async (res) => Buffer.from(await res.arrayBuffer()), options);
  return data;
}
