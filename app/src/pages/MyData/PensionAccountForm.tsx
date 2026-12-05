import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { CheckboxField } from "../../components/fields/CheckboxField";
import { CollapsibleSection } from "../../components/CollapsibleSection";
import { DateField } from "../../components/fields/DateField";
import { NumberField } from "../../components/fields/NumberField";
import { PensionTrackPicker } from "../../components/PensionTrackPicker";
import { SelectField } from "../../components/fields/SelectField";
import { TextField } from "../../components/fields/TextField";
import { isFlexiblePayoutAccount, resolveAccountPayoutPlan } from "../../domain";
import {
  annualizedReturn,
  exposurePercent,
  formatYearMonth,
  isOldPensionAccount,
  resolveTrackByRef,
  usesProfitSharingFeeModel,
  type PensionProductsFile,
  type PensiaNetTrack,
  type ResolvedTrack,
} from "../../pensionProducts";
import { CONVERSION_FACTOR_MAX, CONVERSION_FACTOR_MIN, INHERITABLE_MODES, PAYOUT_MODES } from "../../types";
import type {
  AccountOwner,
  AccountStatus,
  AnnuityTaxType,
  GuaranteedPaymentMonths,
  InheritableMode,
  LegacyPolicyModel,
  PayoutMode,
  PensionAccount,
  ProductCategory,
} from "../../types";
import { formatNumber } from "../../i18n/formatters";

const ACCOUNT_OWNERS: AccountOwner[] = ["self", "spouse"];

const PRODUCT_CATEGORIES: ProductCategory[] = [
  "comprehensivePension",
  "generalPension",
  "managersInsurance",
  "providentFund",
  "investmentProvidentFund",
  "studyFund",
  "iraProvidentFund",
  "financialSavingsPolicy",
];
const LEGACY_POLICY_MODELS: LegacyPolicyModel[] = [
  "none",
  "adif",
  "meitav",
  "profitSharing1992",
  "budgetary",
  "oldPensionFund",
];
const ACCOUNT_STATUSES: AccountStatus[] = [
  "activeContributing",
  "paidUpFrozen",
  "payingAnnuity",
];
const ANNUITY_TAX_TYPES: AnnuityTaxType[] = [
  "recognizedAnnuity",
  "qualifyingAnnuity",
];
const GUARANTEED_MONTHS: GuaranteedPaymentMonths[] = [0, 60, 120, 180, 240];

interface PensionAccountFormProps {
  account: PensionAccount;
  onChange: (patch: Partial<PensionAccount>) => void;
  /** Lets the user say whose account it is; only meaningful for a married user. */
  showOwner?: boolean;
  /** Cached CMA pension products catalogue for track linking & benchmarks. */
  pensionProducts?: PensionProductsFile | null;
}

export function PensionAccountForm({
  account,
  onChange,
  showOwner = false,
  pensionProducts = null,
}: PensionAccountFormProps) {
  const { t } = useTranslation();
  const currency = t("common.currencySymbol");
  const f = (key: string) => t(`myData.steps.pensionSavings.fields.${key}`);
  const opt = (group: string, value: string | number) =>
    t(`myData.steps.pensionSavings.options.${group}.${value}`);

  const { balanceBreakdown, annuityParameters, insuranceCoverages, investmentAndFees, contributions } =
    account;
  const inheritable = account.inheritable ?? { mode: "auto" as InheritableMode, amount: null };
  const payoutPlan = account.payoutPlan ?? { mode: "default" as PayoutMode, annuityPercent: null };
  const isFlexible = isFlexiblePayoutAccount(account);
  const resolvedPayout = resolveAccountPayoutPlan(account);
  const isSavingsPolicy = account.productCategory === "financialSavingsPolicy";
  const isOldPension = isOldPensionAccount(account);
  const linkedTrack = useMemo(
    () => (pensionProducts && account.pensionProductRef ? resolveTrackByRef(pensionProducts, account.pensionProductRef) : null),
    [pensionProducts, account.pensionProductRef],
  );
  const profitSharingCaveat = linkedTrack ? usesProfitSharingFeeModel(account, linkedTrack) : false;

  function handleTrackPick(resolved: ResolvedTrack | null) {
    if (!resolved) {
      onChange({ pensionProductRef: null });
      return;
    }
    const patch: Partial<PensionAccount> = { pensionProductRef: resolved.ref };
    if (!account.providerName.trim() && resolved.company?.name) {
      patch.providerName = resolved.company.name;
    }
    if (!investmentAndFees.investmentTrackName.trim()) {
      patch.investmentAndFees = {
        ...investmentAndFees,
        investmentTrackName: resolved.track.name,
      };
    }
    onChange(patch);
  }

  function applyPublishedAverageFees() {
    if (!linkedTrack) return;
    onChange({
      investmentAndFees: {
        ...investmentAndFees,
        feeFromAccumulationPercent:
          linkedTrack.track.managementFee !== null
            ? linkedTrack.track.managementFee
            : investmentAndFees.feeFromAccumulationPercent,
        feeFromDepositPercent:
          linkedTrack.track.depositFee !== null
            ? linkedTrack.track.depositFee
            : investmentAndFees.feeFromDepositPercent,
      },
    });
  }
  const providerSuggestions = t("myData.steps.pensionSavings.providerSuggestions", {
    returnObjects: true,
  }) as string[];
  // The dates only decide when a study fund unlocks.
  const datesImportance = account.productCategory === "studyFund" ? "recommended" : "reference";
  const hasAnnuityInput =
    (annuityParameters.estimatedMonthlyAnnuity ?? 0) > 0 || (annuityParameters.conversionFactor ?? 0) > 0;
  const annuitizes =
    hasAnnuityInput &&
    (account.productCategory === "comprehensivePension" ||
      account.productCategory === "generalPension" ||
      account.productCategory === "managersInsurance" ||
      resolvedPayout.annuityShare > 0);
  const hasGuaranteedMonths = (annuityParameters.guaranteedPaymentMonths ?? 0) > 0;
  const balance = account.totalAccumulatedBalance ?? 0;

  const inheritableHelper = (() => {
    switch (inheritable.mode) {
      case "auto":
        if (account.legacyPolicyModel === "budgetary") return f("inheritableAutoBudgetary");
        if (annuitizes) {
          return f(hasGuaranteedMonths ? "inheritableAutoAnnuityGuaranteed" : "inheritableAutoAnnuity");
        }
        return f("inheritableAutoCapital");
      case "full":
        return f("inheritableHelperFull");
      case "none":
        return f("inheritableHelperNone");
      case "partial":
        return null;
    }
  })();

  const partialHelper = (() => {
    const amount = inheritable.amount;
    if (amount !== null && amount > 0 && balance > 0) {
      if (amount > balance) return f("inheritablePartialCapped");
      const pct = formatNumber((amount / balance) * 100, { maximumFractionDigits: 1 });
      return t("myData.steps.pensionSavings.fields.inheritablePartialShare", {
        share: `\u2066${pct}%\u2069`,
      });
    }
    return f("inheritablePartialHelper");
  })();

  return (
    <div className="flex flex-col gap-4">
      {showOwner && (
        <SelectField
          label={f("owner")}
          value={account.owner}
          onChange={(v) => onChange({ owner: v as AccountOwner })}
          options={ACCOUNT_OWNERS.map((v) => ({
            value: v,
            label: opt("owner", v),
          }))}
        />
      )}
      <TextField
        label={f("providerName")}
        importance="reference"
        value={account.providerName}
        onChange={(providerName) => onChange({ providerName })}
        suggestions={providerSuggestions}
        suggestionsId="pension-provider-suggestions"
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          label={f("policyNumber")}
          importance="reference"
          helperText={f("policyNumberHelper")}
          value={account.policyNumber}
          onChange={(policyNumber) => onChange({ policyNumber })}
        />
        <TextField
          label={f("fundId")}
          importance="reference"
          helperText={f("fundIdHelper")}
          value={account.fundId}
          onChange={(fundId) => onChange({ fundId })}
        />
      </div>
      <SelectField
        label={f("productCategory")}
        importance="recommended"
        value={account.productCategory}
        onChange={(v) => onChange({ productCategory: v as ProductCategory })}
        options={PRODUCT_CATEGORIES.map((v) => ({
          value: v,
          label: opt("productCategory", v),
        }))}
      />
      <SelectField
        label={f("accountStatus")}
        importance="recommended"
        value={account.accountStatus}
        onChange={(v) => onChange({ accountStatus: v as AccountStatus })}
        options={ACCOUNT_STATUSES.map((v) => ({
          value: v,
          label: opt("accountStatus", v),
        }))}
      />
      {isFlexible && (
        <div className="flex flex-col gap-2">
          <SelectField
            label={f("payoutMode")}
            importance="recommended"
            value={payoutPlan.mode}
            onChange={(v) => {
              const mode = v as PayoutMode;
              const nextAnnuityPercent = mode === "partial" ? (payoutPlan.annuityPercent ?? 50) : null;
              const patch: Partial<PensionAccount> = {
                payoutPlan: { mode, annuityPercent: nextAnnuityPercent },
              };
              if (account.productCategory === "investmentProvidentFund") {
                patch.lifeAnnuityFrom60 = mode === "annuity";
              }
              onChange(patch);
            }}
            options={PAYOUT_MODES.map((v) => ({
              value: v,
              label: opt("payoutMode", v),
            }))}
          />
          <p className="text-xs text-slate-500">
            {f(
              account.productCategory === "investmentProvidentFund"
                ? "payoutModeHelperGemel"
                : "payoutModeHelperFlexible",
            )}
          </p>
          {payoutPlan.mode === "partial" && (
            <NumberField
              label={f("payoutAnnuityPercent")}
              helperText={
                payoutPlan.annuityPercent !== null &&
                payoutPlan.annuityPercent >= 1 &&
                payoutPlan.annuityPercent <= 99
                  ? t("myData.steps.pensionSavings.fields.payoutPartialSummary", {
                      annuity: `\u2066${payoutPlan.annuityPercent}%\u2069`,
                      drawdown: `\u2066${100 - payoutPlan.annuityPercent}%\u2069`,
                    })
                  : f("payoutAnnuityPercentHelper")
              }
              value={payoutPlan.annuityPercent}
              min={1}
              max={99}
              onChange={(value) =>
                onChange({
                  payoutPlan: {
                    mode: "partial",
                    annuityPercent: value !== null ? Math.min(Math.max(Math.round(value), 1), 99) : null,
                  },
                })
              }
              suffix="%"
            />
          )}
          {resolvedPayout.annuityShare > 0 && !hasAnnuityInput && (
            <p role="status" className="text-xs text-amber-800">
              {f("lifeAnnuityFrom60NeedsInput")}
            </p>
          )}
        </div>
      )}
      {!isSavingsPolicy && (
        <SelectField
          label={f("legacyPolicyModel")}
          importance="reference"
          value={account.legacyPolicyModel}
          onChange={(v) =>
            onChange({ legacyPolicyModel: v as LegacyPolicyModel })
          }
          options={LEGACY_POLICY_MODELS.map((v) => ({
            value: v,
            label: opt("legacyPolicyModel", v),
          }))}
        />
      )}
      <div className="flex flex-col gap-1">
        <CheckboxField
          label={f("hasActiveLoan")}
          importance="reference"
          checked={account.hasActiveLoan}
          onChange={(hasActiveLoan) => onChange({ hasActiveLoan })}
        />
        <p className="text-xs text-slate-500">{f("hasActiveLoanHelper")}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <DateField
          label={f("joinDate")}
          importance={datesImportance}
          value={account.joinDate}
          onChange={(joinDate) => onChange({ joinDate })}
        />
        <DateField
          label={f("liquidityDate")}
          importance={datesImportance}
          value={account.liquidityDate}
          onChange={(liquidityDate) => onChange({ liquidityDate })}
        />
      </div>
      <NumberField
        label={f("totalAccumulatedBalance")}
        importance="recommended"
        value={account.totalAccumulatedBalance}
        onChange={(totalAccumulatedBalance) =>
          onChange({ totalAccumulatedBalance })
        }
        suffix={currency}
      />

      <div className="flex flex-col gap-2">
        <SelectField
          label={f("inheritableMode")}
          value={inheritable.mode}
          onChange={(v) => {
            const mode = v as InheritableMode;
            onChange({
              inheritable: {
                mode,
                amount: mode === "partial" ? inheritable.amount : null,
              },
            });
          }}
          options={INHERITABLE_MODES.map((v) => ({
            value: v,
            label: opt("inheritableMode", v),
          }))}
        />
        {inheritableHelper && <p className="text-xs text-slate-500">{inheritableHelper}</p>}
        {inheritable.mode === "partial" && (
          <NumberField
            label={f("inheritableAmount")}
            helperText={partialHelper}
            value={inheritable.amount}
            min={0}
            onChange={(amount) =>
              onChange({
                inheritable: { mode: "partial", amount: amount !== null && amount >= 0 ? amount : null },
              })
            }
            suffix={currency}
          />
        )}
      </div>

      {!isSavingsPolicy && (
        <CollapsibleSection title={f("sectionBalanceBreakdown")}>
          <NumberField
            label={f("pre2008CapitalBalance")}
            value={balanceBreakdown.pre2008CapitalBalance}
            onChange={(v) =>
              onChange({
                balanceBreakdown: { ...balanceBreakdown, pre2008CapitalBalance: v },
              })
            }
            suffix={currency}
          />
          <NumberField
            label={f("post2008AnnuityBalance")}
            value={balanceBreakdown.post2008AnnuityBalance}
            onChange={(v) =>
              onChange({
                balanceBreakdown: { ...balanceBreakdown, post2008AnnuityBalance: v },
              })
            }
            suffix={currency}
          />
          <NumberField
            label={f("tikun190CapitalBalance")}
            value={balanceBreakdown.tikun190CapitalBalance}
            onChange={(v) =>
              onChange({
                balanceBreakdown: { ...balanceBreakdown, tikun190CapitalBalance: v },
              })
            }
            suffix={currency}
          />
          <NumberField
            label={f("severanceBalance")}
            importance="reference"
            value={balanceBreakdown.severanceBalance}
            onChange={(v) =>
              onChange({
                balanceBreakdown: { ...balanceBreakdown, severanceBalance: v },
              })
            }
            suffix={currency}
          />
        </CollapsibleSection>
      )}

      <CollapsibleSection title={f("sectionContributions")}>
        <p className="text-xs text-slate-500">
          {f(showOwner ? "contributionsHelperOwner" : "contributionsHelper")}
        </p>
        <NumberField
          label={f("monthlySalaryBase")}
          value={contributions.monthlySalaryBase}
          onChange={(v) =>
            onChange({ contributions: { ...contributions, monthlySalaryBase: v } })
          }
          suffix={currency}
          min={0}
        />
        <p className="text-xs text-slate-500">{f("monthlySalaryBaseHelper")}</p>
        <NumberField
          label={f("employeeRatePercent")}
          importance="recommended"
          value={contributions.employeeRatePercent}
          onChange={(v) =>
            onChange({ contributions: { ...contributions, employeeRatePercent: v } })
          }
          suffix="%"
          min={0}
          max={100}
        />
        <NumberField
          label={f("employerRatePercent")}
          importance="recommended"
          value={contributions.employerRatePercent}
          onChange={(v) =>
            onChange({ contributions: { ...contributions, employerRatePercent: v } })
          }
          suffix="%"
          min={0}
          max={100}
        />
        <NumberField
          label={f("severanceRatePercent")}
          importance="recommended"
          value={contributions.severanceRatePercent}
          onChange={(v) =>
            onChange({ contributions: { ...contributions, severanceRatePercent: v } })
          }
          suffix="%"
          min={0}
          max={100}
        />
      </CollapsibleSection>

      {!isSavingsPolicy && (
        <CollapsibleSection title={f("sectionAnnuityParameters")}>
          <p className="text-xs text-slate-500">{f("annuityParametersHelper")}</p>
          <CheckboxField
            label={f("hasGuaranteedFactor")}
            checked={annuityParameters.hasGuaranteedFactor}
            onChange={(v) =>
              onChange({
                annuityParameters: { ...annuityParameters, hasGuaranteedFactor: v },
              })
            }
          />
          <NumberField
            label={f("conversionFactor")}
            value={annuityParameters.conversionFactor}
            onChange={(v) =>
              onChange({
                annuityParameters: { ...annuityParameters, conversionFactor: v },
              })
            }
            min={CONVERSION_FACTOR_MIN}
            max={CONVERSION_FACTOR_MAX}
          />
          <NumberField
            label={f("estimatedMonthlyAnnuity")}
            value={annuityParameters.estimatedMonthlyAnnuity}
            onChange={(v) =>
              onChange({
                annuityParameters: {
                  ...annuityParameters,
                  estimatedMonthlyAnnuity: v,
                },
              })
            }
            suffix={currency}
          />
          <SelectField
            label={f("annuityTaxType")}
            value={annuityParameters.annuityTaxType}
            onChange={(v) =>
              onChange({
                annuityParameters: {
                  ...annuityParameters,
                  annuityTaxType: v as AnnuityTaxType,
                },
              })
            }
            options={ANNUITY_TAX_TYPES.map((v) => ({
              value: v,
              label: opt("annuityTaxType", v),
            }))}
          />
          <SelectField
            label={f("guaranteedPaymentMonths")}
            importance="reference"
            value={annuityParameters.guaranteedPaymentMonths?.toString() ?? null}
            onChange={(v) =>
              onChange({
                annuityParameters: {
                  ...annuityParameters,
                  guaranteedPaymentMonths: Number(v) as GuaranteedPaymentMonths,
                },
              })
            }
            options={GUARANTEED_MONTHS.map((v) => ({
              value: v.toString(),
              label: opt("guaranteedPaymentMonths", v),
            }))}
          />
        </CollapsibleSection>
      )}

      {!isSavingsPolicy && (
        <CollapsibleSection title={f("sectionInsuranceCoverages")}>
        <NumberField
          label={f("deathCoverageAmount")}
          value={insuranceCoverages.deathCoverageAmount}
          onChange={(v) =>
            onChange({
              insuranceCoverages: { ...insuranceCoverages, deathCoverageAmount: v },
            })
          }
          suffix={currency}
        />
        <NumberField
          label={f("monthlyDisabilityAmount")}
          importance="reference"
          value={insuranceCoverages.monthlyDisabilityAmount}
          onChange={(v) =>
            onChange({
              insuranceCoverages: {
                ...insuranceCoverages,
                monthlyDisabilityAmount: v,
              },
            })
          }
          suffix={currency}
        />
        <NumberField
          label={f("monthlyRiskDeduction")}
          helperText={f("monthlyRiskDeductionHelper")}
          value={insuranceCoverages.monthlyRiskDeduction}
          onChange={(v) =>
            onChange({
              insuranceCoverages: {
                ...insuranceCoverages,
                monthlyRiskDeduction: v,
              },
            })
          }
          suffix={currency}
        />
        <NumberField
          label={f("monthlySurvivorsSpousePension")}
          value={insuranceCoverages.monthlySurvivorsSpousePension}
          onChange={(v) =>
            onChange({
              insuranceCoverages: {
                ...insuranceCoverages,
                monthlySurvivorsSpousePension: v,
              },
            })
          }
          suffix={currency}
        />
        <NumberField
          label={f("survivorSpousePercent")}
          importance="reference"
          value={insuranceCoverages.survivorSpousePercent}
          onChange={(v) =>
            onChange({
              insuranceCoverages: {
                ...insuranceCoverages,
                survivorSpousePercent: v,
              },
            })
          }
          suffix="%"
        />
      </CollapsibleSection>
      )}

      <CollapsibleSection title={f("sectionInvestmentAndFees")}>
        {pensionProducts && (
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-slate-700">{f("pensionProductRef")}</span>
            <PensionTrackPicker
              data={pensionProducts}
              value={account.pensionProductRef}
              productCategory={account.productCategory}
              disabledReason={isOldPension ? t("pensionProducts.picker.oldPensionDisabled") : null}
              onChange={handleTrackPick}
            />
            {linkedTrack && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-xs text-slate-700">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    {t("pensionProducts.benchmark.title")}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {t("pensionProducts.benchmark.asOf", {
                      month: formatYearMonth(linkedTrack.newestMonth),
                    })}
                  </span>
                </div>

                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                  <div>
                    <dt className="text-[11px] text-slate-500">{t("pensionProducts.benchmark.ret3y")}</dt>
                    <dd className="font-semibold text-slate-900">
                      {annualizedReturn(linkedTrack.track.yield3Years, 3) !== null
                        ? `${formatNumber(annualizedReturn(linkedTrack.track.yield3Years, 3)!, { maximumFractionDigits: 1 })}%`
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">{t("pensionProducts.benchmark.ret5y")}</dt>
                    <dd className="font-semibold text-slate-900">
                      {annualizedReturn(linkedTrack.track.yield5Years, 5) !== null
                        ? `${formatNumber(annualizedReturn(linkedTrack.track.yield5Years, 5)!, { maximumFractionDigits: 1 })}%`
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">{t("pensionProducts.benchmark.sharpe")}</dt>
                    <dd className="font-semibold text-slate-900">
                      {linkedTrack.track.sharpeRatio !== null
                        ? formatNumber(linkedTrack.track.sharpeRatio, { maximumFractionDigits: 2 })
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">{t("pensionProducts.benchmark.equityExposure")}</dt>
                    <dd className="font-semibold text-slate-900">
                      {exposurePercent(linkedTrack.track.stockExposure, linkedTrack.track.totalAssets) !== null
                        ? `${Math.round(exposurePercent(linkedTrack.track.stockExposure, linkedTrack.track.totalAssets)!)}%`
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">{t("pensionProducts.benchmark.foreignExposure")}</dt>
                    <dd className="font-semibold text-slate-900">
                      {exposurePercent(linkedTrack.track.foreignExposure, linkedTrack.track.totalAssets) !== null
                        ? `${Math.round(exposurePercent(linkedTrack.track.foreignExposure, linkedTrack.track.totalAssets)!)}%`
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">{t("pensionProducts.benchmark.fxExposure")}</dt>
                    <dd className="font-semibold text-slate-900">
                      {exposurePercent(linkedTrack.track.foreignCurrencyExposure, linkedTrack.track.totalAssets) !== null
                        ? `${Math.round(exposurePercent(linkedTrack.track.foreignCurrencyExposure, linkedTrack.track.totalAssets)!)}%`
                        : "—"}
                    </dd>
                  </div>
                  {linkedTrack.dataset === "pensiaNet" &&
                    (linkedTrack.track as PensiaNetTrack).actuarialAdjustment !== null && (
                      <div>
                        <dt className="text-[11px] text-slate-500">{t("pensionProducts.benchmark.actuarial")}</dt>
                        <dd className="font-semibold text-slate-900">
                          {formatNumber((linkedTrack.track as PensiaNetTrack).actuarialAdjustment!, {
                            maximumFractionDigits: 2,
                          })}
                          %
                        </dd>
                      </div>
                    )}
                </dl>

                {profitSharingCaveat ? (
                  <p className="mt-2 rounded bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                    {t("pensionProducts.crossChecks.profitSharingFeeCaveat", {
                      publishedFee:
                        linkedTrack.track.managementFee !== null
                          ? linkedTrack.track.managementFee.toFixed(2)
                          : "—",
                    })}
                  </p>
                ) : (
                  (linkedTrack.track.managementFee !== null || linkedTrack.track.depositFee !== null) && (
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2">
                      <span>
                        {t("pensionProducts.benchmark.publishedAvgFees", {
                          acc:
                            linkedTrack.track.managementFee !== null
                              ? `${formatNumber(linkedTrack.track.managementFee, { maximumFractionDigits: 2 })}%`
                              : "—",
                          dep:
                            linkedTrack.track.depositFee !== null
                              ? `${formatNumber(linkedTrack.track.depositFee, { maximumFractionDigits: 2 })}%`
                              : "—",
                        })}
                      </span>
                      <button
                        type="button"
                        onClick={applyPublishedAverageFees}
                        className="rounded-md border border-brand-200 bg-white px-2.5 py-1 text-[11px] font-medium text-brand-700 hover:bg-brand-50"
                      >
                        {t("pensionProducts.benchmark.applyAvgFees")}
                      </button>
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        )}
        <TextField
          label={f("investmentTrackName")}
          importance="reference"
          value={investmentAndFees.investmentTrackName}
          onChange={(v) =>
            onChange({
              investmentAndFees: { ...investmentAndFees, investmentTrackName: v },
            })
          }
        />
        <NumberField
          label={f("feeFromAccumulationPercent")}
          value={investmentAndFees.feeFromAccumulationPercent}
          onChange={(v) =>
            onChange({
              investmentAndFees: {
                ...investmentAndFees,
                feeFromAccumulationPercent: v,
              },
            })
          }
          suffix="%"
          min={0}
          max={2}
        />
        <NumberField
          label={f("feeFromDepositPercent")}
          importance="reference"
          value={investmentAndFees.feeFromDepositPercent}
          onChange={(v) =>
            onChange({
              investmentAndFees: {
                ...investmentAndFees,
                feeFromDepositPercent: v,
              },
            })
          }
          suffix="%"
          min={0}
          max={10}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <DateField
              label={f("feeDiscountEndDate")}
              importance="reference"
              value={investmentAndFees.feeDiscountEndDate}
              onChange={(v) =>
                onChange({
                  investmentAndFees: {
                    ...investmentAndFees,
                    feeDiscountEndDate: v,
                  },
                })
              }
            />
            <p className="text-xs text-slate-500">{f("feeDiscountEndDateHelper")}</p>
          </div>
          <NumberField
            label={f("expectedAllInFeePercent")}
            importance="reference"
            helperText={f("expectedAllInFeePercentHelper")}
            value={investmentAndFees.expectedAllInFeePercent}
            onChange={(v) =>
              onChange({
                investmentAndFees: {
                  ...investmentAndFees,
                  expectedAllInFeePercent: v,
                },
              })
            }
            suffix="%"
            min={0}
            max={10}
          />
        </div>
        <NumberField
          label={f("profitSharingFeePercent")}
          importance="reference"
          value={investmentAndFees.profitSharingFeePercent}
          onChange={(v) =>
            onChange({
              investmentAndFees: {
                ...investmentAndFees,
                profitSharingFeePercent: v,
              },
            })
          }
          suffix="%"
          min={0}
          max={20}
        />
        <NumberField
          label={f("reportedYtdReturnPercent")}
          importance="reference"
          value={investmentAndFees.reportedYtdReturnPercent}
          onChange={(v) =>
            onChange({
              investmentAndFees: {
                ...investmentAndFees,
                reportedYtdReturnPercent: v,
              },
            })
          }
          suffix="%"
          min={-100}
          max={100}
        />
        <CheckboxField
          label={f("hasStateYieldGuarantee")}
          importance="reference"
          checked={investmentAndFees.hasStateYieldGuarantee}
          onChange={(v) =>
            onChange({
              investmentAndFees: {
                ...investmentAndFees,
                hasStateYieldGuarantee: v,
              },
            })
          }
        />
      </CollapsibleSection>
    </div>
  );
}
