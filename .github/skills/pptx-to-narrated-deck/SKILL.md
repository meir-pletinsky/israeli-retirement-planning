---
name: pptx-to-narrated-deck
description: Convert a single PowerPoint (.pptx) file into Cloudflare-ready WebP slide images, edge-tts MP3 narration tracks, and a lightweight JSON manifest for the Presentations page on Windows 11.
---

# PPTX to Narrated Deck (Windows 11 Local Skill)

Use this skill when converting or updating **one `.pptx` presentation file at a time** into web-ready narrated deck artifacts for the app's `/presentations` page.

All generation runs **locally on demand on Windows 11** (never in CI/CD). Slide images (`.webp`) and audio narration (`.mp3`) are written to a clean upload folder for Cloudflare CDN (`https://demos.gimlai.app/presentations`), while only the lightweight JSON manifest is committed to the repository.

## Prerequisites (Windows 11)

- Microsoft PowerPoint desktop installed (used via COM automation so Hebrew RTL, fonts, and layouts render pixel-perfectly).
- Python 3.10+ with dependencies installed once:

```powershell
python -m pip install -r .github/skills/pptx-to-narrated-deck/scripts/requirements.txt
```

## Single-File Workflow

1. **Dry-run inspection (recommended first)** — verify module slug, language, extracted titles, and cleaned narration text without launching PowerPoint or calling TTS:

```powershell
python .github/skills/pptx-to-narrated-deck/scripts/generate_deck.py `
  --input "D:\israeli-retirement-planning\israeli-pension-products-presentation\Your Pension in Israel - Session 1 - The basics (EN).pptx" `
  --dry-run
```

2. **Generate slides, audio, and manifest** for one `.pptx`:

```powershell
python .github/skills/pptx-to-narrated-deck/scripts/generate_deck.py `
  --input "D:\israeli-retirement-planning\israeli-pension-products-presentation\Your Pension in Israel - Session 1 - The basics (EN).pptx"
```

The script automatically:
- Infers `--module` (e.g., `session-1` .. `session-5`) and `--lang` (`en`, `ru`, `he`) from the filename (override explicitly if needed).
- Exports slides via PowerPoint COM at 1600×900 (16:9) and converts them to `.webp` under `presentations-cdn-out/<module>/<lang>/slides/slide-XX.webp`.
- Extracts speaker notes via `python-pptx`, strips leading `Slide X.Y — ...` / `שקופית ...` / `Слайд ...` header lines (using them as slide titles) and parenthetical divider cues, and applies optional pronunciation overrides from `scripts/pronunciations.json` for TTS only (keeping readable transcripts untouched).
- Synthesizes per-slide `.mp3` audio via `edge-tts` under `presentations-cdn-out/<module>/<lang>/audio/slide-XX.mp3`, skipping any slide whose `(spoken_text, voice, rate, pitch)` SHA-256 hash matches `.presentations-cache/`.
- Copies the original `.pptx` to `presentations-cdn-out/<module>/<lang>/<module>-<lang>.pptx` for direct download from the Education page (unless `--skip-pptx` is passed).
- Writes `app/src/pages/Presentations/manifests/<module>.<lang>.json` and updates `app/src/pages/Presentations/catalog.json`.

## Useful Flags

| Flag | Purpose |
|---|---|
| `--module <slug>` | Override module ID (e.g., `session-1`) |
| `--lang <en\|ru\|he>` | Override language |
| `--voice <name>` | Override default `edge-tts` neural voice |
| `--rate "+0%"` | Adjust speaking speed (e.g., `"-5%"`, `"+10%"`) |
| `--pronunciations <path>` | Custom JSON map of per-language TTS pronunciation overrides |
| `--keep-headers` | Do not strip leading `Slide ... — ...` lines from spoken narration |
| `--skip-slides` | Reuse existing slide images; only regenerate audio & manifest |
| `--skip-audio` | Reuse existing audio; only re-export slides & manifest |
| `--skip-pptx` | Do not copy the original `.pptx` file into CDN output |
| `--force-slides` / `--force-audio` | Ignore SHA-256 caches and regenerate |
| `--max-slides <N>` | Process only the first `N` slides (fast preview/smoke test) |
| `--cdn-dir <dir>` | Output directory for Cloudflare assets (default: `presentations-cdn-out`) |
| `--cache-dir <dir>` | Cache metadata directory (default: `.presentations-cache`) |

## Default Voices

| Language | Default Voice |
|---|---|
| `en` | `en-US-AriaNeural` |
| `ru` | `ru-RU-SvetlanaNeural` |
| `he` | `he-IL-HilaNeural` |

List available voices anytime with `edge-tts --list-voices | Select-String "he-IL|ru-RU|en-US"`.

## Local Preview & Cloudflare CDN Upload

1. **Preview locally before uploading** (serve `presentations-cdn-out/` locally and point Vite at it):
   - In terminal 1: `python -m http.server 8787 --directory presentations-cdn-out`
   - In terminal 2 (inside `app/`): `$env:VITE_PRESENTATIONS_CDN_URL="http://localhost:8787"; npm run dev`
2. **Upload `presentations-cdn-out/<module>/<lang>/`** to Cloudflare R2 / CDN under `presentations/<module>/<lang>/` so files resolve at `https://demos.gimlai.app/presentations/<module>/<lang>/slides/slide-01.webp` and `.../audio/slide-01.mp3`. See `docs/presentations-framework.md` for `rclone` / `wrangler` upload commands and cache headers.
3. **Commit only the lightweight JSON files** (`app/src/pages/Presentations/manifests/<module>.<lang>.json` and `app/src/pages/Presentations/catalog.json`). Never commit `presentations-cdn-out/` or `.presentations-cache/`.
