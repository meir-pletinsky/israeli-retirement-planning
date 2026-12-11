import clsx from "clsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { isRtl } from "../../i18n";
import { formatDuration, presentationAssetUrl } from "./presentationsData";
import type { DeckManifest } from "./types";

const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

export interface SlidePlayerProps {
  manifest: DeckManifest;
  cdnBaseUrl?: string;
}

interface MediaStatus {
  slideKey: string;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  imageError: boolean;
  audioError: boolean;
}

export function SlidePlayer({ manifest, cdnBaseUrl }: SlidePlayerProps) {
  const { t, i18n } = useTranslation();
  const uiRtl = isRtl(i18n.language);
  const deckRtl = isRtl(manifest.language);

  const stageRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const shouldResumeOnSlideChangeRef = useRef(false);

  const [slideIndex, setSlideIndex] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [showTranscript, setShowTranscript] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const totalSlides = manifest.slides.length;
  const safeIndex = Math.min(slideIndex, Math.max(0, totalSlides - 1));
  const slide = manifest.slides[safeIndex];
  const slideKey = `${manifest.moduleId}:${manifest.language}:${safeIndex}`;

  const [media, setMedia] = useState<MediaStatus>({
    slideKey,
    currentTime: 0,
    duration: slide?.durationSec ?? 0,
    isPlaying: false,
    imageError: false,
    audioError: false,
  });

  // Derive per-slide media state from slideKey so switching slides/languages resets without setState-in-effect.
  const isCurrentMedia = media.slideKey === slideKey;
  const currentTime = isCurrentMedia ? media.currentTime : 0;
  const audioDuration = isCurrentMedia ? media.duration : (slide?.durationSec ?? 0);
  const isPlaying = isCurrentMedia ? media.isPlaying : false;
  const imageError = isCurrentMedia ? media.imageError : false;
  const audioError = isCurrentMedia ? media.audioError : false;

  const updateMedia = useCallback(
    (patch: Partial<Omit<MediaStatus, "slideKey">>) => {
      setMedia((prev) => {
        const base: MediaStatus =
          prev.slideKey === slideKey
            ? prev
            : {
                slideKey,
                currentTime: 0,
                duration: slide?.durationSec ?? 0,
                isPlaying: false,
                imageError: false,
                audioError: false,
              };
        return { ...base, ...patch };
      });
    },
    [slideKey, slide?.durationSec],
  );

  const imageUrl = slide ? presentationAssetUrl(slide.image, cdnBaseUrl) : "";
  const audioUrl = slide?.audio ? presentationAssetUrl(slide.audio, cdnBaseUrl) : null;
  const pptxUrl = manifest.pptx ? presentationAssetUrl(manifest.pptx, cdnBaseUrl) : null;
  const effectiveDuration = audioDuration > 0 ? audioDuration : (slide?.durationSec ?? 0);

  // Preload the next slide's image for instant transitions.
  useEffect(() => {
    const nextSlide = manifest.slides[safeIndex + 1];
    if (!nextSlide) return;
    const preloader = new Image();
    preloader.src = presentationAssetUrl(nextSlide.image, cdnBaseUrl);
  }, [manifest.slides, safeIndex, cdnBaseUrl]);

  // Keep HTMLAudioElement synced with playback rate and auto-advance resume intent.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = playbackRate;

    if (!audioUrl) {
      shouldResumeOnSlideChangeRef.current = false;
      return;
    }

    if (shouldResumeOnSlideChangeRef.current) {
      shouldResumeOnSlideChangeRef.current = false;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => updateMedia({ isPlaying: false }));
      }
    }
  }, [slideKey, audioUrl, playbackRate, updateMedia]);

  // Track browser fullscreen state.
  useEffect(() => {
    function handleFullscreenChange() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  const goToSlide = useCallback(
    (nextIndex: number, keepPlaying = false) => {
      const clamped = Math.max(0, Math.min(totalSlides - 1, nextIndex));
      if (clamped === safeIndex) return;
      shouldResumeOnSlideChangeRef.current = keepPlaying;
      setSlideIndex(clamped);
    },
    [safeIndex, totalSlides],
  );

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !audioUrl) return;
    if (audio.paused) {
      audio.playbackRate = playbackRate;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => updateMedia({ isPlaying: false }));
      }
    } else {
      audio.pause();
    }
  }, [audioUrl, playbackRate, updateMedia]);

  function handleSeek(nextSec: number) {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = nextSec;
    updateMedia({ currentTime: nextSec });
  }

  function handleEnded() {
    if (autoAdvance && safeIndex < totalSlides - 1) {
      goToSlide(safeIndex + 1, true);
    } else {
      updateMedia({ isPlaying: false });
    }
  }

  function toggleFullscreen() {
    const el = stageRef.current;
    if (!el) return;
    if (!document.fullscreenElement && typeof el.requestFullscreen === "function") {
      void el.requestFullscreen().catch(() => {});
    } else if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
      void document.exitFullscreen().catch(() => {});
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement | null;
    if (target && ["INPUT", "SELECT", "TEXTAREA", "BUTTON", "A"].includes(target.tagName)) {
      return;
    }
    if (event.key === " " || event.code === "Space") {
      event.preventDefault();
      togglePlay();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      goToSlide(uiRtl ? safeIndex - 1 : safeIndex + 1, isPlaying);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      goToSlide(uiRtl ? safeIndex + 1 : safeIndex - 1, isPlaying);
    }
  }

  if (!slide) return null;

  const canGoPrev = safeIndex > 0;
  const canGoNext = safeIndex < totalSlides - 1;
  const supportsFullscreen = typeof document !== "undefined" && Boolean(document.fullscreenEnabled);

  return (
    <section
      aria-label={t("presentations.playerRegion")}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="card flex flex-col gap-4 focus-visible:outline-3 focus-visible:outline-brand-600"
    >
      {/* Slide header bar */}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-700 tabular-nums">
            {t("presentations.slideOf", { current: slide.index, total: totalSlides })}
          </p>
          <h2
            lang={manifest.language}
            dir={deckRtl ? "rtl" : "ltr"}
            className="mt-0.5 text-lg font-semibold text-slate-900"
          >
            {slide.title}
          </h2>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {pptxUrl && (
            <a
              href={pptxUrl}
              download={manifest.pptxFileName ?? `${manifest.moduleId}-${manifest.language}.pptx`}
              className="btn btn-secondary btn-sm"
            >
              {t("presentations.downloadPptx")}
            </a>
          )}
          {supportsFullscreen && (
            <button
              type="button"
              onClick={toggleFullscreen}
              className="btn btn-secondary btn-sm"
            >
              {isFullscreen ? t("presentations.exitFullscreen") : t("presentations.fullscreen")}
            </button>
          )}
        </div>
      </div>

      {/* 16:9 slide visual stage */}
      <div
        ref={stageRef}
        className={clsx(
          "relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-900",
          isFullscreen && "rounded-none border-0",
        )}
      >
        {!imageError ? (
          <img
            key={imageUrl}
            src={imageUrl}
            alt={t("presentations.slideImageAlt", { index: slide.index, title: slide.title })}
            onError={() => updateMedia({ imageError: true })}
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="flex max-w-md flex-col items-center gap-2 px-6 text-center text-sm text-slate-200">
            <p className="font-medium">{t("presentations.imageLoadError")}</p>
            <p
              lang={manifest.language}
              dir={deckRtl ? "rtl" : "ltr"}
              className="text-xs text-slate-400"
            >
              {slide.title}
            </p>
          </div>
        )}
      </div>

      {/* Managed HTML5 audio element */}
      <audio
        ref={audioRef}
        key={audioUrl ?? `no-audio-${slideKey}`}
        src={audioUrl ?? undefined}
        preload="metadata"
        onPlay={() => updateMedia({ isPlaying: true })}
        onPause={() => updateMedia({ isPlaying: false })}
        onTimeUpdate={(e) => updateMedia({ currentTime: e.currentTarget.currentTime })}
        onLoadedMetadata={(e) => {
          const dur = e.currentTarget.duration;
          if (Number.isFinite(dur) && dur > 0) updateMedia({ duration: dur });
          e.currentTarget.playbackRate = playbackRate;
        }}
        onEnded={handleEnded}
        onError={() => updateMedia({ audioError: true, isPlaying: false })}
      />

      {/* Audio scrubber */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-3">
          <span className="w-11 text-xs font-medium text-slate-600 tabular-nums">
            {formatDuration(currentTime)}
          </span>
          <input
            type="range"
            min={0}
            max={effectiveDuration > 0 ? effectiveDuration : 1}
            step={0.1}
            value={Math.min(currentTime, effectiveDuration > 0 ? effectiveDuration : 1)}
            disabled={!audioUrl || audioError}
            aria-label={t("presentations.seekLabel")}
            onChange={(e) => handleSeek(Number(e.target.value))}
            className="h-2 flex-1 cursor-pointer accent-brand-600 disabled:cursor-not-allowed disabled:opacity-50"
          />
          <span className="w-11 text-end text-xs font-medium text-slate-600 tabular-nums">
            {formatDuration(effectiveDuration)}
          </span>
        </div>
        {!audioUrl && (
          <p className="text-xs text-slate-500">{t("presentations.noAudioSlide")}</p>
        )}
        {audioError && (
          <p role="alert" className="text-xs text-amber-800">
            {t("presentations.audioLoadError")}
          </p>
        )}
      </div>

      {/* Transport & playback controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => goToSlide(safeIndex - 1, isPlaying)}
            disabled={!canGoPrev}
            className="btn btn-secondary btn-sm"
          >
            {t("presentations.previousSlide")}
          </button>
          <button
            type="button"
            onClick={togglePlay}
            disabled={!audioUrl}
            className="btn btn-primary btn-sm min-w-24"
          >
            {isPlaying ? t("presentations.pause") : t("presentations.play")}
          </button>
          <button
            type="button"
            onClick={() => goToSlide(safeIndex + 1, isPlaying)}
            disabled={!canGoNext}
            className="btn btn-secondary btn-sm"
          >
            {t("presentations.nextSlide")}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <span>{t("presentations.speedLabel")}</span>
            <select
              aria-label={t("presentations.speedLabel")}
              value={playbackRate}
              onChange={(e) => setPlaybackRate(Number(e.target.value))}
              className="field-control px-2 py-1 text-xs tabular-nums"
            >
              {PLAYBACK_SPEEDS.map((speed) => (
                <option key={speed} value={speed}>
                  {speed}×
                </option>
              ))}
            </select>
          </label>

          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={autoAdvance}
              onChange={(e) => setAutoAdvance(e.target.checked)}
            />
            <span>{t("presentations.autoAdvance")}</span>
          </label>

          <button
            type="button"
            aria-expanded={showTranscript}
            onClick={() => setShowTranscript((prev) => !prev)}
            className="btn btn-secondary btn-sm"
          >
            {showTranscript ? t("presentations.hideTranscript") : t("presentations.showTranscript")}
          </button>
        </div>
      </div>

      {/* Collapsible speaker notes / transcript */}
      {showTranscript && (
        <div
          lang={manifest.language}
          dir={deckRtl ? "rtl" : "ltr"}
          className="rounded-xl border border-slate-200 bg-slate-50 p-4"
        >
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {t("presentations.transcriptHeading")}
          </h3>
          {slide.transcript ? (
            <div className="mt-2 space-y-2 text-sm leading-relaxed text-slate-800">
              {slide.transcript.split(/\n\n+/).map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-sm text-slate-500">{t("presentations.noTranscript")}</p>
          )}
        </div>
      )}

      {/* Slide jump list */}
      <details className="rounded-xl border border-slate-200 bg-slate-50/70">
        <summary className="cursor-pointer select-none px-4 py-2.5 text-sm font-semibold text-slate-800">
          {t("presentations.slideListHeading")} ({totalSlides})
        </summary>
        <ol
          lang={manifest.language}
          dir={deckRtl ? "rtl" : "ltr"}
          className="grid max-h-64 gap-1 overflow-y-auto border-t border-slate-200 p-2 sm:grid-cols-2"
        >
          {manifest.slides.map((entry, idx) => {
            const active = idx === safeIndex;
            return (
              <li key={entry.index}>
                <button
                  type="button"
                  aria-current={active ? "step" : undefined}
                  onClick={() => goToSlide(idx, isPlaying)}
                  className={clsx(
                    "flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-start text-xs transition-colors",
                    active
                      ? "bg-brand-100 font-semibold text-brand-900"
                      : "text-slate-700 hover:bg-white",
                  )}
                >
                  <span className="min-w-0 truncate">
                    <span className="me-1.5 font-semibold tabular-nums">{entry.index}.</span>
                    {entry.title}
                  </span>
                  {entry.durationSec > 0 && (
                    <span className="shrink-0 text-slate-500 tabular-nums">
                      {formatDuration(entry.durationSec)}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      </details>

      <p className="text-xs text-slate-500">{t("presentations.keyboardHint")}</p>
    </section>
  );
}
