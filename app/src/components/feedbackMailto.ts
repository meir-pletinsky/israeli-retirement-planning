export const FEEDBACK_EMAIL = "feedback@gimlai.app";

/**
 * Builds an RFC 6068 mailto URL using percent-encoding (%20, not +) and CRLF line breaks so
 * desktop mail clients (Outlook, Windows Mail, Apple Mail) render spaces and new lines cleanly.
 */
export function buildFeedbackMailtoUrl(subject: string, body: string): string {
  const normalizedBody = body.replace(/\r?\n/g, "\r\n");
  return `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(normalizedBody)}`;
}
