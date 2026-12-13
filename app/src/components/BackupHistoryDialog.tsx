import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useFolderSync } from "../app/folderSync";
import { formatLocalDateTime } from "../i18n/formatters";
import { SnapshotCryptoError } from "../storage/sync/snapshotCrypto";
import type { SnapshotHistoryEntry } from "../storage/sync/syncEngine";
import { ConfirmModal } from "./ConfirmModal";
import { PasswordField } from "./fields/PasswordField";
import { FormModal } from "./FormModal";
import { SyncChangeSummaryView } from "./SyncChangeSummaryView";

const isolate = (text: string) => `\u2066${text}\u2069`;

/**
 * Lists saved snapshots from the connected backup folder with semantic change summaries and lets
 * the user promote any earlier version to become the latest backup across all synced devices.
 */
export function BackupHistoryDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return <BackupHistoryDialogContent onClose={onClose} />;
}

function BackupHistoryDialogContent({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { loadHistory, restoreSnapshotAsLatest } = useFolderSync();

  const [entries, setEntries] = useState<SnapshotHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [unlockPassphrase, setUnlockPassphrase] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<SnapshotHistoryEntry | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadHistory()
      .then((list) => {
        if (!active) return;
        setEntries(list);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setLoadError(true);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadHistory]);

  async function handleUnlock() {
    if (!unlockPassphrase) return;
    setUnlocking(true);
    setUnlockError(null);
    try {
      const list = await loadHistory(unlockPassphrase);
      setEntries(list);
    } catch (error) {
      if (error instanceof SnapshotCryptoError && error.code === "wrongPassphrase") {
        setUnlockError(t("settings.sync.wrongPassphrase"));
      } else {
        setUnlockError(t("settings.sync.history.loadFailed"));
      }
    } finally {
      setUnlocking(false);
    }
  }

  async function performRestore(entry: SnapshotHistoryEntry) {
    setRestoringId(entry.id);
    setRestoreError(null);
    const outcome = await restoreSnapshotAsLatest(
      entry.id,
      unlockPassphrase || undefined,
    ).catch(() => "failed" as const);
    setRestoringId(null);
    setPendingRestore(null);
    if (outcome === "done") {
      onClose();
    } else if (outcome === "wrongPassphrase") {
      setRestoreError(t("settings.sync.wrongPassphrase"));
    } else {
      setRestoreError(t("settings.sync.history.restoreFailed"));
    }
  }

  const hasLockedEntries = entries.some((entry) => entry.locked);

  return (
    <>
      <FormModal
        open
        title={t("settings.sync.history.title")}
        closeLabel={t("common.close")}
        onClose={onClose}
        footer={
          <button type="button" onClick={onClose} className="btn btn-secondary">
            {t("common.close")}
          </button>
        }
      >
        <div className="flex flex-col gap-4 text-sm text-slate-700">
          <p className="text-xs text-slate-600">{t("settings.sync.history.intro")}</p>

          {restoreError && (
            <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {restoreError}
            </p>
          )}

          {loading ? (
            <p role="status" className="py-6 text-center text-sm text-slate-500">
              {t("settings.sync.history.loading")}
            </p>
          ) : loadError ? (
            <p role="alert" className="text-sm text-red-700">
              {t("settings.sync.history.loadFailed")}
            </p>
          ) : entries.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              {t("settings.sync.history.empty")}
            </p>
          ) : (
            <>
              {hasLockedEntries && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <div className="flex-1">
                      <PasswordField
                        label={t("settings.sync.history.unlockLabel")}
                        value={unlockPassphrase}
                        onChange={setUnlockPassphrase}
                        autoComplete="current-password"
                        error={unlockError}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={unlocking || unlockPassphrase === ""}
                      onClick={() => void handleUnlock()}
                      className="btn btn-sm btn-secondary shrink-0"
                    >
                      {t("settings.sync.history.unlockAction")}
                    </button>
                  </div>
                </div>
              )}

              <ol className="flex flex-col gap-3">
                {entries.map((entry) => {
                  const busy = restoringId !== null;
                  const canPromote = !entry.locked && !entry.isLatest;
                  const canLoadLatest = !entry.locked && entry.isLatest && !entry.isCurrentLocal;
                  return (
                    <li
                      key={entry.id}
                      className="rounded-lg border border-slate-200 bg-white p-3.5 shadow-2xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex flex-col gap-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-slate-900">
                              {isolate(formatLocalDateTime(entry.savedAt))}
                            </span>
                            {entry.isLatest && (
                              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                                {t("settings.sync.history.latestBadge")}
                              </span>
                            )}
                            {entry.isCurrentLocal && (
                              <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-medium text-sky-800">
                                {t("settings.sync.history.currentDeviceBadge")}
                              </span>
                            )}
                          </div>
                          <span className="text-xs text-slate-500">{isolate(entry.deviceLabel)}</span>
                        </div>

                        {canPromote && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setPendingRestore(entry)}
                            className="btn btn-sm btn-secondary shrink-0"
                          >
                            {t("settings.sync.history.useAsLatest")}
                          </button>
                        )}
                        {canLoadLatest && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void performRestore(entry)}
                            className="btn btn-sm btn-primary shrink-0"
                          >
                            {t("settings.sync.history.loadLatest")}
                          </button>
                        )}
                      </div>

                      <div className="mt-2.5">
                        {entry.locked ? (
                          <p className="text-xs text-slate-500">{t("settings.sync.history.lockedNote")}</p>
                        ) : entry.summary ? (
                          <SyncChangeSummaryView summary={entry.summary} compact />
                        ) : (
                          <p className="text-xs text-slate-500">{t("settings.sync.changes.noDetails")}</p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </div>
      </FormModal>

      <ConfirmModal
        open={pendingRestore !== null}
        title={t("settings.sync.history.confirmTitle")}
        body={
          pendingRestore
            ? t("settings.sync.history.confirmBody", {
                date: isolate(formatLocalDateTime(pendingRestore.savedAt)),
              })
            : ""
        }
        confirmLabel={t("settings.sync.history.confirmAction")}
        cancelLabel={t("common.cancel")}
        onCancel={() => setPendingRestore(null)}
        onConfirm={() => {
          if (pendingRestore) void performRestore(pendingRestore);
        }}
      />
    </>
  );
}
