import type { TFunction } from "i18next";

import {
  ADVISOR_CATEGORY_COLORS,
  type AdvisorCategoryKey,
  type AdvisorSummary,
  type ApproximateTotal,
} from "../domain";
import { formatNumber } from "../i18n/formatters";

const NS = "myData.steps.pensionSavings.advisorSummary";
const CAT_NS = "myData.steps.pensionSavings.options.productCategory";
const LEGACY_NS = "myData.steps.pensionSavings.options.legacyPolicyModel";

export interface PreparedAdvisorSummaryView {
  title: string;
  footer: string;
  approximateTotalText: string | null;
  approximateCenterText: string | null;
  generalItems: { label: string; value: string }[];
  accountsSummaryText: string;
  providersSummaryText: string | null;
  legendHeading: string;
  legendItems: {
    category: AdvisorCategoryKey;
    color: string;
    label: string;
    meta: string;
    share: number;
    hasPositiveBalance: boolean;
  }[];
  flagsHeading: string;
  flagLabels: string[];
  noSpecialFlagsText: string;
}

function formatScaledValue(total: ApproximateTotal, language?: string): string {
  if (total.scale === "millions") {
    return formatNumber(total.scaledValue, { maximumFractionDigits: 1 }, language);
  }
  return formatNumber(total.scaledValue, { maximumFractionDigits: 0 }, language);
}

export function formatApproximateTotal(
  total: ApproximateTotal | null,
  currency: string,
  t: TFunction,
  language?: string,
): { full: string; compact: string } | null {
  if (!total) return null;
  const value = formatScaledValue(total, language);
  switch (total.scale) {
    case "millions":
      return {
        full: t(`${NS}.approximateMillions`, { currency, value }),
        compact: t(`${NS}.approximateCenterMillions`, { currency, value }),
      };
    case "thousands":
      return {
        full: t(`${NS}.approximateThousands`, { currency, value }),
        compact: t(`${NS}.approximateCenterThousands`, { currency, value }),
      };
    case "shekels":
      return {
        full: t(`${NS}.approximateShekels`, { currency, value }),
        compact: t(`${NS}.approximateCenterShekels`, { currency, value }),
      };
  }
}

export function categoryDisplayLabel(category: AdvisorCategoryKey, t: TFunction): string {
  return category === "uncategorized" ? t(`${NS}.uncategorized`) : t(`${CAT_NS}.${category}`);
}

/** Builds all localized, privacy-safe strings shared by the on-screen card, text copy, and PNG export. */
export function prepareAdvisorSummaryView(
  summary: AdvisorSummary,
  options: {
    showApproximateTotal: boolean;
    t: TFunction;
    language?: string;
  },
): PreparedAdvisorSummaryView {
  const { showApproximateTotal, t, language } = options;
  const currency = t("common.currencySymbol");

  const formattedTotal = showApproximateTotal
    ? formatApproximateTotal(summary.approximateTotal, currency, t, language)
    : null;

  const generalItems: { label: string; value: string }[] = [];
  if (summary.gender) {
    generalItems.push({
      label: t(`${NS}.genderLabel`),
      value: t(
        summary.gender === "male"
          ? "myData.steps.personal.genderMale"
          : "myData.steps.personal.genderFemale",
      ),
    });
  }
  if (summary.approximateBirthYear !== null) {
    generalItems.push({
      label: t(`${NS}.birthYearLabel`),
      value: t(`${NS}.birthYearApprox`, { year: String(summary.approximateBirthYear) }),
    });
  }
  if (summary.earliestJoinYear !== null && summary.seniorityYears !== null) {
    generalItems.push({
      label: t(`${NS}.seniorityLabel`),
      value:
        summary.seniorityYears === 0
          ? t(`${NS}.seniorityLessThanYear`, { year: String(summary.earliestJoinYear) })
          : t(`${NS}.senioritySince`, {
              count: summary.seniorityYears,
              year: String(summary.earliestJoinYear),
            }),
    });
  }

  const statusParts: string[] = [];
  if (summary.statuses.active > 0) {
    statusParts.push(t(`${NS}.statusActive`, { count: summary.statuses.active }));
  }
  if (summary.statuses.frozen > 0) {
    statusParts.push(t(`${NS}.statusFrozen`, { count: summary.statuses.frozen }));
  }
  if (summary.statuses.payingAnnuity > 0) {
    statusParts.push(t(`${NS}.statusPaying`, { count: summary.statuses.payingAnnuity }));
  }
  if (summary.statuses.unknown > 0) {
    statusParts.push(t(`${NS}.statusUnknown`, { count: summary.statuses.unknown }));
  }

  const totalAccountsLabel = t(`${NS}.accountCount`, { count: summary.statuses.total });
  const accountsSummaryText =
    statusParts.length > 0 ? `${totalAccountsLabel} (${statusParts.join(", ")})` : totalAccountsLabel;

  const providersSummaryText =
    summary.totalProviders > 0 ? t(`${NS}.providerCount`, { count: summary.totalProviders }) : null;

  const legendItems = summary.categories.map((slice) => {
    const metaParts = [t(`${NS}.accountCount`, { count: slice.accountCount })];
    if (slice.providerCount > 0) {
      metaParts.push(t(`${NS}.providerCount`, { count: slice.providerCount }));
    }
    if (!slice.hasPositiveBalance) {
      metaParts.push(t(`${NS}.zeroBalanceNote`));
    }
    return {
      category: slice.category,
      color: ADVISOR_CATEGORY_COLORS[slice.category],
      label: categoryDisplayLabel(slice.category, t),
      meta: metaParts.join(", "),
      share: slice.share,
      hasPositiveBalance: slice.hasPositiveBalance,
    };
  });

  const flagLabels: string[] = [];
  if (summary.flags.legacyModels.length > 0) {
    const models = summary.flags.legacyModels.map((model) => t(`${LEGACY_NS}.${model}`)).join(", ");
    flagLabels.push(t(`${NS}.flagLegacyPolicy`, { models }));
  }
  if (summary.flags.guaranteedFactorCount > 0) {
    flagLabels.push(
      t(`${NS}.flagGuaranteedFactor`, { count: summary.flags.guaranteedFactorCount }),
    );
  }
  if (summary.flags.hasPre2008Capital) {
    flagLabels.push(t(`${NS}.flagPre2008`));
  }
  if (summary.flags.hasTikun190Capital) {
    flagLabels.push(t(`${NS}.flagTikun190`));
  }
  if (summary.flags.hasSeveranceLayer) {
    flagLabels.push(t(`${NS}.flagSeverance`));
  }
  if (summary.flags.activeLoanCount > 0) {
    flagLabels.push(t(`${NS}.flagActiveLoan`, { count: summary.flags.activeLoanCount }));
  }
  if (summary.flags.hasInsuranceCoverages) {
    flagLabels.push(t(`${NS}.flagInsurance`));
  }

  return {
    title: t(`${NS}.exportTitle`),
    footer: t(`${NS}.exportFooter`),
    approximateTotalText: formattedTotal?.full ?? null,
    approximateCenterText: formattedTotal?.compact ?? null,
    generalItems,
    accountsSummaryText,
    providersSummaryText,
    legendHeading: t(`${NS}.legendHeading`),
    legendItems,
    flagsHeading: t(`${NS}.flagsHeading`),
    flagLabels,
    noSpecialFlagsText: t(`${NS}.noSpecialFlags`),
  };
}

/** Formats a clean plain-text brief ready to paste into WhatsApp or email. */
export function formatAdvisorSummaryText(
  summary: AdvisorSummary,
  options: {
    showApproximateTotal: boolean;
    t: TFunction;
    language?: string;
  },
): string {
  const view = prepareAdvisorSummaryView(summary, options);
  const { t } = options;
  const lines: string[] = [view.title, ""];

  if (view.generalItems.length > 0) {
    lines.push(view.generalItems.map((item) => `${item.label}: ${item.value}`).join(" · "));
  }
  if (view.approximateTotalText) {
    lines.push(`${t(`${NS}.approximateTotalLabel`)}: ${view.approximateTotalText}`);
  }

  const portfolioParts = [`${t(`${NS}.accountsLabel`)}: ${view.accountsSummaryText}`];
  if (view.providersSummaryText) {
    portfolioParts.push(`${t(`${NS}.providersLabel`)}: ${view.providersSummaryText}`);
  }
  lines.push(portfolioParts.join(" · "));

  if (view.legendItems.length > 0) {
    lines.push("", `${view.legendHeading}:`);
    for (const item of view.legendItems) {
      lines.push(`- ${item.label} (${item.meta})`);
    }
  }

  lines.push("", `${view.flagsHeading}:`);
  if (view.flagLabels.length > 0) {
    for (const flag of view.flagLabels) {
      lines.push(`- ${flag}`);
    }
  } else {
    lines.push(`- ${view.noSpecialFlagsText}`);
  }

  return lines.join("\n");
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Renders the privacy-safe Advisor Summary card to a crisp 2x PNG blob.
 * Drawn directly from sanitized summary data so no surrounding table content can ever leak.
 */
export async function renderAdvisorSummaryPngBlob(
  summary: AdvisorSummary,
  options: {
    showApproximateTotal: boolean;
    t: TFunction;
    language?: string;
    dir?: "ltr" | "rtl";
  },
): Promise<Blob | null> {
  const view = prepareAdvisorSummaryView(summary, options);
  const { t } = options;
  const dir = options.dir ?? "ltr";
  const isRtl = dir === "rtl";

  const width = 920;
  const pad = 40;
  const donutRadius = 104;
  const donutInner = 62;
  const legendLineHeight = 34;
  const chartBlockHeight = Math.max(donutRadius * 2 + 16, view.legendItems.length * legendLineHeight + 36);
  const flagRows = Math.max(1, Math.ceil(view.flagLabels.length / 2));
  const flagsBlockHeight = 36 + flagRows * 36;
  const infoLines = (view.generalItems.length > 0 ? 1 : 0) + 1;
  const height =
    pad +
    56 + // header
    infoLines * 30 +
    (view.approximateTotalText ? 44 : 12) +
    chartBlockHeight +
    28 +
    flagsBlockHeight +
    46 + // footer
    pad;

  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.scale(scale, scale);
  ctx.direction = dir;
  const fontFamily = '"Inter", "Noto Sans Hebrew", system-ui, -apple-system, sans-serif';

  // Background card
  ctx.fillStyle = "#faf9f6";
  ctx.fillRect(0, 0, width, height);
  drawRoundedRect(ctx, 16, 16, width - 32, height - 32, 16);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.strokeStyle = "#e7e3db";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const textX = isRtl ? width - pad : pad;
  ctx.textAlign = isRtl ? "right" : "left";
  ctx.textBaseline = "alphabetic";

  // Title
  let y = pad + 26;
  ctx.fillStyle = "#1c1a17";
  ctx.font = `700 22px ${fontFamily}`;
  ctx.fillText(view.title, textX, y);

  y += 28;
  ctx.fillStyle = "#625b52";
  ctx.font = `400 13px ${fontFamily}`;
  ctx.fillText(view.footer, textX, y);

  // Divider
  y += 18;
  ctx.strokeStyle = "#e7e3db";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, y);
  ctx.lineTo(width - pad, y);
  ctx.stroke();

  // General profile + portfolio overview lines
  y += 28;
  if (view.generalItems.length > 0) {
    ctx.fillStyle = "#2a2621";
    ctx.font = `500 14px ${fontFamily}`;
    const generalLine = view.generalItems.map((i) => `${i.label}: ${i.value}`).join("   ·   ");
    ctx.fillText(generalLine, textX, y);
    y += 28;
  }

  ctx.fillStyle = "#3d3832";
  ctx.font = `500 14px ${fontFamily}`;
  const portfolioLine = [
    `${t(`${NS}.accountsLabel`)}: ${view.accountsSummaryText}`,
    view.providersSummaryText ? `${t(`${NS}.providersLabel`)}: ${view.providersSummaryText}` : null,
  ]
    .filter(Boolean)
    .join("   ·   ");
  ctx.fillText(portfolioLine, textX, y);

  if (view.approximateTotalText) {
    y += 32;
    ctx.fillStyle = "#075985";
    ctx.font = `700 16px ${fontFamily}`;
    ctx.fillText(`${t(`${NS}.approximateTotalLabel`)}: ${view.approximateTotalText}`, textX, y);
  }

  // Donut + Legend section
  y += 30;
  const chartTop = y;
  const donutCx = isRtl ? width - pad - donutRadius - 12 : pad + donutRadius + 12;
  const donutCy = chartTop + donutRadius + 8;

  const positiveSlices = view.legendItems.filter((item) => item.hasPositiveBalance && item.share > 0);
  if (positiveSlices.length > 0) {
    let angle = -Math.PI / 2;
    for (const slice of positiveSlices) {
      const sweep = slice.share * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(donutCx, donutCy);
      ctx.arc(donutCx, donutCy, donutRadius, angle, angle + sweep);
      ctx.closePath();
      ctx.fillStyle = slice.color;
      ctx.fill();
      if (positiveSlices.length > 1) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
      angle += sweep;
    }

    // Donut hole
    ctx.beginPath();
    ctx.arc(donutCx, donutCy, donutInner, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();

    // Center label
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (view.approximateCenterText) {
      ctx.fillStyle = "#1c1a17";
      ctx.font = `700 16px ${fontFamily}`;
      ctx.fillText(view.approximateCenterText, donutCx, donutCy);
    } else {
      ctx.fillStyle = "#514b43";
      ctx.font = `600 14px ${fontFamily}`;
      ctx.fillText(t(`${NS}.accountCount`, { count: summary.statuses.total }), donutCx, donutCy);
    }
    ctx.restore();
  }

  // Legend
  const legendStartX = isRtl ? width - pad - donutRadius * 2 - 56 : pad + donutRadius * 2 + 56;
  let legendY = chartTop + 18;
  ctx.fillStyle = "#514b43";
  ctx.font = `600 13px ${fontFamily}`;
  ctx.fillText(view.legendHeading, legendStartX, legendY);
  legendY += 28;

  for (const item of view.legendItems) {
    const swatchSize = 12;
    const swatchX = isRtl ? legendStartX - swatchSize : legendStartX;
    drawRoundedRect(ctx, swatchX, legendY - 10, swatchSize, swatchSize, 3);
    ctx.fillStyle = item.hasPositiveBalance ? item.color : "#d5cfc4";
    ctx.fill();

    const labelX = isRtl ? legendStartX - swatchSize - 10 : legendStartX + swatchSize + 10;
    ctx.fillStyle = "#1c1a17";
    ctx.font = `600 14px ${fontFamily}`;
    ctx.fillText(`${item.label} (${item.meta})`, labelX, legendY);
    legendY += legendLineHeight;
  }

  // Legacy & special-rights section
  y = chartTop + chartBlockHeight + 24;
  ctx.strokeStyle = "#e7e3db";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, y - 14);
  ctx.lineTo(width - pad, y - 14);
  ctx.stroke();

  ctx.fillStyle = "#514b43";
  ctx.font = `600 13px ${fontFamily}`;
  ctx.fillText(view.flagsHeading, textX, y + 6);
  y += 32;

  if (view.flagLabels.length > 0) {
    ctx.fillStyle = "#2a2621";
    ctx.font = `500 13px ${fontFamily}`;
    const colWidth = (width - pad * 2) / 2;
    view.flagLabels.forEach((flag, index) => {
      const col = index % 2;
      const row = Math.floor(index / 2);
      const fx = isRtl ? width - pad - col * colWidth : pad + col * colWidth;
      ctx.fillText(`• ${flag}`, fx, y + row * 28);
    });
  } else {
    ctx.fillStyle = "#625b52";
    ctx.font = `400 13px ${fontFamily}`;
    ctx.fillText(view.noSpecialFlagsText, textX, y);
  }

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
