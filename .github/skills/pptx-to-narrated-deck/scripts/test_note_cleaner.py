"""Unit tests for note_cleaner.py."""

from pathlib import Path
import unittest

from note_cleaner import apply_pronunciations, infer_module_and_lang, parse_speaker_notes


class NoteCleanerTests(unittest.TestCase):
    def test_strips_english_header_and_uses_fallback_for_generic_title(self) -> None:
        raw = "Slide 0.1 — Title\n\nWelcome everyone. This is session one."
        parsed = parse_speaker_notes(
            raw,
            fallback_title="Your Pension in Israel",
            slide_number=1,
            lang="en",
        )
        self.assertEqual(parsed.title, "Your Pension in Israel")
        self.assertEqual(parsed.transcript, "Welcome everyone. This is session one.")
        self.assertEqual(parsed.spoken_text, parsed.transcript)

    def test_extracts_specific_title_from_hebrew_header(self) -> None:
        raw = "שקופית 0.2 — למה זה שווה שעה מתשומת הלב שלכם\nכדאי לחשוב על זה כמו על מסע ארוך."
        parsed = parse_speaker_notes(raw, fallback_title="Fallback", slide_number=2, lang="he")
        self.assertEqual(parsed.title, "למה זה שווה שעה מתשומת הלב שלכם")
        self.assertEqual(parsed.transcript, "כדאי לחשוב על זה כמו על מסע ארוך.")

    def test_strips_russian_section_divider_cue(self) -> None:
        raw = (
            "Модуль 7 — Дополнительные пенсионные темы (разделитель раздела для слайдов 7.1.1 – 7.3.6).\n\n"
            "Дополнительные углубленные темы для занятия 5."
        )
        parsed = parse_speaker_notes(raw, fallback_title="Модуль 7", slide_number=2, lang="ru")
        self.assertNotIn("разделитель раздела", parsed.transcript)
        self.assertIn("Модуль 7 — Дополнительные пенсионные темы", parsed.transcript)
        self.assertIn("Дополнительные углубленные темы для занятия 5.", parsed.transcript)

    def test_strips_hebrew_section_divider_cue(self) -> None:
        raw = "פרק 2 — מוצרי פרישה (פנסיה) (שקופית מעבר לשקופיות 2.1.1 עד 2.5.3)."
        parsed = parse_speaker_notes(raw, fallback_title="פרק 2", slide_number=2, lang="he")
        self.assertEqual(parsed.transcript, "פרק 2 — מוצרי פרישה (פנסיה)")

    def test_applies_pronunciations_only_to_spoken_text(self) -> None:
        raw = "Slide 1.2 — Fees\n\nYou deposit 1,000 NIS into Keren Pensia."
        overrides = {"en": {"NIS": "shekels", "Keren Pensia": "Keren Pensya"}}
        parsed = parse_speaker_notes(raw, lang="en", pronunciations=overrides)
        self.assertEqual(parsed.title, "Fees")
        self.assertEqual(parsed.transcript, "You deposit 1,000 NIS into Keren Pensia.")
        self.assertEqual(parsed.spoken_text, "You deposit 1,000 shekels into Keren Pensya.")

    def test_keep_headers_option_preserves_header_line(self) -> None:
        raw = "Slide 0.2 — Why this matters\n\nBody text here."
        parsed = parse_speaker_notes(raw, strip_headers=False, lang="en")
        self.assertIn("Slide 0.2 — Why this matters", parsed.transcript)

    def test_pronunciation_respects_word_boundaries(self) -> None:
        overrides = {"en": {"NIS": "shekels"}}
        out = apply_pronunciations("Tennis costs 50 NIS.", "en", overrides)
        self.assertEqual(out, "Tennis costs 50 shekels.")

    def test_infers_module_and_language_from_sample_filenames(self) -> None:
        self.assertEqual(
            infer_module_and_lang(Path("Your Pension in Israel - Session 3 - Savings products (HE).pptx")),
            ("session-3", "he"),
        )
        self.assertEqual(
            infer_module_and_lang(Path("Your Pension in Israel - Session 5 - Extra topics (RU).pptx")),
            ("session-5", "ru"),
        )


if __name__ == "__main__":
    unittest.main()
