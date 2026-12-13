import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  buildAdvisorSummary,
  type AdvisorCategoryKey,
  type AdvisorSummary,
} from "../domain";
import type { PensionProductsFile } from "../pensionProducts";
import type { AccountOwner, ProfileData } from "../types";
import {
  formatAdvisorSummaryText,
  prepareAdvisorSummaryView,
  renderAdvisorSummaryPngBlob,
  triggerBlobDownload,
} from "./advisorSummaryExport";

const NS = "myData.steps.pensionSavings.advisorSummary";

interface DonutSliceInput {
  category: AdvisorCategoryKey;
  color: string;
  share: number;
}

function describeDonutArc(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number,
): string {
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  const x1 = cx + outerR * Math.cos(startAngle);
  const y1 = cy + outerR * Math.sin(startAngle);
  const x2 = cx + outerR * Math.cos(endAngle);
  const y2 = cy + outerR * Math.sin(endAngle);
  const x3 = cx + innerR * Math.cos(endAngle);
  const y3 = cy + innerR * Math.sin(endAngle);
  const x4 = cx + innerR * Math.cos(startAngle);
  const y4 = cy + innerR * Math.sin(startAngle);
  return [
    `M ${x1.toFixed(3)} ${y1.toFixed(3)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(3)} ${y2.toFixed(3)}`,
    `L ${x3.toFixed(3)} ${y3.toFixed(3)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4.toFixed(3)} ${y4.toFixed(3)}`,
    "Z",
  ].join(" ");
}

function computeDonutSegments(slices: readonly DonutSliceInput[]) {
  let angle = -Math.PI / 2;
  return slices.map((slice) => {
    const start = angle;
    const end = start + slice.share * Math.PI * 2;
    angle = end;
    return { ...slice, start, end };
  });
}

function AdvisorDonutChart({
  slices,
  centerText,
  name,
  description,
}: {
  slices: readonly DonutSliceInput[];
  centerText: string;
  name: string;
  description: string;
}) {
  const titleId = useId();
  const descId = useId();
  const size = 200;
  const cx = size / 2;
  const cy = size / 2;
  const outerR = 90;
  const innerR = 54;

  const segments = useMemo(() => computeDonutSegments(slices), [slices]);

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      className="h-48 w-48 shrink-0"
      role="img"
      aria-labelledby={`${titleId} ${descId}`}
    >
      <title id={titleId}>{name}</title>
      <desc id={descId}>{description}</desc>
      {segments.length === 1 ? (
        <circle
          cx={cx}
          cy={cy}
          r={(outerR + innerR) / 2}
          fill="none"
          stroke={segments[0].color}
          strokeWidth={outerR - innerR}
        />
      ) : (
        segments.map((segment) => (
          <path
            key={segment.category}
            d={describeDonutArc(cx, cy, outerR, innerR, segment.start, segment.end)}
            fill={segment.color}
            stroke="#ffffff"
            strokeWidth={2}
          />
        ))
      )}
      <text
        x={cx}
        y={cy}
        textAnchor="middle"
        dominantBaseline="central"
        className="fill-slate-900 text-sm font-bold"
      >
        {centerText}
      </text>
    </svg>
  );
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy below.
    }
  }
  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } finally {
    document.body.removeChild(textarea);
  }
  return ok;
}

interface AdvisorSummaryCardProps {
  profile: ProfileData;
  person: AccountOwner;
  pensionProducts?: PensionProductsFile | null;
}

/**
 * Privacy-safe visual brief designed for negotiating a quote with an independent pension advisor.
 * Never shows exact balances, provider names, policy numbers, or personal identifiers.
 */
export function AdvisorSummaryCard({
  profile,
  person,
  pensionProducts = null,
}: AdvisorSummaryCardProps) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const toggleId = useId();
  const [showApproximateTotal, setShowApproximateTotal] = useState(true);
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);

  const summary: AdvisorSummary = useMemo(
    () => buildAdvisorSummary(profile, person, { pensionProducts }),
    [profile, person, pensionProducts],
  );

  const view = useMemo(
    () =>
      prepareAdvisorSummaryView(summary, {
        showApproximateTotal,
        t,
        language: i18n.language,
      }),
    [summary, showApproximateTotal, t, i18n.language],
  );

  if (summary.statuses.total === 0) return null;

  const positiveSlices: DonutSliceInput[] = view.legendItems
    .filter((item) => item.hasPositiveBalance && item.share > 0)
    .map((item) => ({ category: item.category, color: item.color, share: item.share }));

  async function handleCopyText() {
    const text = formatAdvisorSummaryText(summary, {
      showApproximateTotal,
      t,
      language: i18n.language,
    });
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  }

  async function handleDownloadPng() {
    setExporting(true);
    try {
      const dir = i18n.dir() === "rtl" ? "rtl" : "ltr";
      const blob = await renderAdvisorSummaryPngBlob(summary, {
        showApproximateTotal,
        t,
        language: i18n.language,
        dir,
      });
      if (blob) {
        triggerBlobDownload(blob, `advisor-summary-${person}.png`);
      }
    } finally {
      setExporting(false);
    }
  }

  const centerText =
    view.approximateCenterText ?? t(`${NS}.accountCount`, { count: summary.statuses.total });

  return (
    <section aria-labelledby={headingId} className="card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="text-base font-semibold text-slate-900">
            {t(`${NS}.title`)}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">{t(`${NS}.subtitle`)}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyText}
            className="btn btn-sm btn-secondary"
          >
            {copied ? t(`${NS}.copied`) : t(`${NS}.copyText`)}
          </button>
          <button
            type="button"
            onClick={handleDownloadPng}
            disabled={exporting}
            className="btn btn-sm btn-secondary"
          >
            {t(`${NS}.downloadPng`)}
          </button>
        </div>
      </div>

      {/* General profile, portfolio counts, and optional approximate-total toggle */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
        <dl className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
          {view.generalItems.map((item) => (
            <div key={item.label} className="flex items-baseline gap-1.5">
              <dt className="font-medium text-slate-500">{item.label}:</dt>
              <dd className="font-semibold text-slate-900">{item.value}</dd>
            </div>
          ))}
          <div className="flex items-baseline gap-1.5">
            <dt className="font-medium text-slate-500">{t(`${NS}.accountsLabel`)}:</dt>
            <dd className="font-semibold text-slate-900">{view.accountsSummaryText}</dd>
          </div>
          {view.providersSummaryText && (
            <div className="flex items-baseline gap-1.5">
              <dt className="font-medium text-slate-500">{t(`${NS}.providersLabel`)}:</dt>
              <dd className="font-semibold text-slate-900">{view.providersSummaryText}</dd>
            </div>
          )}
        </dl>

        {summary.approximateTotal && (
          <label
            htmlFor={toggleId}
            className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700"
          >
            <input
              id={toggleId}
              type="checkbox"
              checked={showApproximateTotal}
              onChange={(event) => setShowApproximateTotal(event.target.checked)}
            />
            <span>{t(`${NS}.showApproximateTotal`)}</span>
          </label>
        )}
      </div>

      {/* Donut chart + category legend */}
      <div className="mt-5 flex flex-col items-center gap-6 sm:flex-row sm:items-center">
        {positiveSlices.length > 0 ? (
          <div className="flex flex-col items-center gap-2">
            <AdvisorDonutChart
              slices={positiveSlices}
              centerText={centerText}
              name={t(`${NS}.chartName`)}
              description={t(`${NS}.chartDescription`)}
            />
            {view.approximateTotalText && (
              <p className="text-sm font-semibold text-brand-800">{view.approximateTotalText}</p>
            )}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-xs text-slate-600 sm:w-48">
            {t(`${NS}.noBalancesForChart`)}
          </p>
        )}

        <div className="w-full min-w-0 flex-1">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {view.legendHeading}
          </h3>
          <ul className="mt-2.5 space-y-2">
            {view.legendItems.map((item) => (
              <li key={item.category} className="flex items-start gap-2.5 text-sm">
                <span
                  aria-hidden="true"
                  className="mt-1 h-3 w-3 shrink-0 rounded-sm"
                  style={{ backgroundColor: item.hasPositiveBalance ? item.color : "#d5cfc4" }}
                />
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-slate-900">{item.label}</span>{" "}
                  <span className="text-slate-600">({item.meta})</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Legacy & special-rights indicators */}
      <div className="mt-5 border-t border-slate-200 pt-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          {view.flagsHeading}
        </h3>
        {view.flagLabels.length > 0 ? (
          <ul className="mt-2 flex flex-wrap gap-2">
            {view.flagLabels.map((label) => (
              <li
                key={label}
                className="chip bg-amber-50 text-amber-900 ring-1 ring-amber-200"
              >
                {label}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1.5 text-xs text-slate-500">{view.noSpecialFlagsText}</p>
        )}
      </div>
    </section>
  );
}
