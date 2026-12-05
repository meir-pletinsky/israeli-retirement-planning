import { useTranslation } from "react-i18next";

import { CheckboxField } from "../../components/fields/CheckboxField";
import { CollapsibleSection } from "../../components/CollapsibleSection";
import { DateField } from "../../components/fields/DateField";
import { NumberField } from "../../components/fields/NumberField";
import { SelectField } from "../../components/fields/SelectField";
import { TextField } from "../../components/fields/TextField";
import { isFlexiblePayoutAccount, resolveAccountPayoutPlan } from "../../domain";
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
}

export function PensionAccountForm({
  account,
  onChange,
  showOwner = false,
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
