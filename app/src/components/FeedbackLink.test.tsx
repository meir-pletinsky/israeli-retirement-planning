import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import i18n from "../i18n";
import { FeedbackLink } from "./FeedbackLink";
import { buildFeedbackMailtoUrl, FEEDBACK_EMAIL } from "./feedbackMailto";

vi.mock("../buildInfo", () => ({
  BUILD_COMMIT: "f24c949a1b2c3d4e5f60718293a4b5c6d7e8f901",
  BUILD_TIME: new Date(2026, 10, 9, 11, 33).toISOString(),
}));

afterEach(async () => {
  await i18n.changeLanguage("en");
  vi.restoreAllMocks();
});

function renderFeedback(variant: "footer" | "card", route: string) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <FeedbackLink variant={variant} />
    </MemoryRouter>,
  );
}

describe("buildFeedbackMailtoUrl", () => {
  it("percent-encodes spaces (without +) and normalizes line breaks to CRLF", () => {
    const url = buildFeedbackMailtoUrl("App Feedback", "Line 1\nLine 2");
    expect(url).toBe("mailto:feedback@gimlai.app?subject=App%20Feedback&body=Line%201%0D%0ALine%202");
    expect(url).not.toContain("+");
  });
});

describe("FeedbackLink", () => {
  it("shows the visible email address and mailto link with Bug / Suggestion / Question categories in footer mode", () => {
    renderFeedback("footer", "/projections");

    const link = screen.getByRole("link", { name: FEEDBACK_EMAIL });
    expect(link).toHaveAttribute("dir", "ltr");

    const href = link.getAttribute("href") ?? "";
    expect(href).toMatch(/^mailto:feedback@gimlai\.app\?subject=.*&body=/);

    const [, query] = href.split("?");
    const params = Object.fromEntries(
      query.split("&").map((pair) => {
        const [k, v] = pair.split("=");
        return [k, decodeURIComponent(v)];
      }),
    );

    expect(params.subject).toBe("Israeli Retirement Planning — Feedback");
    expect(params.body).toContain("Bug / Suggestion / Question");
    expect(params.body).toContain("Page: /projections");
    expect(params.body).toContain("Version: f24c949");
  });

  it("renders a Settings card with visible email, mailto action, and clipboard copy", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    renderFeedback("card", "/settings");

    expect(screen.getByRole("heading", { name: "Feedback" })).toBeInTheDocument();
    expect(screen.getByText(FEEDBACK_EMAIL)).toHaveAttribute("dir", "ltr");

    const sendLink = screen.getByRole("link", { name: "Send feedback" });
    expect(sendLink.getAttribute("href")).toContain("mailto:feedback@gimlai.app?");

    await user.click(screen.getByRole("button", { name: `Copy ${FEEDBACK_EMAIL}` }));
    expect(writeText).toHaveBeenCalledWith(FEEDBACK_EMAIL);
    expect(screen.getByText("Copied")).toBeInTheDocument();
  });

  it("localizes subject and categories for Hebrew and Russian while keeping the email LTR", async () => {
    await i18n.changeLanguage("he");
    const { unmount } = renderFeedback("footer", "/dashboard");

    const heLink = screen.getByRole("link", { name: FEEDBACK_EMAIL });
    expect(heLink).toHaveAttribute("dir", "ltr");
    expect(decodeURIComponent(heLink.getAttribute("href") ?? "")).toContain("תקלה / הצעה / שאלה");
    unmount();

    await i18n.changeLanguage("ru");
    renderFeedback("footer", "/dashboard");

    const ruLink = screen.getByRole("link", { name: FEEDBACK_EMAIL });
    expect(ruLink).toHaveAttribute("dir", "ltr");
    expect(decodeURIComponent(ruLink.getAttribute("href") ?? "")).toContain("Ошибка / Предложение / Вопрос");
  });
});
