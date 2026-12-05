import clsx from "clsx";
import { useTranslation } from "react-i18next";

import type { FlexibleWhatIfAccount, HouseholdPayoutEligibility } from "../../domain";
import { useWhatIfFormat } from "./useWhatIfFormat";

const isolate = (text: string) => `\u2066${text}\u2069`;

type ChoiceKind = "drawdown" | "split" | "annuity";

const choiceOf = (pct: number): ChoiceKind => (pct <= 0 ? "drawdown" : pct >= 100 ? "annuity" : "split");

interface PayoutChoicesControlProps {
  accounts: readonly FlexibleWhatIfAccount[];
  percents: Record<string, number>;
  baseline: Record<string, number>;
  eligibility: HouseholdPayoutEligibility;
  onChange: (next: Record<string, number>) => void;
}

/**
 * Per-account annuity vs. drawdown controls for flexible accounts (investment provident funds,
 * legacy/Tikun 190 provident funds, pre-2008 managers' insurance), plus live Amendment 190
 * minimum-pension gate feedback when Tikun 190 capital is present.
 */
export function PayoutChoicesControl({
  accounts,
  percents,
  baseline,
  eligibility,
  onChange,
}: PayoutChoicesControlProps) {
  const { t } = useTranslation();
  const { money } = useWhatIfFormat();

  if (accounts.length === 0) return null;

  const setAccount = (id: string, pct: number) => {
    const clamped = Math.min(Math.max(Math.round(pct), 0), 100);
    onChange({ ...percents, [id]: clamped });
  };

  const setAll = (pct: number) => {
    const next: Record<string, number> = {};
    for (const account of accounts) next[account.id] = pct;
    onChange(next);
  };

  const formatBaseline = (pct: number) => {
    if (pct <= 0) return t("whatIf.payout.mode.drawdown");
    if (pct >= 100) return t("whatIf.payout.mode.annuity");
    return t("whatIf.payout.splitBadge", { annuity: isolate(`${pct}%`) });
  };

  const tikunMembers = eligibility.members.filter((member) => member.tikun190DrawdownBalance > 0);
  const showRolePrefix = eligibility.members.length > 1;

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 text-sm font-semibold text-slate-900">{t("whatIf.payout.title")}</legend>
      <p className="text-xs text-slate-500">{t("whatIf.payout.intro")}</p>

      {accounts.length >= 2 && (
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setAll(0)}
            className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {t("whatIf.payout.presetDrawdown")}
          </button>
          <button
            type="button"
            onClick={() => setAll(100)}
            className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {t("whatIf.payout.presetAnnuity")}
          </button>
        </div>
      )}

      <div className="flex flex-col gap-2.5">
        {accounts.map((account) => {
          const pct = percents[account.id] ?? account.baselineAnnuityPct;
          const basePct = baseline[account.id] ?? account.baselineAnnuityPct;
          const kind = choiceOf(pct);
          const categoryLabel = t(`myData.steps.pensionSavings.options.productCategory.${account.productCategory}`);
          const displayName = account.name || categoryLabel;

          return (
            <div key={account.id} className="flex flex-col gap-2 rounded-lg bg-slate-50 p-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-slate-800">{displayName}</span>
                    {account.owner === "spouse" && (
                      <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                        {t("whatIf.payout.spouseBadge")}
                      </span>
                    )}
                  </div>
                  {account.name && <p className="text-[11px] text-slate-500">{categoryLabel}</p>}
                </div>
                {account.balance > 0 && (
                  <span className="shrink-0 text-xs font-medium tabular-nums text-slate-700">
                    {isolate(money(account.balance))}
                  </span>
                )}
              </div>

              <div
                role="group"
                aria-label={t("whatIf.payout.accountGroup", { name: displayName })}
                className="grid grid-cols-3 gap-1 rounded-xl bg-slate-200/70 p-0.5"
              >
                {(["drawdown", "split", "annuity"] as const).map((option) => {
                  const active = kind === option;
                  const nextPct = option === "drawdown" ? 0 : option === "annuity" ? 100 : kind === "split" ? pct : 50;
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setAccount(account.id, nextPct)}
                      className={clsx(
                        "rounded-lg px-2 py-1 text-xs font-medium transition-colors",
                        active ? "bg-white text-brand-700 shadow-sm" : "text-slate-600 hover:text-slate-900",
                      )}
                    >
                      {option === "split" && active
                        ? t("whatIf.payout.splitBadge", { annuity: isolate(`${pct}%`) })
                        : t(`whatIf.payout.mode.${option}`)}
                    </button>
                  );
                })}
              </div>

              {kind === "split" && (
                <div className="flex flex-col gap-1 pt-0.5">
                  <input
                    type="range"
                    min={5}
                    max={95}
                    step={5}
                    value={pct}
                    aria-label={t("whatIf.payout.splitSlider", { name: displayName })}
                    onChange={(event) => setAccount(account.id, Number(event.target.value))}
                    className="h-1.5 w-full cursor-pointer accent-brand-600"
                  />
                  <p className="text-[11px] tabular-nums text-slate-600">
                    {t("whatIf.payout.splitSummary", {
                      annuity: isolate(`${pct}%`),
                      drawdown: isolate(`${100 - pct}%`),
                    })}
                  </p>
                </div>
              )}

              {pct > 0 && !account.hasAnnuityInputs && (
                <p className="text-[11px] text-amber-800">{t("whatIf.payout.missingAnnuityInputs")}</p>
              )}

              {pct !== basePct && (
                <button
                  type="button"
                  onClick={() => setAccount(account.id, basePct)}
                  className="self-start text-xs font-medium text-brand-700 hover:underline"
                >
                  {t("whatIf.slider.backToPlan", { value: formatBaseline(basePct) })}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {tikunMembers.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {tikunMembers.map((member) => {
            const ownerPrefix = showRolePrefix
              ? `${t(`whatIf.payout.member.${member.role}`)}: `
              : "";
            return (
              <div
                key={member.role}
                role="note"
                className={clsx(
                  "rounded-lg border px-2.5 py-2 text-xs",
                  member.meetsMinimumPension
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-amber-200 bg-amber-50 text-amber-950",
                )}
              >
                {ownerPrefix}
                {member.meetsMinimumPension
                  ? t("whatIf.payout.tikun190Met", {
                      projected: isolate(money(member.projectedMonthlyAnnuity)),
                      minimum: isolate(money(member.minimumPensionMonthly)),
                    })
                  : t("whatIf.payout.tikun190Blocked", {
                      projected: isolate(money(member.projectedMonthlyAnnuity)),
                      shortfall: isolate(money(member.shortfallMonthly)),
                      minimum: isolate(money(member.minimumPensionMonthly)),
                    })}
              </div>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}
