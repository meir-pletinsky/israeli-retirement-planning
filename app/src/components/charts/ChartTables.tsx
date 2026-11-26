import clsx from "clsx";
import { Fragment, useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import {
  INCOME_BAND_KEYS,
  type BacktestWindow,
  type IncomeBandKey,
  type IncomeBreakdownPoint,
  type InheritableBucket,
  type InheritablePensionPoint,
  type MonteCarloFanPoint,
  type NetIncomeYear,
  type NetWorthPoint,
  type TaxYear,
} from "../../domain";
import { formatNumber } from "../../i18n/formatters";
import { useInheritableItemLabel } from "./useChartTexts";

interface DataTableProps {
  caption: string;
  headers: string[];
  /** The first cell of each row is its header, normally the age or year. */
  rows: ReactNode[][];
}

/**
 * Every row is shown and the page does the scrolling: a table with its own vertical scrollbar
 * would catch the page scroll while the pointer is over it. Only a table wider than the screen
 * scrolls, and only sideways.
 */
function DataTable({ caption, headers, rows }: DataTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-max text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {headers.map((header, index) => (
              <th key={index} scope="col" className="py-1 pe-3 text-start font-medium text-slate-500">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-t border-slate-100">
              {row.map((cell, cellIndex) =>
                cellIndex === 0 ? (
                  <th key={cellIndex} scope="row" className="py-1 pe-3 text-start font-normal">
                    {cell}
                  </th>
                ) : (
                  <td key={cellIndex} className="py-1 pe-3 tabular-nums">
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function useMoney() {
  const { t } = useTranslation();
  const currencySymbol = t("common.currencySymbol");
  return (amount: number) => `${currencySymbol}${formatNumber(Math.round(amount))}`;
}

/** Net worth at each age: the data behind the net worth line. */
export function NetWorthTable({ points, caption }: { points: NetWorthPoint[]; caption: string }) {
  const { t } = useTranslation();
  const money = useMoney();
  return (
    <DataTable
      caption={caption}
      headers={[t("charts.table.age"), t("charts.table.netWorth")]}
      rows={points.map((point) => [point.age, money(point.netWorth)])}
    />
  );
}

/** The low end, median and high end of net worth at each age, from the market simulation. */
export function FanTable({ fan, caption }: { fan: MonteCarloFanPoint[]; caption: string }) {
  const { t } = useTranslation();
  const money = useMoney();
  return (
    <DataTable
      caption={caption}
      headers={[
        t("charts.table.age"),
        t("charts.table.low"),
        t("charts.table.median"),
        t("charts.table.high"),
      ]}
      rows={fan.map((point) => [point.age, money(point.p10), money(point.p50), money(point.p90)])}
    />
  );
}

/** One row per historical starting year: whether spending was funded and where net worth ended. */
export function BacktestTable({ windows, caption }: { windows: BacktestWindow[]; caption: string }) {
  const { t } = useTranslation();
  const money = useMoney();
  return (
    <DataTable
      caption={caption}
      headers={[t("charts.table.startYear"), t("charts.table.result"), t("charts.table.finalNetWorth")]}
      rows={windows.map((window) => [
        window.startYear,
        window.funded
          ? t("projections.history.legendFunded")
          : t("charts.table.shortAt", { age: window.shortfallAge }),
        money(window.finalNetWorth),
      ])}
    />
  );
}

interface IncomeBreakdownTableProps {
  points: IncomeBreakdownPoint[];
  labels: Record<IncomeBandKey, string>;
  caption: string;
}

/** Monthly income by source at each age; only the sources that pay at some age get a column. */
export function IncomeBreakdownTable({ points, labels, caption }: IncomeBreakdownTableProps) {
  const { t } = useTranslation();
  const money = useMoney();
  const bands = INCOME_BAND_KEYS.filter((band) => points.some((point) => point[band] > 0));
  return (
    <DataTable
      caption={caption}
      headers={[
        t("charts.table.age"),
        ...bands.map((band) => labels[band]),
        t("projections.split.total"),
      ]}
      rows={points.map((point) => [
        point.age,
        ...bands.map((band) => money(point[band])),
        money(bands.reduce((sum, band) => sum + point[band], 0)),
      ])}
    />
  );
}

/** Each year's estimated tax, per month. */
export function TaxByYearTable({ years, caption }: { years: TaxYear[]; caption: string }) {
  const { t } = useTranslation();
  const money = useMoney();
  return (
    <DataTable
      caption={caption}
      headers={[t("charts.table.age"), t("charts.table.tax")]}
      rows={years.map((year) => [year.age, money(year.taxMonthly)])}
    />
  );
}

/** Estimated inheritable pension savings at each age, with expandable account-type & owner breakdown. */
export function InheritablePensionTable({
  points,
  caption,
  isCouple = false,
}: {
  points: InheritablePensionPoint[];
  caption: string;
  isCouple?: boolean;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  const itemLabel = useInheritableItemLabel(isCouple);
  const tableId = useId();
  const [expandedAges, setExpandedAges] = useState<Set<number>>(() => new Set());

  const hasLiquid = points.some((point) => point.liquidCapital > 0);
  const hasLocked = points.some((point) => point.lockedCapital > 0);
  const hasGuaranteed = points.some((point) => point.guaranteedAnnuity > 0);
  const hasBreakdown = points.some((point) => (point.breakdown?.length ?? 0) > 0);

  const bucketLabels: Record<InheritableBucket, string> = {
    liquidCapital: t("charts.table.inheritableLiquid"),
    lockedCapital: t("charts.table.inheritableLocked"),
    guaranteedAnnuity: t("charts.table.inheritableGuaranteed"),
  };

  const headers = [
    t("charts.table.age"),
    ...(hasLiquid ? [bucketLabels.liquidCapital] : []),
    ...(hasLocked ? [bucketLabels.lockedCapital] : []),
    ...(hasGuaranteed ? [bucketLabels.guaranteedAnnuity] : []),
    t("charts.table.inheritableTotal"),
  ];

  const toggleAge = (age: number) => {
    setExpandedAges((current) => {
      const next = new Set(current);
      if (next.has(age)) next.delete(age);
      else next.add(age);
      return next;
    });
  };

  const activeBuckets: InheritableBucket[] = ["liquidCapital", "lockedCapital", "guaranteedAnnuity"];

  return (
    <div>
      {hasBreakdown && (
        <p className="mb-2 text-xs text-slate-500">
          {t(
            isCouple
              ? "whatIf.inheritable.tableExpandHintCouple"
              : "whatIf.inheritable.tableExpandHint",
          )}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-max text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {headers.map((header, index) => (
                <th key={index} scope="col" className="py-1 pe-3 text-start font-medium text-slate-500">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {points.map((point) => {
              const items = point.breakdown ?? [];
              const expandable = items.length > 0;
              const isExpanded = expandable && expandedAges.has(point.age);
              const detailId = `${tableId}-age-${point.age}`;
              const bucketGroups = isExpanded
                ? activeBuckets
                    .map((bucket) => ({
                      bucket,
                      label: bucketLabels[bucket],
                      subtotal: point[bucket],
                      items: items.filter((item) => item.bucket === bucket),
                    }))
                    .filter((group) => group.items.length > 0)
                : [];

              return (
                <Fragment key={point.age}>
                  <tr
                    className={clsx(
                      "border-t border-slate-100",
                      expandable && "cursor-pointer hover:bg-slate-50",
                      isExpanded && "bg-slate-50/70",
                    )}
                    onClick={
                      expandable
                        ? () => {
                            if (window.getSelection()?.toString()) return;
                            toggleAge(point.age);
                          }
                        : undefined
                    }
                  >
                    <th scope="row" className="py-1 pe-3 text-start font-normal">
                      {expandable ? (
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          aria-controls={detailId}
                          aria-label={t(
                            isExpanded
                              ? "whatIf.inheritable.hideBreakdown"
                              : "whatIf.inheritable.showBreakdown",
                            { age: point.age },
                          )}
                          onClick={(event) => {
                            event.stopPropagation();
                            toggleAge(point.age);
                          }}
                          className="inline-flex items-center gap-1.5 font-normal text-slate-900 hover:text-brand-700"
                        >
                          <span
                            aria-hidden="true"
                            className={clsx(
                              "inline-block text-xs text-slate-400 transition-transform",
                              isExpanded && "rotate-90 rtl:-rotate-90",
                            )}
                          >
                            <span className="inline-block rtl:rotate-180">{"\u25b8"}</span>
                          </span>
                          <span className="tabular-nums">{point.age}</span>
                        </button>
                      ) : (
                        <span className={clsx("tabular-nums", hasBreakdown && "ps-4")}>
                          {point.age}
                        </span>
                      )}
                    </th>
                    {hasLiquid && <td className="py-1 pe-3 tabular-nums">{money(point.liquidCapital)}</td>}
                    {hasLocked && <td className="py-1 pe-3 tabular-nums">{money(point.lockedCapital)}</td>}
                    {hasGuaranteed && (
                      <td className="py-1 pe-3 tabular-nums">{money(point.guaranteedAnnuity)}</td>
                    )}
                    <td className="py-1 pe-3 tabular-nums">{money(point.total)}</td>
                  </tr>
                  {isExpanded && bucketGroups.length > 0 && (
                    <tr id={detailId} className="border-t border-slate-100 bg-slate-50/80">
                      <td colSpan={headers.length} className="px-3 py-2.5">
                        <div className="flex flex-col gap-2.5 text-xs">
                          {bucketGroups.map((group) => (
                            <div key={group.bucket}>
                              <div className="flex items-baseline justify-between gap-4 font-medium text-slate-700">
                                <span>{group.label}</span>
                                <span className="tabular-nums">{money(group.subtotal)}</span>
                              </div>
                              <ul className="mt-1 flex flex-col gap-0.5 ps-3 text-slate-600">
                                {group.items.map((item) => (
                                  <li
                                    key={`${item.owner}:${item.productCategory ?? "other"}`}
                                    className="flex items-baseline justify-between gap-4"
                                  >
                                    <span>{itemLabel(item)}</span>
                                    <span className="tabular-nums">{money(item.amount)}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Each year's income before tax, the tax, and what is kept. */
export function NetIncomeTable({ years, caption }: { years: NetIncomeYear[]; caption: string }) {
  const { t } = useTranslation();
  const money = useMoney();
  return (
    <DataTable
      caption={caption}
      headers={[
        t("charts.table.age"),
        t("projections.netIncomeKept"),
        t("projections.netIncomeTax"),
        t("charts.table.gross"),
      ]}
      rows={years.map((year) => [
        year.age,
        money(year.netMonthly),
        money(year.taxMonthly),
        money(year.grossMonthly),
      ])}
    />
  );
}
