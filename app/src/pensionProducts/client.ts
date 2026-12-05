import {
  DATASET_KEYS,
  PENSION_DATA_DIR,
  PENSION_PRODUCTS_FILE_NAME,
  PENSION_PRODUCTS_SCHEMA_VERSION,
  type PensionProductsFile,
} from "./format";

type FetchLike = (input: string) => Promise<Pick<Response, "ok" | "json">>;

let cachedData: PensionProductsFile | null = null;
let inflight: Promise<PensionProductsFile | null> | null = null;

function pensionProductsUrl(): string {
  const base = import.meta.env?.BASE_URL ?? "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  return `${normalizedBase}${PENSION_DATA_DIR}/${PENSION_PRODUCTS_FILE_NAME}`;
}

export function isValidPensionProductsFile(value: unknown): value is PensionProductsFile {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<PensionProductsFile>;
  if (candidate.schemaVersion !== PENSION_PRODUCTS_SCHEMA_VERSION) return false;
  if (typeof candidate.datasets !== "object" || candidate.datasets === null) return false;
  return DATASET_KEYS.every((key) => {
    const section = candidate.datasets?.[key];
    return (
      typeof section === "object" &&
      section !== null &&
      typeof section.newestMonth === "number" &&
      Array.isArray(section.months) &&
      Array.isArray(section.tracks) &&
      typeof section.companies === "object" &&
      section.companies !== null
    );
  });
}

/** Synchronous access to the already-loaded catalogue, or null before it has loaded. */
export function getCachedPensionProducts(): PensionProductsFile | null {
  return cachedData;
}

/** Clears the in-memory cache; intended for unit tests. */
export function resetPensionProductsCache(): void {
  cachedData = null;
  inflight = null;
}

/**
 * Fetches the bundled static `pension-products.json` catalogue once per session.
 * Returns null on any network/HTTP/validation error so the app remains fully usable offline
 * or before the snapshot has been generated.
 */
export function loadPensionProducts(
  fetchImpl: FetchLike = (url) => fetch(url),
): Promise<PensionProductsFile | null> {
  if (cachedData) return Promise.resolve(cachedData);
  if (inflight) return inflight;

  const request = (async (): Promise<PensionProductsFile | null> => {
    try {
      const response = await fetchImpl(pensionProductsUrl());
      if (!response.ok) return null;
      const json: unknown = await response.json();
      if (!isValidPensionProductsFile(json)) return null;
      cachedData = json;
      return json;
    } catch {
      return null;
    } finally {
      inflight = null;
    }
  })();

  inflight = request;
  return request;
}
