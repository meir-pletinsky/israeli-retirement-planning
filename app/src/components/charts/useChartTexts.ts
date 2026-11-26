import { useTranslation } from "react-i18next";

import type { InheritableBreakdownItem, SourceKind } from "../../domain";

/** Formats one inheritable breakdown item by product category, adding ownership for couples. */
export function useInheritableItemLabel(isCouple: boolean) {
  const { t } = useTranslation();
  return (item: Pick<InheritableBreakdownItem, "owner" | "productCategory">) => {
    const category = item.productCategory
      ? t(`myData.steps.pensionSavings.options.productCategory.${item.productCategory}`)
      : t("whatIf.inheritable.uncategorizedAccount");
    return isCouple ? `${category} · ${t(`whatIf.sources.owner.${item.owner}`)}` : category;
  };
}

/** The words every chart shares: axis captions, the tooltip heading for an age, and the names of the kinds of savings. */
export function useChartTexts() {
  const { t } = useTranslation();
  const kindLabels: Record<SourceKind, string> = {
    pensionFund: t("projections.sourcePension"),
    providentFund: t("projections.sourceProvidentFund"),
    managersInsurance: t("projections.sourceManagersInsurance"),
    studyFund: t("projections.sourceStudyFund"),
    otherInvestments: t("projections.sourceInvestments"),
  };
  return {
    ageAxis: t("charts.axis.age"),
    retirementAgeAxis: t("charts.axis.retirementAge"),
    balanceAxis: t("charts.axis.balance"),
    monthlyAxis: t("charts.axis.monthly"),
    netWorth: t("charts.table.netWorth"),
    total: t("projections.path.total"),
    ageHeading: (age: unknown) => t("charts.tooltip.age", { age: String(age) }),
    retireAtHeading: (age: unknown) => t("charts.tooltip.retireAt", { age: String(age) }),
    kindLabels,
  };
}
