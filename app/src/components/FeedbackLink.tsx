import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";

import { BUILD_COMMIT } from "../buildInfo";
import { buildFeedbackMailtoUrl, FEEDBACK_EMAIL } from "./feedbackMailto";

/** Keeps the email address left-to-right when embedded inside RTL prose. */
const isolate = (text: string) => `\u2066${text}\u2069`;

function MailIcon({ className = "h-4 w-4 shrink-0" }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  );
}

function CopyIcon({ className = "h-3.5 w-3.5 shrink-0" }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy when clipboard API is blocked.
    }
  }
  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  document.body.removeChild(textarea);
  return copied;
}

export function FeedbackLink({ variant }: { variant: "footer" | "card" }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const version = BUILD_COMMIT ? BUILD_COMMIT.slice(0, 7) : "dev";
  const subject = t("feedback.emailSubject");
  const body = t("feedback.emailBody", { page: pathname || "/", version });
  const mailtoUrl = buildFeedbackMailtoUrl(subject, body);

  async function handleCopy() {
    if (await copyToClipboard(FEEDBACK_EMAIL)) {
      setCopied(true);
    }
  }

  if (variant === "card") {
    return (
      <section className="card">
        <h2 className="mb-2 text-sm font-semibold text-slate-700">{t("feedback.title")}</h2>
        <p className="mb-3 text-sm text-slate-600">
          {t("feedback.description", { email: isolate(FEEDBACK_EMAIL) })}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <a href={mailtoUrl} className="btn btn-secondary">
            <MailIcon />
            {t("feedback.sendButton")}
          </a>
          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label={t("feedback.copyEmailAria", { email: FEEDBACK_EMAIL })}
            className="btn btn-secondary"
          >
            <CopyIcon className="h-4 w-4 shrink-0" />
            <span aria-live="polite">{copied ? t("feedback.copied") : t("feedback.copyEmail")}</span>
          </button>
          <span
            dir="ltr"
            className="rounded-md bg-slate-100 px-2.5 py-1.5 font-mono text-xs text-slate-700 select-all"
          >
            {FEEDBACK_EMAIL}
          </span>
        </div>
      </section>
    );
  }

  return (
    <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-xs text-slate-500">
      <span className="inline-flex items-center gap-1">
        <MailIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        <span>{t("feedback.footerLabel")}</span>
      </span>
      <a
        href={mailtoUrl}
        dir="ltr"
        className="font-medium text-brand-700 underline-offset-2 hover:text-brand-900 hover:underline"
      >
        {FEEDBACK_EMAIL}
      </a>
      <button
        type="button"
        onClick={() => void handleCopy()}
        aria-label={t("feedback.copyEmailAria", { email: FEEDBACK_EMAIL })}
        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[0.7rem] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
      >
        <CopyIcon className="h-3 w-3 shrink-0" />
        <span aria-live="polite">{copied ? t("feedback.copied") : t("feedback.copyEmail")}</span>
      </button>
    </div>
  );
}
