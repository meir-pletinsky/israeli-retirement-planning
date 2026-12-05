import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { formatNumber } from "../../i18n/formatters";
import {
  analyzeAccountDeals,
  assessSwitchability,
  formatYearMonth,
  isOldPensionAccount,
  resolveTrackByRef,
  runPortfolioCrossChecks,
  type PensionProductsFile,
  type SwitchabilityTier,
} from "../../pensionProducts";
import type { ImportedReport, PensionAccount, ProfileData } from "../../types";

const AUM_PRESETS = [50, 100, 500, 1000] as const;

interface PensionDealFinderPanelProps {
  profile: ProfileData;
  accounts: readonly PensionAccount[];
  reports: readonly ImportedReport[];
  pensionProducts: PensionProductsFile | null;
  minAumMillions: number;
  onChangeMinAum: (value: number) => void;
  onCompare: (account: PensionAccount) => void;
  onEdit: (account: PensionAccount) => void;
}

function tierChipClass(tier: SwitchabilityTier): string {
  switch (tier) {
    case "locked":
      return "bg-rose-50 text-rose-800 ring-1 ring-rose-200";
    case "amber":
      return "bg-amber-50 text-amber-800 ring-1 ring-amber-200";
    case "green":
      return "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200";
  }
}

export function PensionDealFinderPanel({
  profile,
  accounts,
  reports,
  pensionProducts,
  minAumMillions,
  onChangeMinAum,
  onCompare,
  onEdit,
}: PensionDealFinderPanelProps) {
  const { t } = useTranslation();
  const currency = t("common.currencySymbol");

  const reportDatesById = useMemo(
    () => new Map(reports.map((report) => [report.id, report.reportDate ?? null])),
    [reports],
  );

  const accountById = useMemo(
    () => new Map(accounts.map((account) => [account.id, account])),
    [accounts],
  );

  const findings = useMemo(
    () =>
      pensionProducts
        ? runPortfolioCrossChecks(accounts, pensionProducts, { reportDatesById })
        : [],
    [accounts, pensionProducts, reportDatesById],
  );

  const dealSummaries = useMemo(() => {
    if (!pensionProducts) return [];
    return accounts.map((account) => {
      const switchability = assessSwitchability(account);
      const linked = account.pensionProductRef
        ? resolveTrackByRef(pensionProducts, account.pensionProductRef)
        : null;
      const analysis = linked
        ? analyzeAccountDeals(account, profile, pensionProducts, { minAumMillions, maxExternalPeers: 5 })
        : null;

      let bestSavingsIls = 0;
      if (analysis) {
        for (const action of analysis.sameProviderActions) {
          if (action.feeImpact.extraAtRetirementIls > bestSavingsIls) {
            bestSavingsIls = action.feeImpact.extraAtRetirementIls;
          }
        }
        if (switchability.allowsExternalTransfer) {
          for (const peer of analysis.externalPeers) {
            if ((peer.feeImpact?.extraAtRetirementIls ?? 0) > bestSavingsIls) {
              bestSavingsIls = peer.feeImpact!.extraAtRetirementIls;
            }
          }
        }
      }

      return { account, switchability, linked, bestSavingsIls };
    });
  }, [accounts, profile, pensionProducts, minAumMillions]);

  if (!pensionProducts || accounts.length === 0) return null;

  const accountLabel = (account: PensionAccount) =>
    account.providerName ||
    (account.productCategory
      ? t(`myData.steps.pensionSavings.options.productCategory.${account.productCategory}`)
      : t("myData.steps.pensionSavings.untitledAccount"));

  const newestMonth = Math.max(
    pensionProducts.datasets.gemelNet.newestMonth,
    pensionProducts.datasets.pensiaNet.newestMonth,
    pensionProducts.datasets.bituachNet.newestMonth,
  );

  const unlinkedCount = accounts.filter(
    (account) => !account.pensionProductRef && !isOldPensionAccount(account),
  ).length;

  return (
    <section
      id="pension-deal-finder"
      aria-labelledby="pension-deal-finder-title"
      className="card flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="pension-deal-finder-title" className="text-base font-semibold text-slate-900">
            {t("pensionProducts.dealFinder.title")}
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            {t("pensionProducts.dealFinder.subtitle", { month: formatYearMonth(newestMonth) })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <label htmlFor="deal-finder-min-aum" className="text-xs font-medium text-slate-600">
            {t("pensionProducts.dealFinder.minAumLabel")}
          </label>
          <div className="flex flex-wrap items-center gap-1">
            {AUM_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onChangeMinAum(preset)}
                className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                  minAumMillions === preset
                    ? "bg-brand-600 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {currency}
                {formatNumber(preset)}M
              </button>
            ))}
            <input
              id="deal-finder-min-aum"
              type="number"
              min={0}
              step={50}
              value={minAumMillions}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                onChangeMinAum(Number.isFinite(parsed) && parsed >= 0 ? parsed : 0);
              }}
              aria-label={t("pensionProducts.dealFinder.minAumInputLabel")}
              className="w-20 rounded-md border border-slate-300 px-2 py-0.5 text-xs tabular-nums text-slate-800"
            />
          </div>
        </div>
      </div>

      {/* Cross-Checks */}
      {findings.length > 0 && (
        <div className="flex flex-col gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            {t("pensionProducts.crossChecks.title", { count: findings.length })}
          </h4>
          <ul className="flex flex-col gap-2">
            {findings.map((finding) => {
              const targetAccount = accountById.get(finding.accountId);
              const isWarning = finding.severity === "warning";
              return (
                <li
                  key={finding.id}
                  className={`flex flex-wrap items-start justify-between gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                    isWarning
                      ? "border-amber-200 bg-amber-50/70 text-amber-950"
                      : "border-slate-200 bg-slate-50 text-slate-700"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    {targetAccount && (
                      <span className="font-semibold text-slate-900">{accountLabel(targetAccount)}: </span>
                    )}
                    <span>{t(`pensionProducts.crossChecks.${finding.kind}`, finding.params)}</span>
                  </div>
                  {targetAccount && (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onCompare(targetAccount)}
                        className="rounded-md px-2 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-100/70"
                      >
                        {t("pensionProducts.dealFinder.compareAction")}
                      </button>
                      <button
                        type="button"
                        onClick={() => onEdit(targetAccount)}
                        className="rounded-md px-2 py-0.5 text-xs font-medium text-slate-600 hover:bg-slate-200/70"
                      >
                        {t("common.edit")}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Per-account Deal Finder summary */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            {t("pensionProducts.dealFinder.accountsHeading")}
          </h4>
          {unlinkedCount > 0 && (
            <span className="text-xs text-slate-500">
              {t("pensionProducts.dealFinder.unlinkedHint", { count: unlinkedCount })}
            </span>
          )}
        </div>

        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {dealSummaries.map(({ account, switchability, linked, bestSavingsIls }) => {
            const oldFund = isOldPensionAccount(account);
            const userAcc = account.investmentAndFees.feeFromAccumulationPercent;
            return (
              <li
                key={account.id}
                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-900">{accountLabel(account)}</span>
                    <span className={`chip ${tierChipClass(switchability.tier)}`}>
                      {t(`pensionProducts.switchability.short.${switchability.tier}`)}
                    </span>
                    {switchability.hasActiveLoan && (
                      <span className="chip bg-amber-100 text-amber-900 ring-1 ring-amber-300">
                        {t("pensionProducts.switchability.activeLoanShort")}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-slate-500" dir="auto">
                    {oldFund
                      ? t("pensionProducts.picker.oldPensionDisabled")
                      : linked
                        ? `${linked.track.name} (#${linked.track.id})${
                            userAcc !== null && linked.track.managementFee !== null
                              ? ` · ${t("pensionProducts.dealFinder.feePair", {
                                  yours: userAcc.toFixed(2),
                                  avg: linked.track.managementFee.toFixed(2),
                                })}`
                              : ""
                          }`
                        : t("pensionProducts.dealFinder.notLinkedRow")}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  {bestSavingsIls > 500 && (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-800 ring-1 ring-emerald-200">
                      {t("pensionProducts.dealFinder.potentialGain", {
                        amount: `${currency}${formatNumber(bestSavingsIls)}`,
                      })}
                    </span>
                  )}
                  {!oldFund && (
                    linked ? (
                      <button
                        type="button"
                        onClick={() => onCompare(account)}
                        className="btn btn-sm btn-secondary text-brand-800"
                      >
                        {t("pensionProducts.dealFinder.compareAction")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onEdit(account)}
                        className="btn btn-sm btn-ghost text-brand-700 hover:bg-brand-50"
                      >
                        {t("pensionProducts.dealFinder.linkAction")}
                      </button>
                    )
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
