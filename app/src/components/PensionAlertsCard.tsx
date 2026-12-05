import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import type { CrossCheckFinding } from "../pensionProducts";
import type { PensionAccount } from "../types";

const MAX_DASHBOARD_ALERTS = 4;

interface PensionAlertsCardProps {
  findings: readonly CrossCheckFinding[];
  accounts: readonly PensionAccount[];
}

/**
 * Compact Dashboard callout surfacing warning-level pension cross-check findings
 * (e.g. expiring fee discounts, above-average management fees, actuarial deficits)
 * and linking straight to the embedded Deal Finder in My Data → Pension & Savings.
 */
export function PensionAlertsCard({ findings, accounts }: PensionAlertsCardProps) {
  const { t } = useTranslation();

  const warnings = findings.filter((finding) => finding.severity === "warning");
  if (warnings.length === 0) return null;

  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const accountLabel = (account: PensionAccount) =>
    account.providerName ||
    (account.productCategory
      ? t(`myData.steps.pensionSavings.options.productCategory.${account.productCategory}`)
      : t("myData.steps.pensionSavings.untitledAccount"));

  const shown = warnings.slice(0, MAX_DASHBOARD_ALERTS);
  const remaining = warnings.length - shown.length;

  return (
    <section
      aria-labelledby="pension-alerts-title"
      className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 id="pension-alerts-title" className="text-base font-semibold text-slate-900">
            {t("pensionProducts.dashboardAlerts.title")}
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            {t("pensionProducts.dashboardAlerts.intro")}
          </p>
        </div>
        <Link
          to="/my-data/pension-savings#pension-deal-finder"
          className="shrink-0 text-xs font-medium text-brand-700 hover:underline"
        >
          {t("pensionProducts.dashboardAlerts.openLink")}
        </Link>
      </div>

      <ul className="mt-3 flex flex-col gap-1.5">
        {shown.map((finding) => {
          const account = accountById.get(finding.accountId);
          return (
            <li key={finding.id} className="text-sm text-slate-700">
              {account && (
                <span className="font-semibold text-slate-900">{accountLabel(account)}: </span>
              )}
              <span>{t(`pensionProducts.crossChecks.${finding.kind}`, finding.params)}</span>
            </li>
          );
        })}
      </ul>

      {remaining > 0 && (
        <p className="mt-2 text-xs text-slate-500">
          {t("pensionProducts.dashboardAlerts.moreCount", { count: remaining })}
        </p>
      )}
    </section>
  );
}
