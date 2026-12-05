import clsx from "clsx";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import type { HouseholdPayoutEligibility } from "../domain";
import { formatNumber } from "../i18n/formatters";
import { ScenarioTitle } from "./ScenarioTag";

const isolate = (text: string) => `\u2066${text}\u2069`;

interface PayoutEligibilityCardProps {
  eligibility: HouseholdPayoutEligibility;
  hasTikun190: boolean;
  scenarioTag?: ReactNode;
}

/**
 * Concise summary on Projections showing flexible-payout account count, projected life annuities
 * against the Amendment 190 minimum-pension gate (₪5,306/month, excluding Bituach Leumi), and a
 * direct link to model annuity vs. drawdown trade-offs in What-If.
 */
export function PayoutEligibilityCard({ eligibility, hasTikun190, scenarioTag }: PayoutEligibilityCardProps) {
  const { t } = useTranslation();
  const currency = t("common.currencySymbol");

  if (eligibility.flexibleAccountCount === 0 && !hasTikun190) return null;

  const money = (amount: number) => `${currency}${formatNumber(Math.round(amount))}`;
  const showRolePrefix = eligibility.members.length > 1;
  const tikunMembers = eligibility.members.filter((member) => member.tikun190DrawdownBalance > 0);

  return (
    <section aria-labelledby="payout-eligibility-title" className="card flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <ScenarioTitle id="payout-eligibility-title" tag={scenarioTag}>
            {t("projections.payoutOptions.title")}
          </ScenarioTitle>
          <p className="mt-1 text-xs text-slate-500">
            {t("projections.payoutOptions.subtitle", { count: eligibility.flexibleAccountCount })}
          </p>
        </div>
        {eligibility.flexibleAccountCount > 0 && (
          <Link
            to="/what-if"
            className="text-xs font-medium text-brand-700 hover:underline"
          >
            {t("projections.payoutOptions.tryWhatIf")}
          </Link>
        )}
      </div>

      {tikunMembers.length > 0 && (
        <div className="flex flex-col gap-2">
          {tikunMembers.map((member) => {
            const prefix = showRolePrefix ? `${t(`whatIf.payout.member.${member.role}`)}: ` : "";
            return (
              <div
                key={member.role}
                role="note"
                className={clsx(
                  "rounded-lg border px-3 py-2 text-xs",
                  member.meetsMinimumPension
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-amber-200 bg-amber-50 text-amber-950",
                )}
              >
                <p className="font-medium">
                  {prefix}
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
                </p>
                <p className="mt-0.5 text-[11px] opacity-85">{t("projections.payoutOptions.tikun190Note")}</p>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
