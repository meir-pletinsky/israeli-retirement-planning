import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { ModalFrame } from "../../components/ModalFrame";
import { formatNumber } from "../../i18n/formatters";
import {
  analyzeAccountDeals,
  formatYearMonth,
  type PeerTrackComparison,
  type PensionProductsFile,
  type SwitchabilityTier,
} from "../../pensionProducts";
import type { PensionAccount, ProfileData } from "../../types";

const AUM_PRESETS = [50, 100, 500, 1000] as const;

interface PensionCompareModalProps {
  account: PensionAccount | null;
  profile: ProfileData;
  pensionProducts: PensionProductsFile | null;
  minAumMillions: number;
  onChangeMinAum: (value: number) => void;
  onEditAccount: (account: PensionAccount) => void;
  onClose: () => void;
}

function tierBadgeClass(tier: SwitchabilityTier): string {
  switch (tier) {
    case "locked":
      return "bg-rose-50 text-rose-800 border-rose-200";
    case "amber":
      return "bg-amber-50 text-amber-900 border-amber-200";
    case "green":
      return "bg-emerald-50 text-emerald-900 border-emerald-200";
  }
}

function fmtPct(value: number | null, digits = 2): string {
  if (value === null) return "—";
  return `${formatNumber(value, { maximumFractionDigits: digits })}%`;
}

function fmtMoneySigned(value: number, currency: string): string {
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${currency}${formatNumber(Math.round(value))}`;
}

export function PensionCompareModal({
  account,
  profile,
  pensionProducts,
  minAumMillions,
  onChangeMinAum,
  onEditAccount,
  onClose,
}: PensionCompareModalProps) {
  const { t } = useTranslation();
  const currency = t("common.currencySymbol");

  const analysis = useMemo(
    () =>
      account && pensionProducts
        ? analyzeAccountDeals(account, profile, pensionProducts, { minAumMillions })
        : null,
    [account, profile, pensionProducts, minAumMillions],
  );

  if (!account || !pensionProducts || !analysis) return null;

  const { switchability, linked, currentMetrics, sameProviderActions, sameProviderTracks, externalPeers, peerStats } =
    analysis;

  const accountTitle =
    account.providerName ||
    (account.productCategory
      ? t(`myData.steps.pensionSavings.options.productCategory.${account.productCategory}`)
      : t("myData.steps.pensionSavings.untitledAccount"));

  return (
    <ModalFrame
      onClose={onClose}
      panelClassName="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-xl bg-white shadow-xl"
    >
      {(titleId) => (
        <>
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
            <div className="min-w-0">
              <h3 id={titleId} className="truncate text-lg font-semibold text-slate-900">
                {t("pensionProducts.compare.title", { account: accountTitle })}
              </h3>
              {linked && (
                <p className="mt-0.5 text-xs text-slate-600" dir="auto">
                  {linked.track.name} (#{linked.track.id}) · {linked.company?.name ?? ""} ·{" "}
                  {t("pensionProducts.benchmark.asOf", { month: formatYearMonth(linked.newestMonth) })}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("common.close")}
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              &#x2715;
            </button>
          </div>

          <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-6 py-4">
            {/* 1. Regulatory switchability banner */}
            <section className={`rounded-lg border p-3.5 ${tierBadgeClass(switchability.tier)}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold">
                  {t(`pensionProducts.switchability.tier.${switchability.tier}`)}
                </h4>
                {switchability.hasActiveLoan && (
                  <span className="rounded-full bg-amber-200/80 px-2.5 py-0.5 text-xs font-semibold text-amber-950">
                    {t("pensionProducts.switchability.activeLoanBadge")}
                  </span>
                )}
              </div>
              <ul className="mt-1.5 list-disc space-y-1 ps-5 text-xs leading-relaxed">
                {switchability.reasons.map((reason) => (
                  <li key={reason}>{t(`pensionProducts.switchability.reason.${reason}`)}</li>
                ))}
              </ul>
            </section>

            {/* Unlinked track nudge */}
            {!linked && (
              <section className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-700">
                <p>{t("pensionProducts.compare.unlinkedBody")}</p>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEditAccount(account);
                  }}
                  className="btn btn-sm btn-primary mt-3"
                >
                  {t("pensionProducts.compare.linkNow")}
                </button>
              </section>
            )}

            {/* Profit-sharing caveat */}
            {analysis.profitSharingFeeCaveat && (
              <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                {t("pensionProducts.crossChecks.profitSharingFeeCaveat", {
                  publishedFee: linked?.track.managementFee !== null && linked?.track.managementFee !== undefined
                    ? linked.track.managementFee.toFixed(2)
                    : "—",
                })}
              </p>
            )}

            {/* 2. Current account vs peer group snapshot */}
            {currentMetrics && (
              <section className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  {t("pensionProducts.compare.currentSnapshot")}
                </h4>
                <dl className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                  <div>
                    <dt className="text-[11px] text-slate-500">{t("pensionProducts.compare.yourAccFee")}</dt>
                    <dd className="text-sm font-semibold text-slate-900">
                      {fmtPct(account.investmentAndFees.feeFromAccumulationPercent)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">{t("pensionProducts.compare.trackAvgFee")}</dt>
                    <dd className="text-sm font-semibold text-slate-900">{fmtPct(currentMetrics.managementFee)}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">{t("pensionProducts.compare.peerMedianFee")}</dt>
                    <dd className="text-sm font-semibold text-slate-900">{fmtPct(peerStats.medianManagementFee)}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">{t("pensionProducts.benchmark.ret3y")}</dt>
                    <dd className="text-sm font-semibold text-slate-900">{fmtPct(currentMetrics.annualized3Yr, 1)}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">{t("pensionProducts.benchmark.ret5y")}</dt>
                    <dd className="text-sm font-semibold text-slate-900">{fmtPct(currentMetrics.annualized5Yr, 1)}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">{t("pensionProducts.benchmark.equityExposure")}</dt>
                    <dd className="text-sm font-semibold text-slate-900">{fmtPct(currentMetrics.stockExposurePct, 0)}</dd>
                  </div>
                </dl>
              </section>
            )}

            {/* 3. Same-provider zero-friction actions (ALWAYS shown first) */}
            {linked && (sameProviderActions.length > 0 || sameProviderTracks.length > 0) && (
              <section className="flex flex-col gap-3">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">
                    {t("pensionProducts.compare.sameProviderTitle")}
                  </h4>
                  <p className="text-xs text-slate-500">{t("pensionProducts.compare.sameProviderSubtitle")}</p>
                </div>

                {sameProviderActions.length > 0 && (
                  <ul className="flex flex-col gap-2">
                    {sameProviderActions.map((action) => (
                      <li
                        key={action.kind}
                        className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-slate-800"
                      >
                        <p className="font-semibold text-emerald-950">
                          {t(`pensionProducts.compare.action.${action.kind}`, {
                            current: action.currentFeePct.toFixed(2),
                            target: action.targetFeePct.toFixed(2),
                          })}
                        </p>
                        {action.feeImpact.extraAtRetirementIls > 0 && (
                          <p className="mt-1 text-emerald-900">
                            {t("pensionProducts.compare.impactSummary", {
                              retirement: fmtMoneySigned(action.feeImpact.extraAtRetirementIls, currency),
                              monthly: fmtMoneySigned(action.feeImpact.estimatedMonthlyDeltaIls, currency),
                              annual: fmtMoneySigned(action.feeImpact.annualFeeSavingsTodayIls, currency),
                            })}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                {sameProviderTracks.length > 0 && (
                  <PeerComparisonTable
                    title={t("pensionProducts.compare.sameProviderTracksTitle")}
                    rows={sameProviderTracks}
                    currency={currency}
                  />
                )}
              </section>
            )}

            {/* 4. External alternatives (with adjustable AUM floor) */}
            {linked && (
              <section className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">
                      {t("pensionProducts.compare.externalTitle")}
                    </h4>
                    <p className="text-xs text-slate-500">
                      {t("pensionProducts.compare.peerFilterSummary", {
                        shown: peerStats.peerCount,
                        excluded: peerStats.excludedByAumCount,
                        minAum: formatNumber(minAumMillions),
                      })}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-slate-600">{t("pensionProducts.dealFinder.minAumLabel")}</span>
                    {AUM_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => onChangeMinAum(preset)}
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          minAumMillions === preset
                            ? "bg-brand-600 text-white"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        {currency}
                        {formatNumber(preset)}M
                      </button>
                    ))}
                  </div>
                </div>

                {!switchability.allowsExternalTransfer ? (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                    {t("pensionProducts.compare.externalSuppressed")}
                  </p>
                ) : externalPeers.length === 0 ? (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                    {t("pensionProducts.compare.noExternalPeers")}
                  </p>
                ) : (
                  <PeerComparisonTable rows={externalPeers} currency={currency} />
                )}

                <p className="text-[11px] leading-relaxed text-slate-500">
                  {t("pensionProducts.compare.disclaimer")}
                </p>
              </section>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-3">
            <button
              type="button"
              onClick={() => {
                onClose();
                onEditAccount(account);
              }}
              className="btn btn-sm btn-secondary"
            >
              {t("pensionProducts.compare.editAccount")}
            </button>
            <button type="button" onClick={onClose} className="btn btn-sm btn-primary">
              {t("common.close")}
            </button>
          </div>
        </>
      )}
    </ModalFrame>
  );
}

interface PeerComparisonTableProps {
  title?: string;
  rows: readonly PeerTrackComparison[];
  currency: string;
}

function PeerComparisonTable({ title, rows, currency }: PeerComparisonTableProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-1.5">
      {title && <h5 className="text-xs font-semibold text-slate-700">{title}</h5>}
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-full divide-y divide-slate-200 text-xs">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th scope="col" className="px-3 py-2 text-start font-medium">
                {t("pensionProducts.compare.colTrack")}
              </th>
              <th scope="col" className="px-2.5 py-2 text-end font-medium">
                {t("pensionProducts.compare.colAvgFee")}
              </th>
              <th scope="col" className="px-2.5 py-2 text-end font-medium">
                {t("pensionProducts.compare.colDepFee")}
              </th>
              <th scope="col" className="px-2.5 py-2 text-end font-medium">
                {t("pensionProducts.benchmark.ret3y")}
              </th>
              <th scope="col" className="px-2.5 py-2 text-end font-medium">
                {t("pensionProducts.benchmark.ret5y")}
              </th>
              <th scope="col" className="px-2.5 py-2 text-end font-medium">
                {t("pensionProducts.benchmark.sharpe")}
              </th>
              <th scope="col" className="px-2.5 py-2 text-end font-medium">
                {t("pensionProducts.compare.colAum")}
              </th>
              <th scope="col" className="px-3 py-2 text-end font-medium">
                {t("pensionProducts.compare.colFeeImpact")}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {rows.map((peer) => (
              <tr key={`${peer.resolved.dataset}-${peer.resolved.track.id}`} className="hover:bg-slate-50/80">
                <td className="px-3 py-2">
                  <div className="font-medium text-slate-900" dir="auto">
                    {peer.resolved.track.name}
                  </div>
                  <div className="text-[11px] text-slate-500" dir="auto">
                    {peer.resolved.company?.name ?? ""} · #{peer.resolved.track.id}
                    {peer.stockExposurePct !== null
                      ? ` · ${t("pensionProducts.compare.equityShort", {
                          pct: Math.round(peer.stockExposurePct),
                        })}`
                      : ""}
                  </div>
                </td>
                <td className="px-2.5 py-2 text-end font-medium tabular-nums text-slate-900">
                  {fmtPct(peer.managementFee)}
                </td>
                <td className="px-2.5 py-2 text-end tabular-nums text-slate-600">
                  {fmtPct(peer.depositFee)}
                </td>
                <td className="px-2.5 py-2 text-end tabular-nums text-slate-900">
                  {fmtPct(peer.annualized3Yr, 1)}
                </td>
                <td className="px-2.5 py-2 text-end tabular-nums text-slate-600">
                  {fmtPct(peer.annualized5Yr, 1)}
                </td>
                <td className="px-2.5 py-2 text-end tabular-nums text-slate-600">
                  {peer.sharpeRatio !== null ? formatNumber(peer.sharpeRatio, { maximumFractionDigits: 2 }) : "—"}
                </td>
                <td className="px-2.5 py-2 text-end tabular-nums text-slate-600">
                  {peer.totalAssetsMillions !== null ? `${formatNumber(Math.round(peer.totalAssetsMillions))}M` : "—"}
                </td>
                <td className="px-3 py-2 text-end tabular-nums">
                  {peer.feeImpact ? (
                    <span
                      className={
                        peer.feeImpact.extraAtRetirementIls > 0
                          ? "font-semibold text-emerald-700"
                          : peer.feeImpact.extraAtRetirementIls < 0
                            ? "text-rose-700"
                            : "text-slate-500"
                      }
                    >
                      {fmtMoneySigned(peer.feeImpact.extraAtRetirementIls, currency)}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
