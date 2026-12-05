import {
  dateToYearMonth,
  expectedClassificationsForCategory,
  matchCmaTrackCode,
  parseCmaTrackCode,
  ytdReturnThroughMonth,
  type PensionProductsFile,
} from "../../pensionProducts";
import type { ImportedAccountCandidate, ImportWarning } from "./types";

const YTD_IMPORT_TOLERANCE_PP = 2.5;

/**
 * Enriches parsed Mislaka import candidates against the bundled `pension-products.json` catalogue:
 * - Short-circuits old defined-benefit pension funds (`legacyPolicyModel === "oldPensionFund"`).
 * - Matches each candidate's 30-digit `<KOD-MASLUL-HASHKAA>` (`cmaTrackCode`) to `{ dataset, trackId }`.
 * - Adds import-time sanity checks (date-aligned YTD return mismatch, CMA classification mismatch,
 *   or missing/closed track notice).
 */
export function enrichCandidatesWithCatalogue(
  candidates: readonly ImportedAccountCandidate[],
  data: PensionProductsFile | null,
): ImportedAccountCandidate[] {
  if (!data) return [...candidates];

  return candidates.map((candidate) => {
    // Old pension funds do not exist in Pensia-Net and must never be fuzzy-matched.
    if (candidate.fields.legacyPolicyModel?.value === "oldPensionFund") {
      return candidate;
    }

    const code = candidate.cmaTrackCode ?? null;
    if (!code || !parseCmaTrackCode(code)) {
      return candidate;
    }

    const joinDate = candidate.fields.joinDate?.value ?? null;
    const joinYear = joinDate ? Number.parseInt(joinDate.slice(0, 4), 10) : null;
    const productCategory = candidate.fields.productCategory?.value ?? null;

    const match = matchCmaTrackCode(data, code, {
      productCategory,
      joinYear: Number.isFinite(joinYear) ? joinYear : null,
    });

    const extraWarnings: ImportWarning[] = [];
    if (!match) {
      extraWarnings.push({ code: "trackNotFoundInCatalogue" });
      return { ...candidate, warnings: [...candidate.warnings, ...extraWarnings] };
    }

    const { resolved, confidence } = match;

    // Classification sanity check
    if (productCategory && resolved.track.classification) {
      const expected = expectedClassificationsForCategory(productCategory);
      if (expected.length > 0 && !expected.includes(resolved.track.classification)) {
        extraWarnings.push({
          code: "importedCategoryMismatch",
          params: { classification: resolved.track.classification },
        });
      }
    }

    // Date-aligned YTD return sanity check
    const reportedYtd = candidate.fields.reportedYtdReturnPercent?.value;
    if (reportedYtd !== undefined) {
      const targetMonth = dateToYearMonth(candidate.valuationDate) ?? resolved.newestMonth;
      const aligned = ytdReturnThroughMonth(resolved.months, resolved.track.monthlyYield, targetMonth);
      if (aligned !== null) {
        const fee =
          candidate.fields.feeFromAccumulationPercent?.value ?? resolved.track.managementFee ?? 0;
        const expectedNet = aligned.grossYtdPercent - (fee * aligned.monthCount) / 12;
        if (Math.abs(reportedYtd - expectedNet) > YTD_IMPORT_TOLERANCE_PP) {
          extraWarnings.push({
            code: "importedYtdMismatch",
            params: {
              reported: reportedYtd.toFixed(2),
              expected: expectedNet.toFixed(2),
              months: aligned.monthCount,
            },
          });
        }
      }
    }

    return {
      ...candidate,
      fields: {
        ...candidate.fields,
        pensionProductRef: {
          value: resolved.ref,
          confidence: confidence === "exact" ? "official" : "derived",
          source: "KOD-MASLUL-HASHKAA",
        },
      },
      warnings: [...candidate.warnings, ...extraWarnings],
    };
  });
}
