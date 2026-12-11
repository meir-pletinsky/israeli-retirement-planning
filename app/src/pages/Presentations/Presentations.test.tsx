import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n, { type SupportedLanguage } from "../../i18n";
import { clearAllData } from "../../storage/db";
import { renderWithProviders } from "../../test/renderWithProviders";
import { Presentations } from "./Presentations";
import { formatDuration, presentationAssetUrl } from "./presentationsData";
import type { DeckManifest, PresentationModuleMeta } from "./types";

const TEST_MODULES: PresentationModuleMeta[] = [
  {
    id: "session-1",
    order: 1,
    title: {
      en: "Session 1: The basics",
      ru: "Занятие 1: Основы",
      he: "מפגש 1: היסודות",
    },
    summary: {
      en: "Core pension terms and payslip breakdown.",
      ru: "Основные термины и расчётный лист.",
      he: "מונחי יסוד ותלוש שכר.",
    },
    slideCount: 2,
    availableLanguages: ["en", "he"],
    durationByLanguage: { en: 90, he: 85 },
  },
  {
    id: "session-2",
    order: 2,
    title: {
      en: "Session 2: Pension products",
      ru: "Занятие 2: Пенсионные продукты",
      he: "מפגש 2: מוצרי פנסיה",
    },
    summary: {
      en: "Comprehensive funds and managers' insurance.",
      ru: "Пенсионные фонды и страхование менеджеров.",
      he: "קרנות פנסיה וביטוח מנהלים.",
    },
    slideCount: 36,
    availableLanguages: [],
  },
];

const DECKS: Record<string, DeckManifest> = {
  "session-1.en": {
    schemaVersion: 1,
    moduleId: "session-1",
    language: "en",
    title: "Your Pension in Israel",
    voice: "en-US-AriaNeural",
    generatedAt: "2026-12-11T12:00:00Z",
    slideWidth: 1600,
    slideHeight: 900,
    totalDurationSec: 90,
    pptx: "session-1/en/session-1-en.pptx",
    pptxFileName: "Your Pension in Israel - Session 1 - The basics (EN).pptx",
    slides: [
      {
        index: 1,
        title: "Your Pension in Israel",
        image: "session-1/en/slides/slide-01.webp",
        audio: "session-1/en/audio/slide-01.mp3",
        durationSec: 40,
        transcript: "Welcome everyone to Session 1.",
      },
      {
        index: 2,
        title: "Why this matters",
        image: "session-1/en/slides/slide-02.webp",
        audio: "session-1/en/audio/slide-02.mp3",
        durationSec: 50,
        transcript: "Forty years of saving fund twenty to thirty years of retirement.",
      },
    ],
  },
  "session-1.he": {
    schemaVersion: 1,
    moduleId: "session-1",
    language: "he",
    title: "הפנסיה שלכם בישראל",
    voice: "he-IL-HilaNeural",
    generatedAt: "2026-12-11T12:00:00Z",
    slideWidth: 1600,
    slideHeight: 900,
    totalDurationSec: 85,
    slides: [
      {
        index: 1,
        title: "הפנסיה שלכם בישראל",
        image: "session-1/he/slides/slide-01.webp",
        audio: "session-1/he/audio/slide-01.mp3",
        durationSec: 45,
        transcript: "ברוכים הבאים למפגש הראשון.",
      },
      {
        index: 2,
        title: "למה זה חשוב",
        image: "session-1/he/slides/slide-02.webp",
        audio: "session-1/he/audio/slide-02.mp3",
        durationSec: 40,
        transcript: "ארבעים שנות חיסכון מממנות עשרים עד שלושים שנות פרישה.",
      },
    ],
  },
};

function renderPresentations(route = "/presentations") {
  const hasManifest = (moduleId: string, lang: SupportedLanguage) =>
    Boolean(DECKS[`${moduleId}.${lang}`]);
  const loadManifest = async (moduleId: string, lang: SupportedLanguage) =>
    DECKS[`${moduleId}.${lang}`] ?? null;

  return renderWithProviders(
    <Routes>
      <Route
        path="/presentations"
        element={
          <Presentations
            modules={TEST_MODULES}
            hasManifest={hasManifest}
            loadManifest={loadManifest}
            cdnBaseUrl="https://demos.gimlai.app/presentations"
          />
        }
      />
      <Route
        path="/presentations/:moduleId"
        element={
          <Presentations
            modules={TEST_MODULES}
            hasManifest={hasManifest}
            loadManifest={loadManifest}
            cdnBaseUrl="https://demos.gimlai.app/presentations"
          />
        }
      />
    </Routes>,
    { route },
  );
}

beforeEach(async () => {
  await clearAllData();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});

afterEach(async () => {
  await i18n.changeLanguage("en");
  vi.restoreAllMocks();
});

describe("Presentations helpers", () => {
  it("builds CDN URLs without duplicate slashes", () => {
    expect(
      presentationAssetUrl("session-1/en/slides/slide-01.webp", "https://demos.gimlai.app/presentations/"),
    ).toBe("https://demos.gimlai.app/presentations/session-1/en/slides/slide-01.webp");
  });

  it("formats durations in m:ss", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(742.8)).toBe("12:22");
  });
});

describe("Presentations page", () => {
  it("renders the active deck with CDN slide image, audio source, and privacy note", async () => {
    renderPresentations();

    expect(await screen.findByRole("heading", { level: 1, name: "Education" })).toBeInTheDocument();
    const img = await screen.findByRole("img", { name: "Slide 1: Your Pension in Israel" });
    expect(img).toHaveAttribute(
      "src",
      "https://demos.gimlai.app/presentations/session-1/en/slides/slide-01.webp",
    );

    const audio = document.querySelector("audio") as HTMLAudioElement;
    expect(audio).toHaveAttribute(
      "src",
      "https://demos.gimlai.app/presentations/session-1/en/audio/slide-01.mp3",
    );
    expect(screen.getByText(/streamed from demos\.gimlai\.app/)).toHaveTextContent(
      "Nothing from your plan is sent.",
    );

    // Educational disclaimer matching the PPTX decks
    const disclaimer = screen.getByRole("note");
    expect(disclaimer).toHaveTextContent("For educational purposes only.");
    expect(disclaimer).toHaveTextContent(
      "Information is general and correct as of December 2026. It is not personal financial advice.",
    );

    // Original PPTX download link pointing to CDN
    const downloadLink = screen.getByRole("link", { name: "Download PPTX" });
    expect(downloadLink).toHaveAttribute(
      "href",
      "https://demos.gimlai.app/presentations/session-1/en/session-1-en.pptx",
    );
    expect(downloadLink).toHaveAttribute(
      "download",
      "Your Pension in Israel - Session 1 - The basics (EN).pptx",
    );
  });

  it("navigates between slides, toggles speaker notes, and switches to Hebrew RTL deck", async () => {
    const user = userEvent.setup();
    renderPresentations();

    await screen.findByRole("img", { name: "Slide 1: Your Pension in Israel" });

    // Navigate to slide 2
    await user.click(screen.getByRole("button", { name: "Next slide" }));
    expect(await screen.findByRole("img", { name: "Slide 2: Why this matters" })).toBeInTheDocument();

    // Open speaker notes transcript
    await user.click(screen.getByRole("button", { name: "Show speaker notes" }));
    expect(screen.getByText("Forty years of saving fund twenty to thirty years of retirement.")).toBeInTheDocument();

    // Switch deck language to Hebrew independently of the English app UI
    const langGroup = screen.getByRole("group", { name: "Presentation language" });
    await user.click(within(langGroup).getByRole("button", { name: "עברית" }));

    // Slide index is preserved on the same module and rendered with RTL attributes
    const heHeading = await screen.findByRole("heading", { level: 2, name: "למה זה חשוב" });
    expect(heHeading).toHaveAttribute("dir", "rtl");
    expect(heHeading).toHaveAttribute("lang", "he");
    expect(screen.getByRole("img", { name: "Slide 2: למה זה חשוב" })).toHaveAttribute(
      "src",
      "https://demos.gimlai.app/presentations/session-1/he/slides/slide-02.webp",
    );
    expect(screen.queryByRole("link", { name: "Download PPTX" })).not.toBeInTheDocument();
  });

  it("auto-advances to the next slide when audio ends and preserves playback speed", async () => {
    const user = userEvent.setup();
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});

    renderPresentations();
    await screen.findByRole("img", { name: "Slide 1: Your Pension in Israel" });

    // Change speed to 1.5x
    await user.selectOptions(screen.getByRole("combobox", { name: "Playback speed" }), "1.5");
    const audio1 = document.querySelector("audio") as HTMLAudioElement;
    expect(audio1.playbackRate).toBe(1.5);

    // Simulate audio ending on slide 1 -> auto-advances to slide 2 and resumes playback
    fireEvent.ended(audio1);

    expect(await screen.findByRole("img", { name: "Slide 2: Why this matters" })).toBeInTheDocument();
    await waitFor(() => {
      const audio2 = document.querySelector("audio") as HTMLAudioElement;
      expect(audio2.playbackRate).toBe(1.5);
    });
    expect(playSpy).toHaveBeenCalled();
  });

  it("shows a friendly unavailable state for unpublished sessions and offers available languages when only one is missing", async () => {
    const user = userEvent.setup();
    renderPresentations();
    await screen.findByRole("img", { name: "Slide 1: Your Pension in Israel" });

    // Switch session-1 to Russian (not in TEST DECKS, while EN and HE are available)
    const langGroup = screen.getByRole("group", { name: "Presentation language" });
    await user.click(within(langGroup).getByRole("button", { name: "Русский" }));

    expect(
      await screen.findByRole("heading", {
        level: 2,
        name: "This session is not published yet in Русский",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Watch in English" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Watch in עברית" })).toBeInTheDocument();

    // Switch to Session 2 (unpublished in all languages)
    await user.click(screen.getByRole("button", { name: /Session 2: Pension products/ }));
    expect(
      await screen.findByRole("heading", {
        level: 2,
        name: "This session is not published yet in Русский",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Watch in/ })).not.toBeInTheDocument();
  });
});
