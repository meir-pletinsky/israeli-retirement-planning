import type { LegacyPolicyModel, PensionAccount, PensionProductRef, ProductCategory } from "../types";
import {
  DATASET_KEYS,
  type BaseTrack,
  type BituachNetTrack,
  type CompanyInfo,
  type DatasetKey,
  type GemelNetTrack,
  type PensionFundInfo,
  type PensionProductsFile,
  type PensiaNetTrack,
} from "./format";

export const PUBLIC_TARGET_POPULATION = "כלל האוכלוסיה";

export type AnyTrack = GemelNetTrack | PensiaNetTrack | BituachNetTrack;

export interface ResolvedTrack {
  ref: PensionProductRef;
  dataset: DatasetKey;
  track: AnyTrack;
  company: CompanyInfo | null;
  pensionFund: PensionFundInfo | null;
  newestMonth: number;
  months: number[];
}

export interface ParsedCmaTrackCode {
  raw: string;
  /** 9-digit CMA manager / insurer corporate ID. */
  managerId: string;
  /** 14-digit parent / kupa / fund identifier (leading zeros stripped; "0" when all zeros). */
  parentId: string;
  /** Numeric 7-digit track suffix (or 2-digit participating-fund sub-code for legacy BIT policies). */
  trackSuffix: number;
}

export interface TrackMatchHints {
  dataset?: DatasetKey | null;
  productCategory?: ProductCategory | null;
  /** Policy join year (e.g. 1998), used to disambiguate legacy participating insurance classifications. */
  joinYear?: number | null;
}

export interface TrackMatchResult {
  resolved: ResolvedTrack;
  /** `exact`: matched by managerId + trackId (or unique participating mod-1000 code). `idOnly`: trackId matched after manager change. */
  confidence: "exact" | "idOnly";
  /** True when matched via Bituach-Net's legacy participating-fund mod-1000 encoding (10..13). */
  viaParticipatingSubCode: boolean;
}

const THIRTY_DIGITS = /^\d{30}$/;
const IRA_PATTERN = /בניהול אישי|\bIRA\b/i;

/** Parses Mislaka's fixed 30-digit `<KOD-MASLUL-HASHKAA>` identifier (`9 + 14 + 7`). */
export function parseCmaTrackCode(raw: string | null | undefined): ParsedCmaTrackCode | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/\s+/g, "");
  if (!THIRTY_DIGITS.test(cleaned)) return null;
  const managerId = cleaned.slice(0, 9);
  const parentRaw = cleaned.slice(9, 23).replace(/^0+/, "") || "0";
  const trackSuffix = Number.parseInt(cleaned.slice(23, 30), 10);
  if (!Number.isFinite(trackSuffix) || trackSuffix <= 0) return null;
  return { raw: cleaned, managerId, parentId: parentRaw, trackSuffix };
}

/** Maps an app `ProductCategory` to the CMA dataset that publishes its tracks. */
export function datasetForProductCategory(category: ProductCategory | null): DatasetKey | null {
  switch (category) {
    case "comprehensivePension":
    case "generalPension":
      return "pensiaNet";
    case "managersInsurance":
    case "financialSavingsPolicy":
      return "bituachNet";
    case "providentFund":
    case "investmentProvidentFund":
    case "studyFund":
    case "iraProvidentFund":
      return "gemelNet";
    default:
      return null;
  }
}

/** Expected CMA `classification` strings for an app `ProductCategory` (empty = any). */
export function expectedClassificationsForCategory(category: ProductCategory | null): readonly string[] {
  switch (category) {
    case "comprehensivePension":
      return ["קרנות חדשות"];
    case "generalPension":
      return ["קרנות כלליות"];
    case "studyFund":
      return ["קרנות השתלמות"];
    case "investmentProvidentFund":
      return ["קופת גמל להשקעה", "קופת גמל להשקעה - חסכון לילד"];
    case "providentFund":
      return ["תגמולים ואישית לפיצויים", "מרכזית לפיצויים", "מטרה אחרת"];
    case "iraProvidentFund":
      return ["תגמולים ואישית לפיצויים", "קרנות השתלמות", "קופת גמל להשקעה"];
    case "managersInsurance":
      return [
        "פוליסות שהונפקו החל משנת 2004",
        "פוליסות שהונפקו בשנים 1992-2003",
        "פוליסות שהונפקו בשנים 1990-1991",
      ];
    case "financialSavingsPolicy":
      return ["פוליסות שהונפקו החל משנת 2004"];
    default:
      return [];
  }
}

/** True when the account is an old defined-benefit pension fund (`קרן ותיקה`), absent from Pensia-Net. */
export function isOldPensionAccount(account: Pick<PensionAccount, "legacyPolicyModel">): boolean {
  return account.legacyPolicyModel === "oldPensionFund";
}

/** True when the track is a self-managed IRA track (`בניהול אישי`), which distorts managed peer rankings. */
export function isIraTrack(track: Pick<BaseTrack, "name">): boolean {
  return IRA_PATTERN.test(track.name);
}

/** True when the track is a 1990–2003 participating insurance fund whose `managementFee` includes 15% profit-sharing. */
export function isParticipatingBituachTrack(
  dataset: DatasetKey,
  track: Pick<BaseTrack, "classification">,
): boolean {
  if (dataset !== "bituachNet" || !track.classification) return false;
  return track.classification.includes("1990-1991") || track.classification.includes("1992-2003");
}

/** True when either the account or its linked track uses a legacy participating profit-sharing fee model. */
export function usesProfitSharingFeeModel(
  account: Pick<PensionAccount, "legacyPolicyModel" | "investmentAndFees">,
  resolved: ResolvedTrack | null,
): boolean {
  const model: LegacyPolicyModel | null = account.legacyPolicyModel;
  if (model === "profitSharing1992" || model === "adif" || model === "meitav") return true;
  if ((account.investmentAndFees.profitSharingFeePercent ?? 0) > 0) return true;
  if (resolved && isParticipatingBituachTrack(resolved.dataset, resolved.track)) return true;
  return false;
}

/** True when any member of the public can join the track (filters employer/sector-restricted Gemel-Net funds). */
export function isPubliclyJoinableTrack(dataset: DatasetKey, track: AnyTrack): boolean {
  if (dataset !== "gemelNet") return true;
  const gemel = track as GemelNetTrack;
  return gemel.targetPopulation === null || gemel.targetPopulation === PUBLIC_TARGET_POPULATION;
}

function buildResolved(data: PensionProductsFile, dataset: DatasetKey, track: AnyTrack): ResolvedTrack {
  const section = data.datasets[dataset];
  const company = section.companies[track.managerId] ?? null;
  const pensionFund =
    dataset === "pensiaNet"
      ? data.datasets.pensiaNet.pensionFunds[(track as PensiaNetTrack).pensionFundId] ?? null
      : null;
  return {
    ref: { dataset, trackId: track.id },
    dataset,
    track,
    company,
    pensionFund,
    newestMonth: section.newestMonth,
    months: section.months,
  };
}

/** Looks up a persisted `(dataset, trackId)` link in the loaded catalogue. */
export function resolveTrackByRef(
  data: PensionProductsFile,
  ref: PensionProductRef | null | undefined,
): ResolvedTrack | null {
  if (!ref) return null;
  const section = data.datasets[ref.dataset];
  if (!section) return null;
  const track = section.tracks.find((candidate) => candidate.id === ref.trackId);
  return track ? buildResolved(data, ref.dataset, track) : null;
}

function classificationMatchesJoinYear(classification: string | null, joinYear: number | null | undefined): boolean {
  if (!classification || !joinYear) return false;
  if (joinYear >= 2004) return classification.includes("2004");
  if (joinYear >= 1992) return classification.includes("1992-2003");
  if (joinYear >= 1990) return classification.includes("1990-1991");
  return false;
}

/**
 * Matches a 30-digit Mislaka `<KOD-MASLUL-HASHKAA>` code to a track in `pension-products.json`.
 *
 * Resolution order within the target dataset(s):
 * 1. Exact `managerId` + `track.id === trackSuffix` (preferring matching `pensionFundId` in `pensiaNet`).
 * 2. Bituach-Net legacy participating-fund encoding (`managerId` + `track.id >= 1000 && track.id % 1000 === trackSuffix`),
 *    verified across CMA participating sub-codes (`10`..`13`).
 * 3. `track.id === trackSuffix` within the narrowed dataset if the managing company changed after a merger.
 */
export function matchCmaTrackCode(
  data: PensionProductsFile,
  code30: string | null | undefined,
  hints: TrackMatchHints = {},
): TrackMatchResult | null {
  const parsed = parseCmaTrackCode(code30);
  if (!parsed) return null;

  const preferredDataset = hints.dataset ?? datasetForProductCategory(hints.productCategory ?? null);
  const datasetsToTry: readonly DatasetKey[] = preferredDataset ? [preferredDataset] : DATASET_KEYS;

  for (const dataset of datasetsToTry) {
    const tracks = data.datasets[dataset].tracks as AnyTrack[];

    // Step 1: exact managerId + trackId
    const exactMatches = tracks.filter(
      (track) => track.id === parsed.trackSuffix && track.managerId === parsed.managerId,
    );
    if (exactMatches.length > 0) {
      const picked =
        (dataset === "pensiaNet"
          ? exactMatches.find((t) => (t as PensiaNetTrack).pensionFundId === parsed.parentId)
          : undefined) ?? exactMatches[0];
      return {
        resolved: buildResolved(data, dataset, picked),
        confidence: "exact",
        viaParticipatingSubCode: false,
      };
    }

    // Step 2: Bituach-Net legacy participating funds (10=H, 11=T 1990-91, 12=Y 1992-03, 13=Y-New 2004+)
    if (dataset === "bituachNet" && parsed.trackSuffix < 1000) {
      const participatingMatches = tracks.filter(
        (track) =>
          track.managerId === parsed.managerId &&
          track.id >= 1000 &&
          track.id % 1000 === parsed.trackSuffix,
      );
      if (participatingMatches.length > 0) {
        const picked =
          participatingMatches.find((t) => classificationMatchesJoinYear(t.classification, hints.joinYear)) ??
          participatingMatches[0];
        return {
          resolved: buildResolved(data, dataset, picked),
          confidence: "exact",
          viaParticipatingSubCode: true,
        };
      }
    }
  }

  // Step 3: fallback by trackId alone when dataset is known (handles corporate merger / managerId change)
  if (preferredDataset) {
    const idMatches = (data.datasets[preferredDataset].tracks as AnyTrack[]).filter(
      (track) => track.id === parsed.trackSuffix,
    );
    if (idMatches.length === 1) {
      return {
        resolved: buildResolved(data, preferredDataset, idMatches[0]),
        confidence: "idOnly",
        viaParticipatingSubCode: false,
      };
    }
  }

  return null;
}

export interface TrackSearchQuery {
  text?: string;
  dataset?: DatasetKey | null;
  productCategory?: ProductCategory | null;
  /** When true, restricts Gemel-Net tracks to publicly joinable (`כלל האוכלוסיה`). */
  publicOnly?: boolean;
  /** Maximum results returned (defaults to 40). */
  limit?: number;
}

function normalizeSearchText(value: string): string {
  return value.trim().toLowerCase().replace(/["'״׳\-–—]/g, " ").replace(/\s+/g, " ");
}

/** Searches tracks for the manual Track Picker, ranked by match quality, public availability, and AUM. */
export function searchTracks(data: PensionProductsFile, query: TrackSearchQuery = {}): ResolvedTrack[] {
  const targetDataset = query.dataset ?? datasetForProductCategory(query.productCategory ?? null);
  const datasets: readonly DatasetKey[] = targetDataset ? [targetDataset] : DATASET_KEYS;
  const expectedClassifications = query.productCategory
    ? expectedClassificationsForCategory(query.productCategory)
    : [];
  const terms = query.text ? normalizeSearchText(query.text).split(" ").filter(Boolean) : [];
  const limit = query.limit ?? 40;

  const scored: { resolved: ResolvedTrack; score: number }[] = [];

  for (const dataset of datasets) {
    const section = data.datasets[dataset];
    for (const track of section.tracks as AnyTrack[]) {
      if (query.publicOnly && !isPubliclyJoinableTrack(dataset, track)) continue;
      if (
        expectedClassifications.length > 0 &&
        track.classification !== null &&
        !expectedClassifications.includes(track.classification)
      ) {
        continue;
      }
      if (query.productCategory === "iraProvidentFund" && !isIraTrack(track)) continue;

      const resolved = buildResolved(data, dataset, track);
      const haystack = normalizeSearchText(
        [
          String(track.id),
          track.name,
          resolved.company?.name ?? "",
          resolved.company?.controllingCorporation ?? "",
          resolved.pensionFund?.name ?? "",
          track.classification ?? "",
          dataset === "gemelNet" ? (track as GemelNetTrack).specialization ?? "" : "",
          dataset === "gemelNet" ? (track as GemelNetTrack).subSpecialization ?? "" : "",
        ].join(" "),
      );

      if (terms.length > 0 && !terms.every((term) => haystack.includes(term))) {
        continue;
      }

      let score = 0;
      if (terms.length === 1 && String(track.id) === terms[0]) score += 1000;
      if (isPubliclyJoinableTrack(dataset, track)) score += 20;
      if (track.totalAssets !== null && track.totalAssets > 0) {
        score += Math.min(Math.log10(track.totalAssets + 1) * 10, 50);
      }
      scored.push({ resolved, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.resolved.track.id - b.resolved.track.id);
  return scored.slice(0, limit).map((item) => item.resolved);
}
