import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { LANGUAGE_LABELS, SUPPORTED_LANGUAGES, type SupportedLanguage } from "../i18n";
import { SWIFTNESS_TUTORIALS, demoVideoUrl, youtubeEmbedUrl } from "./demoVideos";

function currentLanguage(language: string): SupportedLanguage {
  return SUPPORTED_LANGUAGES.find((supported) => supported === language) ?? "en";
}

interface DemoPlayerProps {
  language: SupportedLanguage;
  preload: "metadata" | "none";
  onPlay: (video: HTMLVideoElement) => void;
}

function DemoPlayer({ language, preload, onPlay }: DemoPlayerProps) {
  const { t } = useTranslation();
  return (
    <video
      src={demoVideoUrl(language)}
      lang={language}
      controls
      playsInline
      preload={preload}
      aria-label={t("demo.videoLabel", { language: LANGUAGE_LABELS[language] })}
      onPlay={(event) => onPlay(event.currentTarget)}
      className="aspect-video w-full rounded-xl bg-black object-contain shadow-sm"
    />
  );
}

/** The demo video in the app's language, large, with the other two languages as small players below it. */
export function Demo() {
  const { t, i18n } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const language = currentLanguage(i18n.language);
  const others = SUPPORTED_LANGUAGES.filter((supported) => supported !== language);

  // Three voice-overs at once would be unintelligible, so starting one video stops the others.
  function pauseOthers(playing: HTMLVideoElement) {
    containerRef.current?.querySelectorAll("video").forEach((video) => {
      if (video !== playing) video.pause();
    });
  }

  return (
    <div ref={containerRef} className="flex w-full max-w-3xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{t("demo.title")}</h1>
        <p className="mt-2 text-sm text-slate-600">{t("demo.intro")}</p>
      </div>

      <section aria-labelledby="demo-main-title" className="flex flex-col gap-2">
        <h2 id="demo-main-title" className="text-sm font-semibold text-slate-700">
          {LANGUAGE_LABELS[language]}
        </h2>
        <DemoPlayer key={language} language={language} preload="metadata" onPlay={pauseOthers} />
      </section>

      <section aria-labelledby="demo-others-title" className="flex flex-col gap-3">
        <h2 id="demo-others-title" className="text-sm font-semibold text-slate-700">
          {t("demo.otherTitle")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {others.map((other) => (
            <figure key={other} className="flex flex-col gap-2">
              <DemoPlayer language={other} preload="none" onPlay={pauseOthers} />
              <figcaption className="text-sm font-medium text-slate-700">{LANGUAGE_LABELS[other]}</figcaption>
            </figure>
          ))}
        </div>
      </section>

      <p className="text-xs text-slate-500">{t("demo.note")}</p>

      <section aria-labelledby="demo-presentations-title" className="card flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="demo-presentations-title" className="text-sm font-semibold text-slate-900">
            {t("demo.presentationsCard.title")}
          </h2>
          <p className="mt-1 text-sm text-slate-600">{t("demo.presentationsCard.body")}</p>
        </div>
        <Link to="/presentations" className="btn btn-secondary shrink-0">
          {t("demo.presentationsCard.cta")}
        </Link>
      </section>

      <section aria-labelledby="demo-swiftness-title" className="flex flex-col gap-3 border-t border-slate-200 pt-6">
        <div>
          <h2 id="demo-swiftness-title" className="text-sm font-semibold text-slate-700">
            {t("demo.swiftness.title")}
          </h2>
          <p className="mt-1 text-sm text-slate-600">{t("demo.swiftness.intro")}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {SWIFTNESS_TUTORIALS.map(({ key, youtubeId }) => {
            const title = t(`demo.swiftness.${key}`);
            return (
              <figure key={key} className="flex flex-col gap-2">
                <iframe
                  src={youtubeEmbedUrl(youtubeId)}
                  title={t("demo.swiftness.videoLabel", { title })}
                  loading="lazy"
                  allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                  className="aspect-video w-full rounded-xl border-0 bg-black shadow-sm"
                />
                <figcaption className="text-sm font-medium text-slate-700">{title}</figcaption>
              </figure>
            );
          })}
        </div>
        <p className="text-xs text-slate-500">{t("demo.swiftness.note")}</p>
      </section>
    </div>
  );
}
