"""Speaker-note parsing, cleaning, and TTS pronunciation helpers."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import re
from typing import Mapping


HEADER_LINE_RE = re.compile(
    r"^\s*(?:Slide|שקופית|Слайд)\s+[^\s—–:\-]+(?:\s*[—–:\-]\s*(.+?))?\s*$",
    re.IGNORECASE,
)

GENERIC_TITLES = {
    "title",
    "title slide",
    "כותרת",
    "שקופית כותרת",
    "титульный слайд",
    "заголовок",
}

DIVIDER_CUE_PATTERNS = [
    re.compile(
        r"\s*\((?:section\s+divider|transition\s+slide)[^)]*\)\s*\.?",
        re.IGNORECASE,
    ),
    re.compile(
        r"\s*\((?:שקופית\s+מעבר|מפריד\s+פרק)[^)]*\)\s*\.?",
        re.IGNORECASE,
    ),
    re.compile(
        r"\s*\((?:разделитель\s+раздела|переходный\s+слайд)[^)]*\)\s*\.?",
        re.IGNORECASE,
    ),
]

SESSION_RE = re.compile(r"session[\s_-]*(\d+)", re.IGNORECASE)
LANG_PAREN_RE = re.compile(r"\((en|he|ru)\)", re.IGNORECASE)
LANG_SUFFIX_RE = re.compile(r"[\s_-](en|he|ru)(?:\.[^.]+)?$", re.IGNORECASE)


@dataclass(frozen=True)
class ParsedNotes:
    title: str
    transcript: str
    spoken_text: str


def normalize_newlines(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n").replace("\x0b", "\n")


def strip_divider_cues(text: str) -> str:
    cleaned = text
    for pattern in DIVIDER_CUE_PATTERNS:
        cleaned = pattern.sub("", cleaned)
    return cleaned


def _clean_paragraph(paragraph: str) -> str:
    cleaned = strip_divider_cues(paragraph)
    cleaned = re.sub(r"[ \t]+", " ", cleaned).strip()
    cleaned = re.sub(r"\s+([.,!?;:])", r"\1", cleaned)
    return cleaned


def parse_speaker_notes(
    raw_notes: str,
    *,
    fallback_title: str = "",
    slide_number: int = 1,
    strip_headers: bool = True,
    lang: str = "en",
    pronunciations: Mapping[str, Mapping[str, str]] | None = None,
) -> ParsedNotes:
    """Extract clean slide title, human transcript, and TTS spoken text."""
    normalized = normalize_newlines(raw_notes or "").strip()
    lines = [line.strip() for line in normalized.split("\n")]

    extracted_title = ""
    body_lines: list[str] = []
    first_non_empty_seen = False

    for line in lines:
        if not line:
            if body_lines and body_lines[-1] != "":
                body_lines.append("")
            continue

        if not first_non_empty_seen:
            first_non_empty_seen = True
            header_match = HEADER_LINE_RE.match(line)
            if header_match:
                candidate = (header_match.group(1) or "").strip()
                if candidate and candidate.lower() not in GENERIC_TITLES:
                    extracted_title = candidate
                if strip_headers:
                    continue

        body_lines.append(line)

    # Trim trailing empty lines and standalone numeric slide-number footers.
    while body_lines and body_lines[-1] == "":
        body_lines.pop()
    if len(body_lines) > 1 and body_lines[-1].isdigit():
        body_lines.pop()
        while body_lines and body_lines[-1] == "":
            body_lines.pop()

    # Rebuild paragraphs separated by blank lines.
    paragraphs: list[str] = []
    current: list[str] = []
    for line in body_lines:
        if line == "":
            if current:
                paragraphs.append(" ".join(current))
                current = []
        else:
            current.append(line)
    if current:
        paragraphs.append(" ".join(current))

    cleaned_paragraphs = [p for p in (_clean_paragraph(p) for p in paragraphs) if p]
    transcript = "\n\n".join(cleaned_paragraphs)

    title = (
        extracted_title
        or fallback_title.strip()
        or f"Slide {slide_number}"
    )

    spoken_text = apply_pronunciations(transcript, lang, pronunciations)
    return ParsedNotes(title=title, transcript=transcript, spoken_text=spoken_text)


def apply_pronunciations(
    text: str,
    lang: str,
    pronunciations: Mapping[str, Mapping[str, str]] | None,
) -> str:
    """Apply language-specific TTS pronunciation overrides without altering transcript."""
    if not text or not pronunciations:
        return text

    lang_map = pronunciations.get(lang.lower())
    if not lang_map:
        return text

    result = text
    for term in sorted(lang_map.keys(), key=len, reverse=True):
        replacement = lang_map[term]
        if not term:
            continue
        # Word-like terms require non-word boundaries; symbol terms (e.g. ₪) replace directly.
        if re.search(r"\w", term):
            pattern = re.compile(
                rf"(?<!\w){re.escape(term)}(?!\w)",
                re.IGNORECASE if lang.lower() == "en" else 0,
            )
            result = pattern.sub(replacement, result)
        else:
            result = result.replace(term, replacement)

    return re.sub(r"[ \t]+", " ", result).strip()


def infer_module_and_lang(pptx_path: Path) -> tuple[str | None, str | None]:
    """Infer module slug (e.g. session-1) and language code from a PPTX filename."""
    stem = pptx_path.stem

    module_slug: str | None = None
    session_match = SESSION_RE.search(stem)
    if session_match:
        module_slug = f"session-{int(session_match.group(1))}"

    lang_code: str | None = None
    paren_match = LANG_PAREN_RE.search(stem)
    if paren_match:
        lang_code = paren_match.group(1).lower()
    else:
        suffix_match = LANG_SUFFIX_RE.search(stem)
        if suffix_match:
            lang_code = suffix_match.group(1).lower()

    return module_slug, lang_code
