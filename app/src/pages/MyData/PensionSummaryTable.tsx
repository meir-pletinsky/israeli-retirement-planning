import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { isFlexiblePayoutAccount, resolveAccountPayoutPlan } from "../../domain";
import type { ImportedReport, PensionAccount } from "../../types";
import { sumBalances } from "./pensionPeople";
import { accountSourceLabel } from "./reportSource";
import { RowActions } from "./RowActions";
import {
  EMPTY_CELL,
  formatPercent,
  formatWholeCurrency,
} from "./summaryFormat";
import { SummaryTable, type SummaryColumn } from "./SummaryTable";

const FIELDS = "myData.steps.pensionSavings";

interface PensionSummaryTableProps {
  title: string;
  /** One person's accounts; the total row adds up exactly these. */
  accounts: readonly PensionAccount[];
  /** The imported reports, to say which one each account came from. */
  reports: readonly ImportedReport[];
  /** The Add and Import buttons, above the table. */
  toolbar: ReactNode;
  /** Shown instead of the table while the person has no accounts. */
  emptyMessage: ReactNode;
  onEdit: (account: PensionAccount) => void;
  onRemove: (account: PensionAccount) => void;
  /** Notes shown under the table. */
  children?: ReactNode;
}

/** One person's pension and savings accounts, with the buttons to add, import, edit and remove them. */
export function PensionSummaryTable({
  title,
  accounts,
  reports,
  toolbar,
  emptyMessage,
  onEdit,
  onRemove,
  children,
}: PensionSummaryTableProps) {
  const { t } = useTranslation();

  const currency = t("common.currencySymbol");

  const categoryLabel = (account: PensionAccount) =>
    account.productCategory ? t(`${FIELDS}.options.productCategory.${account.productCategory}`) : null;

  const columns: SummaryColumn<PensionAccount>[] = [
    {
      key: "provider",
      header: t(`${FIELDS}.fields.providerName`),
      cell: (account) => {
        const references = [
          account.policyNumber && t(`${FIELDS}.policyNumberShort`, { value: account.policyNumber }),
          account.fundId && t(`${FIELDS}.fundIdShort`, { value: account.fundId }),
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <>
            <span className="block font-medium text-slate-900">
              {account.providerName || categoryLabel(account) || t(`${FIELDS}.untitledAccount`)}
            </span>
            {references && <span className="mt-0.5 block text-xs text-slate-500">{references}</span>}
            <span className="chip mt-1.5 bg-slate-100 text-slate-700 ring-1 ring-slate-200">{accountSourceLabel(account, reports, t)}</span>
          </>
        );
      },
    },
    {
      key: "category",
      header: t(`${FIELDS}.fields.productCategory`),
      primary: true,
      cell: (account) => {
        const label = categoryLabel(account);
        if (!label) return EMPTY_CELL;
        if (!isFlexiblePayoutAccount(account)) return label;
        const pct = Math.round(resolveAccountPayoutPlan(account).annuityShare * 100);
        const badge =
          pct >= 100
            ? t(`${FIELDS}.payoutBadge.annuity`)
            : pct > 0
              ? t(`${FIELDS}.payoutBadge.partial`, { annuity: `\u2066${pct}%\u2069` })
              : t(`${FIELDS}.payoutBadge.drawdown`);
        return (
          <>
            <span className="block">{label}</span>
            <span className="chip mt-1 bg-brand-50 text-brand-700 ring-1 ring-brand-200">{badge}</span>
          </>
        );
      },
    },
    {
      key: "status",
      header: t(`${FIELDS}.fields.accountStatus`),
      cell: (account) =>
        account.accountStatus ? (
          <span className="inline-flex items-start gap-2 text-slate-800">
            <span aria-hidden className={`mt-[0.45rem] h-2 w-2 shrink-0 rounded-full ${String(account.accountStatus).startsWith("active") ? "bg-emerald-600" : "bg-slate-400"}`} />
            {t(`${FIELDS}.options.accountStatus.${account.accountStatus}`)}
          </span>
        ) : EMPTY_CELL,
    },
    {
      key: "balance",
      header: t(`${FIELDS}.fields.totalAccumulatedBalance`),
      numeric: true,
      primary: true,
      cell: (account) => formatWholeCurrency(account.totalAccumulatedBalance, currency),
      total: formatWholeCurrency(sumBalances(accounts), currency),
    },
    {
      key: "employee",
      header: t(`${FIELDS}.fields.employeeRatePercent`),
      numeric: true,
      cell: (account) => formatPercent(account.contributions.employeeRatePercent),
    },
    {
      key: "employer",
      header: t(`${FIELDS}.fields.employerRatePercent`),
      numeric: true,
      cell: (account) => formatPercent(account.contributions.employerRatePercent),
    },
    {
      key: "severance",
      header: t(`${FIELDS}.fields.severanceRatePercent`),
      numeric: true,
      cell: (account) => formatPercent(account.contributions.severanceRatePercent),
    },
    {
      key: "fee",
      header: t(`${FIELDS}.fields.feeFromAccumulationPercent`),
      numeric: true,
      cell: (account) => formatPercent(account.investmentAndFees.feeFromAccumulationPercent),
    },
    {
      key: "annuity",
      header: t(`${FIELDS}.fields.estimatedMonthlyAnnuity`),
      headerClassName: "min-w-[6.25rem]",
      numeric: true,
      cell: (account) => formatWholeCurrency(account.annuityParameters.estimatedMonthlyAnnuity, currency),
    },
  ];

  return (
    <SummaryTable
      id="pension-summary"
      title={title}
      rows={accounts}
      rowKey={(account) => account.id}
      columns={columns}
      toolbar={toolbar}
      emptyMessage={emptyMessage}
      collapseSecondary
      rowActions={(account, describedBy) => (
        <RowActions
          describedBy={describedBy}
          onEdit={() => onEdit(account)}
          onRemove={() => onRemove(account)}
        />
      )}
    >
      {children}
    </SummaryTable>
  );
}
