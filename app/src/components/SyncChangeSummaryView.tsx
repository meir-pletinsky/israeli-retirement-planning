import { useTranslation } from "react-i18next";

import { formatLocalDateTime } from "../i18n/formatters";
import type {
  ChangeImportance,
  ChangeItem,
  SnapshotChangeSummary,
} from "../storage/sync/changeSummary";

const isolate = (text: string) => `\u2066${text}\u2069`;

const BADGE_STYLES: Record<ChangeImportance, string> = {
  minor: "border-slate-200 bg-slate-100 text-slate-700",
  moderate: "border-amber-200 bg-amber-50 text-amber-800",
  major: "border-indigo-200 bg-indigo-50 text-indigo-800",
};

const DOT_STYLES: Record<ChangeImportance, string> = {
  minor: "bg-slate-400",
  moderate: "bg-amber-500",
  major: "bg-indigo-600",
};

export function ChangeImportanceBadge({ importance }: { importance: ChangeImportance }) {
  const { t } = useTranslation();
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${BADGE_STYLES[importance]}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${DOT_STYLES[importance]}`} />
      {t(`settings.sync.changes.importance.${importance}`)}
    </span>
  );
}

function formatCollectionDetails(
  item: ChangeItem,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  const parts: string[] = [];
  if (item.added && item.added > 0) {
    parts.push(t("settings.sync.changes.counts.added", { count: item.added }));
  }
  if (item.removed && item.removed > 0) {
    parts.push(t("settings.sync.changes.counts.removed", { count: item.removed }));
  }
  if (item.updated && item.updated > 0) {
    parts.push(t("settings.sync.changes.counts.updated", { count: item.updated }));
  }
  return parts.join(", ");
}

function formatChangeItem(
  item: ChangeItem,
  summary: SnapshotChangeSummary,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  if (item.kind === "restoredVersion") {
    if (summary.restoredFromSavedAt) {
      return t("settings.sync.changes.items.restoredVersion", {
        date: isolate(formatLocalDateTime(summary.restoredFromSavedAt)),
      });
    }
    return t("settings.sync.changes.items.restoredVersionNoDate");
  }
  if (item.kind === "pensionAccounts" || item.kind === "equityHoldings" || item.kind === "bankDeposits") {
    const details = formatCollectionDetails(item, t);
    return t(`settings.sync.changes.items.${item.kind}`, { details });
  }
  return t(`settings.sync.changes.items.${item.kind}`);
}

export function SyncChangeSummaryView({
  summary,
  heading,
  compact = false,
}: {
  summary: SnapshotChangeSummary;
  heading?: string;
  compact?: boolean;
}) {
  const { t } = useTranslation();

  return (
    <div className={compact ? "flex flex-col gap-1.5" : "rounded-lg border border-slate-200 bg-slate-50 p-3"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {heading ? (
          <span className="text-xs font-semibold text-slate-700">{heading}</span>
        ) : (
          <span />
        )}
        <ChangeImportanceBadge importance={summary.importance} />
      </div>
      {summary.items.length > 0 ? (
        <ul className="mt-1.5 list-disc space-y-0.5 ps-4 text-xs text-slate-700">
          {summary.items.map((item, index) => (
            <li key={`${item.kind}-${index}`}>{formatChangeItem(item, summary, t)}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-xs text-slate-500">{t("settings.sync.changes.noDetails")}</p>
      )}
    </div>
  );
}
