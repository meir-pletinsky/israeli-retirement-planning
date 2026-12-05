import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { formatNumber } from "../i18n/formatters";
import {
  annualizedReturn,
  datasetForProductCategory,
  isPubliclyJoinableTrack,
  resolveTrackByRef,
  searchTracks,
  type PensionProductsFile,
  type ResolvedTrack,
} from "../pensionProducts";
import type { PensionProductRef, ProductCategory } from "../types";

interface PensionTrackPickerProps {
  data: PensionProductsFile | null;
  value: PensionProductRef | null;
  productCategory?: ProductCategory | null;
  /** Compact layout used inside import review cards. */
  compact?: boolean;
  /** Disabled for old defined-benefit pension funds (not listed in CMA datasets). */
  disabledReason?: string | null;
  onChange: (resolved: ResolvedTrack | null) => void;
}

export function PensionTrackPicker({
  data,
  value,
  productCategory = null,
  compact = false,
  disabledReason = null,
  onChange,
}: PensionTrackPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [allDatasets, setAllDatasets] = useState(false);

  const selected = useMemo(
    () => (data && value ? resolveTrackByRef(data, value) : null),
    [data, value],
  );

  const categoryDataset = datasetForProductCategory(productCategory);

  const results = useMemo(() => {
    if (!data || !open) return [];
    return searchTracks(data, {
      text: query,
      dataset: allDatasets ? null : categoryDataset,
      productCategory: allDatasets ? null : productCategory,
      limit: 25,
    });
  }, [data, open, query, allDatasets, categoryDataset, productCategory]);

  if (disabledReason) {
    return (
      <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        {disabledReason}
      </p>
    );
  }

  if (!data) {
    return (
      <p className="text-xs text-slate-500">
        {t("pensionProducts.picker.unavailable")}
      </p>
    );
  }

  function handleSelect(item: ResolvedTrack) {
    onChange(item);
    setOpen(false);
    setQuery("");
  }

  function handleClear() {
    onChange(null);
    setOpen(false);
    setQuery("");
  }

  return (
    <div className="flex flex-col gap-2">
      {selected ? (
        <div
          className={`flex flex-wrap items-start justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 ${
            compact ? "px-2.5 py-2" : "px-3 py-2.5"
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                {t("pensionProducts.picker.linkedBadge", { id: selected.track.id })}
              </span>
              <span className="truncate text-xs font-semibold text-slate-900" dir="auto">
                {selected.track.name}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600" dir="auto">
              {selected.company?.name ?? ""}
              {selected.track.classification ? ` · ${selected.track.classification}` : ""}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setOpen((prev) => !prev)}
              className="rounded-md px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50"
            >
              {open ? t("common.cancel") : t("pensionProducts.picker.change")}
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              {t("pensionProducts.picker.unlink")}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {value ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                {t("pensionProducts.picker.notFoundInCatalogue", { id: value.trackId })}
              </span>
              <button
                type="button"
                onClick={handleClear}
                className="rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                {t("pensionProducts.picker.unlink")}
              </button>
            </div>
          ) : (
            <span className="text-xs text-slate-500">
              {t("pensionProducts.picker.notLinked")}
            </span>
          )}
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            className="rounded-md border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100"
          >
            {open ? t("common.cancel") : t("pensionProducts.picker.linkButton")}
          </button>
        </div>
      )}

      {open && (
        <div className="rounded-lg border border-slate-200 bg-white p-2.5 shadow-sm">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("pensionProducts.picker.searchPlaceholder")}
              aria-label={t("pensionProducts.picker.searchPlaceholder")}
              className="input-base w-full text-xs"
            />
            {categoryDataset && (
              <label className="flex shrink-0 items-center gap-1.5 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={allDatasets}
                  onChange={(e) => setAllDatasets(e.target.checked)}
                  className="accent-brand-600"
                />
                {t("pensionProducts.picker.searchAll")}
              </label>
            )}
          </div>

          <ul
            role="listbox"
            aria-label={t("pensionProducts.picker.resultsLabel")}
            className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-100"
          >
            {results.length === 0 ? (
              <li className="px-3 py-3 text-center text-xs text-slate-500">
                {t("pensionProducts.picker.noResults")}
              </li>
            ) : (
              results.map((item) => {
                const ret3y = annualizedReturn(item.track.yield3Years, 3);
                const restricted = !isPubliclyJoinableTrack(item.dataset, item.track);
                return (
                  <li key={`${item.ref.dataset}-${item.ref.trackId}`}>
                    <button
                      type="button"
                      onClick={() => handleSelect(item)}
                      className="flex w-full flex-col gap-0.5 px-3 py-2 text-start hover:bg-brand-50/70 focus-visible:bg-brand-50 focus-visible:outline-none"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-slate-900" dir="auto">
                          {item.track.name}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-slate-500">
                          #{item.track.id}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                        <span dir="auto">{item.company?.name ?? ""}</span>
                        {item.track.managementFee !== null && (
                          <span>
                            {t("pensionProducts.picker.avgFeeShort", {
                              fee: formatNumber(item.track.managementFee, { maximumFractionDigits: 2 }),
                            })}
                          </span>
                        )}
                        {ret3y !== null && (
                          <span>
                            {t("pensionProducts.picker.ret3yShort", {
                              value: formatNumber(ret3y, { maximumFractionDigits: 1 }),
                            })}
                          </span>
                        )}
                        {item.track.totalAssets !== null && (
                          <span>
                            {t("pensionProducts.picker.aumShort", {
                              value: formatNumber(Math.round(item.track.totalAssets)),
                            })}
                          </span>
                        )}
                        {restricted && (
                          <span className="rounded bg-amber-100 px-1.5 text-[10px] font-medium text-amber-800">
                            {t("pensionProducts.picker.restrictedBadge")}
                          </span>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
