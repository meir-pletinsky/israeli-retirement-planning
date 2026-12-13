import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { useFolderSync, type PromptChoice } from "../app/folderSync";
import { formatLocalDateTime } from "../i18n/formatters";
import { BackupHistoryDialog } from "./BackupHistoryDialog";
import { PasswordField } from "./fields/PasswordField";
import { FormModal } from "./FormModal";
import { SyncChangeSummaryView } from "./SyncChangeSummaryView";

const isolate = (text: string) => `\u2066${text}\u2069`;

/**
 * Asks which version to keep when the backup folder and this device differ. Escape and the close
 * button postpone the question; nothing is saved to the folder until it is answered.
 */
export function SyncPromptDialog() {
  const { t } = useTranslation();
  const { prompt, resolvePrompt, previewPrompt } = useFolderSync();
  const formId = useId();
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState<"wrongPassphrase" | "failed" | null>(null);

  if (!prompt) return null;
  if (showHistory) {
    return <BackupHistoryDialog open onClose={() => setShowHistory(false)} />;
  }

  const { kind, deviceWasEmpty, cloud, needsPassphrase, insights } = prompt;

  async function answer(choice: PromptChoice) {
    setBusy(true);
    setError(null);
    const outcome = await resolvePrompt(choice, needsPassphrase && choice === "useCloud" ? passphrase : undefined).catch(
      () => "failed" as const,
    );
    setBusy(false);
    if (outcome === "done") setPassphrase("");
    else setError(outcome);
  }

  async function handlePreview() {
    if (!passphrase) return;
    setPreviewing(true);
    setError(null);
    const outcome = await previewPrompt(passphrase).catch(() => "failed" as const);
    setPreviewing(false);
    if (outcome === "done") setPassphrase("");
    else setError(outcome);
  }

  const titleKey = deviceWasEmpty ? "found" : kind === "conflict" ? "conflict" : "newer";
  const showDualConflict = kind === "conflict" && insights?.cloudChanges && insights?.localChanges;

  return (
    <FormModal
      open
      title={t(`settings.sync.prompt.title.${titleKey}`)}
      closeLabel={t("common.close")}
      onClose={() => void answer("later")}
      footer={
        <>
          <button
            type="button"
            disabled={busy || previewing}
            onClick={() => void answer("later")}
            className="btn btn-ghost text-slate-700 hover:bg-slate-100"
          >
            {t("settings.sync.prompt.later")}
          </button>
          {!deviceWasEmpty && (
            <button
              type="button"
              disabled={busy || previewing}
              onClick={() => void answer("keepLocal")}
              className="btn btn-secondary"
            >
              {t("settings.sync.prompt.keepLocal")}
            </button>
          )}
          <button
            type="submit"
            form={formId}
            disabled={busy || previewing || (needsPassphrase && passphrase === "")}
            data-autofocus={needsPassphrase ? undefined : ""}
            className="btn btn-primary"
          >
            {t("settings.sync.prompt.useCloud")}
          </button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          void answer("useCloud");
        }}
        className="flex flex-col gap-4 text-sm text-slate-700"
      >
        <p>
          {t("settings.sync.prompt.saved", {
            date: isolate(formatLocalDateTime(cloud.savedAt)),
            device: isolate(cloud.deviceLabel),
          })}
        </p>
        <p>{t(`settings.sync.prompt.body.${titleKey}`)}</p>

        {showDualConflict ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <SyncChangeSummaryView
              summary={insights.cloudChanges!}
              heading={t("settings.sync.prompt.cloudChangesHeading")}
            />
            <SyncChangeSummaryView
              summary={insights.localChanges!}
              heading={t("settings.sync.prompt.localChangesHeading")}
            />
          </div>
        ) : insights?.cloudChanges ? (
          <SyncChangeSummaryView
            summary={insights.cloudChanges}
            heading={t("settings.sync.prompt.cloudChangesHeading")}
          />
        ) : null}

        {insights && insights.recentSaves.length > 1 && (
          <details className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
            <summary className="cursor-pointer font-medium text-slate-700 select-none">
              {t("settings.sync.prompt.recentSavesToggle", { count: insights.recentSaves.length })}
            </summary>
            <ol className="mt-2.5 flex flex-col gap-2.5 border-t border-slate-100 pt-2.5">
              {insights.recentSaves.map((save) => (
                <li key={save.id} className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-x-2 text-slate-600">
                    <span className="font-medium text-slate-800">{isolate(formatLocalDateTime(save.savedAt))}</span>
                    <span>{isolate(save.deviceLabel)}</span>
                  </div>
                  {save.summary && <SyncChangeSummaryView summary={save.summary} compact />}
                </li>
              ))}
            </ol>
          </details>
        )}

        {!deviceWasEmpty && <p className="text-xs text-slate-600">{t("settings.sync.prompt.restoreNote")}</p>}

        {needsPassphrase && (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-slate-600">{t("settings.sync.prompt.lockedPreviewHint")}</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex-1">
                <PasswordField
                  label={t("settings.sync.prompt.passphrase")}
                  value={passphrase}
                  onChange={setPassphrase}
                  autoComplete="current-password"
                  autoFocus
                  error={error === "wrongPassphrase" ? t("settings.sync.wrongPassphrase") : null}
                />
              </div>
              <button
                type="button"
                disabled={busy || previewing || passphrase === ""}
                onClick={() => void handlePreview()}
                className="btn btn-sm btn-secondary shrink-0"
              >
                {t("settings.sync.prompt.previewChanges")}
              </button>
            </div>
          </div>
        )}

        {error === "failed" && (
          <p role="alert" className="text-red-700">
            {t("settings.sync.prompt.failed")}
          </p>
        )}

        <div className="flex justify-start">
          <button
            type="button"
            disabled={busy || previewing}
            onClick={() => setShowHistory(true)}
            className="text-xs font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900"
          >
            {t("settings.sync.prompt.browseHistory")}
          </button>
        </div>
      </form>
    </FormModal>
  );
}
