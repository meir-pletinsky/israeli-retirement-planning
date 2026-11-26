import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  type TooltipContentProps,
  XAxis,
  YAxis,
} from "recharts";

import type { InheritableBucket, InheritablePensionPoint } from "../../domain";
import { formatNumber } from "../../i18n/formatters";
import { chartA11y } from "./chartA11y";
import { ageAxis, moneyAxis } from "./chartAxes";
import { CHART_COLORS } from "./chartPalette";
import { useChartTexts, useInheritableItemLabel } from "./useChartTexts";

export interface InheritablePensionChartLabels {
  total: string;
  liquidCapital: string;
  lockedCapital: string;
  guaranteedAnnuity: string;
}

interface InheritableChartRow extends InheritablePensionPoint {
  baselineTotal?: number;
}

interface InheritablePensionChartProps {
  /** The chart's accessible name. */
  name: string;
  /** What the chart shows in a sentence, for screen readers. */
  description: string;
  data: InheritablePensionPoint[];
  currencySymbol: string;
  labels: InheritablePensionChartLabels;
  /** Primary user's age when drawing starts; shown as a vertical marker when inside the chart. */
  drawdownStartAge?: number;
  drawdownLabel?: string;
  /** Earliest deferred annuity start age after drawdown starts, if any. */
  pensionStartAge?: number | null;
  pensionStartLabel?: string;
  /** Dashed comparison line for the saved plan when a What-If draft differs. */
  baseline?: { data: InheritablePensionPoint[]; label: string };
  /** True for couples so tooltip breakdown rows distinguish You vs Your spouse. */
  isCouple?: boolean;
}

/** Lightweight area/line chart of estimated inheritable pension balance by age. */
export function InheritablePensionChart({
  name,
  description,
  data,
  currencySymbol,
  labels,
  drawdownStartAge,
  drawdownLabel,
  pensionStartAge,
  pensionStartLabel,
  baseline,
  isCouple = false,
}: InheritablePensionChartProps) {
  const texts = useChartTexts();
  const baselineByAge = baseline
    ? new Map(baseline.data.map((point) => [point.age, point.total]))
    : null;
  const rows: InheritableChartRow[] = data.map((point) => {
    const baselineTotal = baselineByAge?.get(point.age);
    return baselineTotal === undefined ? point : { ...point, baselineTotal };
  });

  const firstAge = data[0]?.age;
  const lastAge = data[data.length - 1]?.age;
  const showDrawdownMarker =
    drawdownStartAge !== undefined &&
    firstAge !== undefined &&
    lastAge !== undefined &&
    drawdownStartAge > firstAge &&
    drawdownStartAge < lastAge;
  const showPensionMarker =
    pensionStartAge != null &&
    firstAge !== undefined &&
    lastAge !== undefined &&
    pensionStartAge > firstAge &&
    pensionStartAge < lastAge &&
    pensionStartAge !== drawdownStartAge;

  return (
    <div>
      <ResponsiveContainer width="100%" height={240}>
        <ComposedChart
          data={rows}
          margin={{ top: 20, right: 8, left: 8, bottom: 0 }}
          {...chartA11y(name, description)}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
          <XAxis {...ageAxis(texts.ageAxis)} />
          <YAxis
            {...moneyAxis(texts.balanceAxis, currencySymbol)}
            domain={[0, (max: number) => Math.max(max, 1000)]}
          />
          <Tooltip
            content={(props: TooltipContentProps) => (
              <InheritablePensionTooltip
                active={props.active}
                payload={props.payload}
                label={props.label}
                currencySymbol={currencySymbol}
                labels={labels}
                baselineLabel={baseline?.label}
                isCouple={isCouple}
              />
            )}
          />
          {showDrawdownMarker && (
            <ReferenceLine
              x={drawdownStartAge}
              stroke={CHART_COLORS.marker}
              strokeDasharray="4 4"
              label={
                drawdownLabel
                  ? {
                      value: drawdownLabel,
                      position: "top",
                      fontSize: 11,
                      fontWeight: 600,
                      fill: CHART_COLORS.marker,
                    }
                  : undefined
              }
            />
          )}
          {showPensionMarker && (
            <ReferenceLine
              x={pensionStartAge}
              stroke={CHART_COLORS.muted}
              strokeDasharray="2 4"
              label={
                pensionStartLabel
                  ? {
                      value: pensionStartLabel,
                      position: "top",
                      fontSize: 11,
                      fill: CHART_COLORS.muted,
                    }
                  : undefined
              }
            />
          )}
          <Area
            type="monotone"
            dataKey="total"
            name={labels.total}
            stroke={CHART_COLORS.total}
            strokeWidth={2}
            fill={CHART_COLORS.total}
            fillOpacity={0.07}
            dot={false}
          />
          {baseline && (
            <Line
              type="monotone"
              dataKey="baselineTotal"
              name={baseline.label}
              stroke={CHART_COLORS.muted}
              strokeWidth={1.75}
              strokeDasharray="5 4"
              dot={false}
              connectNulls={false}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
      {baseline && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <svg aria-hidden="true" width={18} height={10} className="shrink-0">
              <line x1={0} y1={5} x2={18} y2={5} stroke={CHART_COLORS.total} strokeWidth={2} />
            </svg>
            {labels.total}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg aria-hidden="true" width={18} height={10} className="shrink-0">
              <line
                x1={0}
                y1={5}
                x2={18}
                y2={5}
                stroke={CHART_COLORS.muted}
                strokeWidth={1.75}
                strokeDasharray="4 3"
              />
            </svg>
            {baseline.label}
          </span>
        </div>
      )}
    </div>
  );
}

interface InheritablePensionTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: unknown }>;
  label?: unknown;
  currencySymbol: string;
  labels: InheritablePensionChartLabels;
  baselineLabel?: string;
  isCouple?: boolean;
}

/** Age, bucket + account-type breakdown (only non-zero parts), total, and saved-plan comparison. */
export function InheritablePensionTooltip({
  active,
  payload,
  label,
  currencySymbol,
  labels,
  baselineLabel,
  isCouple = false,
}: InheritablePensionTooltipProps) {
  const texts = useChartTexts();
  const itemLabel = useInheritableItemLabel(isCouple);
  const point = payload?.[0]?.payload as InheritableChartRow | undefined;
  if (!active || !point) return null;
  const money = (value: number) => `${currencySymbol}${formatNumber(Math.round(value))}`;
  const breakdown = point.breakdown ?? [];
  const parts: Array<{ key: InheritableBucket; label: string; value: number }> = (
    [
      { key: "liquidCapital", label: labels.liquidCapital, value: point.liquidCapital },
      { key: "lockedCapital", label: labels.lockedCapital, value: point.lockedCapital },
      { key: "guaranteedAnnuity", label: labels.guaranteedAnnuity, value: point.guaranteedAnnuity },
    ] as const
  ).filter((part) => part.value > 0);

  return (
    <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow-sm">
      <p className="mb-1 font-medium text-slate-800">{texts.ageHeading(label)}</p>
      {parts.length > 0 && (
        <ul className="mb-1 flex flex-col gap-1 border-b border-slate-100 pb-1.5 text-slate-600">
          {parts.map((part) => {
            const items = breakdown.filter((item) => item.bucket === part.key);
            return (
              <li key={part.key}>
                <div className="flex text-slate-700">
                  <span>{part.label}</span>
                  <span className="ms-auto ps-3 tabular-nums">{money(part.value)}</span>
                </div>
                {items.length > 0 && (
                  <ul className="mt-0.5 flex flex-col gap-0.5 ps-2.5 text-[11px] text-slate-500">
                    {items.map((item) => (
                      <li
                        key={`${item.owner}:${item.productCategory ?? "other"}`}
                        className="flex"
                      >
                        <span>{itemLabel(item)}</span>
                        <span className="ms-auto ps-3 tabular-nums">{money(item.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="flex font-medium text-slate-900">
        <span>{labels.total}</span>
        <span className="ms-auto ps-3 tabular-nums">{money(point.total)}</span>
      </p>
      {baselineLabel && point.baselineTotal !== undefined && (
        <p className="mt-0.5 flex text-slate-500">
          <span>{baselineLabel}</span>
          <span className="ms-auto ps-3 tabular-nums">{money(point.baselineTotal)}</span>
        </p>
      )}
    </div>
  );
}
