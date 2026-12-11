import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";

import { LANGUAGE_LABELS, SUPPORTED_LANGUAGES, type SupportedLanguage } from "../../i18n";
import {
  PRESENTATION_MODULES,
  hasDeckManifest,
  loadDeckManifest,
} from "./presentationsData";
import { SlidePlayer } from "./SlidePlayer";
import type { DeckManifest, PresentationModuleMeta } from "./types";

function toSupportedLanguage(language: string): SupportedLanguage {
  return SUPPORTED_LANGUAGES.find((supported) => supported === language) ?? "en";
}

export interface PresentationsProps {
  modules?: readonly PresentationModuleMeta[];
  hasManifest?: (moduleId: string, language: SupportedLanguage) => boolean;
  loadManifest?: (moduleId: string, language: SupportedLanguage) => Promise<DeckManifest | null>;
  cdnBaseUrl?: string;
}

interface LoadedDeck {
  key: string;
  manifest: DeckManifest | null;
}

export function Presentations({
  modules = PRESENTATION_MODULES,
  hasManifest = hasDeckManifest,
  loadManifest = loadDeckManifest,
  cdnBaseUrl,
}: PresentationsProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { moduleId: routeModuleId } = useParams<{ moduleId?: string }>();

  const uiLanguage = toSupportedLanguage(i18n.language);
  // Scope manual deck-language overrides to the current app UI language so global switches reset cleanly.
  const [languageOverride, setLanguageOverride] = useState<{
    forUi: SupportedLanguage;
    lang: SupportedLanguage;
  } | null>(null);

  const deckLanguage =
    languageOverride && languageOverride.forUi === uiLanguage ? languageOverride.lang : uiLanguage;

  function selectDeckLanguage(lang: SupportedLanguage) {
    setLanguageOverride({ forUi: uiLanguage, lang });
  }

  const activeModule = useMemo(
    () => modules.find((mod) => mod.id === routeModuleId) ?? modules[0],
    [modules, routeModuleId],
  );

  const isSelectedAvailable = activeModule ? hasManifest(activeModule.id, deckLanguage) : false;
  const activeKey = activeModule ? `${activeModule.id}.${deckLanguage}` : "";

  const [loadedDeck, setLoadedDeck] = useState<LoadedDeck | null>(null);

  useEffect(() => {
    if (!activeModule || !isSelectedAvailable) return;

    let cancelled = false;
    const key = `${activeModule.id}.${deckLanguage}`;
    void loadManifest(activeModule.id, deckLanguage)
      .then((loaded) => {
        if (!cancelled) setLoadedDeck({ key, manifest: loaded });
      })
      .catch(() => {
        if (!cancelled) setLoadedDeck({ key, manifest: null });
      });

    return () => {
      cancelled = true;
    };
  }, [activeModule, deckLanguage, isSelectedAvailable, loadManifest]);

  const loading = isSelectedAvailable && loadedDeck?.key !== activeKey;
  // Keep showing the previous language of the same module while the new language manifest resolves,
  // so SlidePlayer stays mounted and preserves the current slide index.
  const activeManifest = isSelectedAvailable
    ? loadedDeck?.key === activeKey
      ? loadedDeck.manifest
      : loadedDeck?.manifest?.moduleId === activeModule?.id
        ? loadedDeck.manifest
        : null
    : null;

  function selectModule(moduleId: string) {
    navigate(`/presentations/${moduleId}`);
  }

  const availableLanguagesForActive = activeModule
    ? SUPPORTED_LANGUAGES.filter((lang) => hasManifest(activeModule.id, lang))
    : [];

  return (
    <div className="flex w-full max-w-5xl flex-col gap-6">
      {/* Page header + deck language switcher */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {t("presentations.title")}
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-600">{t("presentations.intro")}</p>
        </div>

        <div className="flex flex-col gap-1.5 sm:items-end">
          <span className="text-xs font-semibold text-slate-600">
            {t("presentations.languageLabel")}
          </span>
          <div
            role="group"
            aria-label={t("presentations.languageLabel")}
            className="inline-flex rounded-lg border border-slate-200 bg-white p-1 shadow-xs"
          >
            {SUPPORTED_LANGUAGES.map((lang) => {
              const selected = lang === deckLanguage;
              return (
                <button
                  key={lang}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => selectDeckLanguage(lang)}
                  className={clsx(
                    "rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                    selected
                      ? "bg-brand-600 text-white"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                  )}
                >
                  {LANGUAGE_LABELS[lang]}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 5-Module selector */}
      <section aria-labelledby="presentations-modules-heading" className="flex flex-col gap-3">
        <h2 id="presentations-modules-heading" className="text-sm font-semibold text-slate-700">
          {t("presentations.modulesHeading")}
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {modules.map((mod) => {
            const selected = activeModule?.id === mod.id;
            const available = hasManifest(mod.id, deckLanguage);
            const durationSec = mod.durationByLanguage?.[deckLanguage];
            const minutes = durationSec ? Math.max(1, Math.round(durationSec / 60)) : null;

            return (
              <button
                key={mod.id}
                type="button"
                aria-pressed={selected}
                onClick={() => selectModule(mod.id)}
                className={clsx(
                  "flex flex-col gap-2 rounded-[var(--radius-card)] border p-4 text-start transition-colors",
                  selected
                    ? "border-brand-600 bg-brand-50/70 shadow-sm ring-1 ring-brand-600"
                    : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">
                    {mod.title[uiLanguage]}
                  </span>
                  <div className="flex shrink-0 flex-wrap gap-1">
                    {mod.optional && (
                      <span className="chip bg-slate-100 text-slate-600">
                        {t("presentations.optionalBadge")}
                      </span>
                    )}
                    {!available && (
                      <span className="chip bg-amber-100 text-amber-900">
                        {t("presentations.comingSoon")}
                      </span>
                    )}
                  </div>
                </div>
                <p className="line-clamp-3 text-xs leading-relaxed text-slate-600">
                  {mod.summary[uiLanguage]}
                </p>
                <div className="mt-auto flex items-center gap-3 pt-1 text-xs font-medium text-slate-500 tabular-nums">
                  <span>{t("presentations.slideCount", { count: mod.slideCount })}</span>
                  {minutes !== null && (
                    <span>{t("presentations.durationMinutes", { minutes })}</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Active deck player or graceful unavailable state */}
      {activeManifest ? (
        <SlidePlayer
          key={activeManifest.moduleId}
          manifest={activeManifest}
          cdnBaseUrl={cdnBaseUrl}
        />
      ) : loading ? (
        <div role="status" className="card py-12 text-center text-sm text-slate-600">
          {t("presentations.loadingDeck")}
        </div>
      ) : (
        <section className="card flex flex-col items-start gap-3">
          <h2 className="text-base font-semibold text-slate-900">
            {t("presentations.unavailableTitle", { language: LANGUAGE_LABELS[deckLanguage] })}
          </h2>
          <p className="text-sm text-slate-600">{t("presentations.unavailableBody")}</p>
          {availableLanguagesForActive.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {availableLanguagesForActive.map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => selectDeckLanguage(lang)}
                  className="btn btn-secondary btn-sm"
                >
                  {t("presentations.switchAvailableLanguage", {
                    language: LANGUAGE_LABELS[lang],
                  })}
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      <div
        role="note"
        className="rounded-xl border border-amber-200/80 bg-amber-50/70 px-4 py-3 text-xs leading-relaxed text-amber-950"
      >
        <p className="font-semibold">{t("presentations.disclaimerTitle")}</p>
        <p className="mt-0.5">{t("presentations.disclaimerBody")}</p>
      </div>

      <p className="text-xs text-slate-500">{t("presentations.note")}</p>
    </div>
  );
}
