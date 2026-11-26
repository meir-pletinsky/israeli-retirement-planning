import clsx from "clsx";
import { useTranslation } from "react-i18next";

import {
  inheritableAtAge,
  type InheritableMilestone,
  type InheritablePensionProjection,
  type WhatIfBasis,
} from "../../domain";
import { ChartFrame } from "../charts/ChartFrame";
import { InheritablePensionTable } from "../charts/ChartTables";
import { useChartTakeaways } from "../charts/chartTakeaways";
import { InheritablePensionChart } from "../charts/InheritablePensionChart";
import { useWhatIfFormat } from "./useWhatIfFormat";

const isolate = (text: string) => `\u2066${text}\u2069`;

type Tone = "better" | "worse" | "same";

const toneOf = (change: number): Tone => (change > 0 ? "better" : change < 0 ? "worse" : "same");

const TONE_CLASS: Record<Tone, string> = {
  better: "text-emerald-700",
  worse: "text-amber-700",
  same: "text-slate-500",
};

interface MilestoneStatProps {
  label: string;
  value: string;
  change: { text: string; tone: Tone } | null;
}

function MilestoneStat({ label, value, change }: MilestoneStatProps) {
  const { t } = useTranslation();
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2.5">
      <dt className="text-xs text-slate-600">{label}</dt>
      <dd className="mt-0.5">
        <span className="block text-lg font-semibold tabular-nums text-slate-900">{value}</span>
        {change && (
          <span className={clsx("block text-xs font-medium tabular-nums", TONE_CLASS[change.tone])}>
            {t("whatIf.stat.vsPlan", { change: isolate(change.text) })}
          </span>
        )}
      </dd>
    </div>
  );
}

interface WhatIfInheritableProps {
  draft: InheritablePensionProjection;
  /** Null when the saved plan lacks the active basis (e.g. no planned spending saved). */
  plan: InheritablePensionProjection | null;
  changed: boolean;
  basis: WhatIfBasis;
  currencySymbol: string;
}

/**
 * Lightweight What-If section estimating how inheritable pension savings evolve by age under
 * bridge withdrawals, age-based liquidity, and annuity conversion (excluding non-pension assets).
 */
export function WhatIfInheritable({
  draft,
  plan,
  changed,
  basis,
  currencySymbol,
}: WhatIfInheritableProps) {
  const { t } = useTranslation();
  const { money, signedMoney } = useWhatIfFormat();
  const takeaways = useChartTakeaways();

  const title = t("whatIf.inheritable.title");
  const takeaway = takeaways.inheritable(draft);

  const diff = (now: number, before: number | null) =>
    changed && before !== null
      ? { text: signedMoney(now - before), tone: toneOf(Math.round(now) - Math.round(before)) }
      : null;

  const milestoneLabel = (milestone: InheritableMilestone) =>
    t(`whatIf.inheritable.milestone.${milestone.kind}`, { age: isolate(String(milestone.age)) });

  const { atRetirement, checkpoint, atHorizon } = draft.milestones;
  const stats: Array<{ key: string; label: string; value: number; planValue: number | null }> = [
    {
      key: "retirement",
      label: milestoneLabel(atRetirement),
      value: atRetirement.total,
      planValue: plan ? plan.milestones.atRetirement.total : null,
    },
    ...(checkpoint
      ? [
          {
            key: "checkpoint",
            label: milestoneLabel(checkpoint),
            value: checkpoint.total,
            planValue: plan ? inheritableAtAge(plan.points, checkpoint.age) : null,
          },
        ]
      : []),
    ...(atHorizon.age !== atRetirement.age
      ? [
          {
            key: "horizon",
            label: milestoneLabel(atHorizon),
            value: atHorizon.total,
            planValue: plan ? plan.milestones.atHorizon.total : null,
          },
        ]
      : []),
  ];

  return (
    <section aria-labelledby="whatif-inheritable-title" className="card">
      <h3 id="whatif-inheritable-title" className="text-base font-semibold text-slate-900">
        {title}
      </h3>
      <p className="mt-1.5 text-xs text-slate-500">
        {t(
          basis === "planned"
            ? "whatIf.inheritable.notePlanned"
            : "whatIf.inheritable.noteSustainable",
        )}
      </p>

      <dl
        className={clsx(
          "my-3 grid grid-cols-1 gap-2",
          stats.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2",
        )}
      >
        {stats.map((stat) => (
          <MilestoneStat
            key={stat.key}
            label={stat.label}
            value={isolate(money(stat.value))}
            change={diff(stat.value, stat.planValue)}
          />
        ))}
      </dl>

      <ChartFrame
        takeaway={takeaway}
        table={
          <InheritablePensionTable
            points={draft.points}
            caption={title}
            isCouple={draft.isCouple}
          />
        }
      >
        <InheritablePensionChart
          name={title}
          description={takeaway ?? title}
          data={draft.points}
          currencySymbol={currencySymbol}
          isCouple={draft.isCouple}
          drawdownStartAge={draft.drawdownStartAge}
          drawdownLabel={t("whatIf.inheritable.marker.retirement")}
          pensionStartAge={draft.pensionStartAge}
          pensionStartLabel={t("whatIf.inheritable.marker.pensionStart")}
          labels={{
            total: t("charts.table.inheritableTotal"),
            liquidCapital: t("charts.table.inheritableLiquid"),
            lockedCapital: t("charts.table.inheritableLocked"),
            guaranteedAnnuity: t("charts.table.inheritableGuaranteed"),
          }}
          baseline={
            changed && plan
              ? { data: plan.points, label: t("whatIf.chart.baseline") }
              : undefined
          }
        />
      </ChartFrame>

      <details className="mt-3 text-sm text-slate-700">
        <summary className="cursor-pointer text-xs font-medium text-brand-700">
          {draft.annuityDropAge !== null
            ? t("whatIf.inheritable.howItWorksDrop", {
                age: isolate(String(draft.annuityDropAge)),
              })
            : t("whatIf.inheritable.howItWorksTitle")}
        </summary>
        <ul className="mt-2 list-disc space-y-1.5 ps-5 text-xs leading-relaxed text-slate-600">
          <li>{t("whatIf.inheritable.howItWorksAnnuity")}</li>
          <li>{t("whatIf.inheritable.howItWorksBuckets")}</li>
          <li>{t("whatIf.inheritable.howItWorksGuaranteed")}</li>
        </ul>
      </details>
    </section>
  );
}
