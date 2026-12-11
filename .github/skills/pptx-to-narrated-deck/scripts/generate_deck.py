"""Convert a single PPTX deck into Cloudflare-ready WebP slides, edge-tts MP3 audio, and manifest JSON.

Runs locally on demand on Windows 11 using Microsoft PowerPoint COM automation
for pixel-perfect Hebrew RTL/font rendering, python-pptx for speaker notes,
and edge-tts for free Microsoft Neural speech synthesis with SHA-256 caching.
"""

from __future__ import annotations

import argparse
import asyncio
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import random
import shutil
import sys
import tempfile
import time
from typing import Any

from note_cleaner import infer_module_and_lang, parse_speaker_notes

DEFAULT_VOICES: dict[str, str] = {
    "en": "en-US-AriaNeural",
    "ru": "ru-RU-SvetlanaNeural",
    "he": "he-IL-HilaNeural",
}

SUPPORTED_LANGS = tuple(DEFAULT_VOICES.keys())
SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parents[3]


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_text(parts: list[str]) -> str:
    digest = hashlib.sha256()
    for part in parts:
        digest.update(part.encode("utf-8"))
        digest.update(b"\x00")
    return digest.hexdigest()


def load_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def save_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def extract_slide_fallback_title(slide: Any) -> str:
    """Return the PowerPoint title placeholder text, or the first non-badge text line."""
    try:
        title_shape = slide.shapes.title
        if title_shape and title_shape.has_text_frame:
            text = " ".join(title_shape.text_frame.text.split()).strip()
            if text:
                return text
    except Exception:
        pass

    candidates: list[str] = []
    for shape in slide.shapes:
        if not getattr(shape, "has_text_frame", False):
            continue
        for paragraph in shape.text_frame.paragraphs:
            line = " ".join(paragraph.text.split()).strip()
            if not line:
                continue
            # Skip tiny section badges like "SESSION 1 OF 5 · THE BASICS" if better title follows.
            candidates.append(line)
            if len(candidates) >= 3:
                break
        if len(candidates) >= 3:
            break

    for candidate in candidates:
        upper_ratio = sum(1 for c in candidate if c.isupper()) / max(1, sum(1 for c in candidate if c.isalpha()))
        if "·" not in candidate and upper_ratio < 0.85 and len(candidate) >= 4:
            return candidate
    return candidates[0] if candidates else ""


def extract_deck_content(
    pptx_path: Path,
    *,
    lang: str,
    strip_headers: bool,
    pronunciations: dict[str, dict[str, str]],
    max_slides: int | None,
) -> tuple[int, int, list[dict[str, Any]]]:
    """Read slide dimensions, titles, and cleaned speaker notes via python-pptx."""
    from pptx import Presentation

    prs = Presentation(str(pptx_path))
    slide_width_emu = int(prs.slide_width)
    slide_height_emu = int(prs.slide_height)

    slides_data: list[dict[str, Any]] = []
    for idx, slide in enumerate(prs.slides, start=1):
        if max_slides is not None and idx > max_slides:
            break
        raw_notes = ""
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            raw_notes = slide.notes_slide.notes_text_frame.text or ""
        fallback_title = extract_slide_fallback_title(slide)
        parsed = parse_speaker_notes(
            raw_notes,
            fallback_title=fallback_title,
            slide_number=idx,
            strip_headers=strip_headers,
            lang=lang,
            pronunciations=pronunciations,
        )
        slides_data.append(
            {
                "index": idx,
                "title": parsed.title,
                "transcript": parsed.transcript,
                "spoken_text": parsed.spoken_text,
            }
        )

    return slide_width_emu, slide_height_emu, slides_data


def export_slides_via_powerpoint_com(
    pptx_path: Path,
    slides_out_dir: Path,
    *,
    width: int,
    height: int,
    webp_quality: int,
    slide_count: int,
) -> None:
    """Export slides to PNG via Windows PowerPoint COM and encode to WebP via Pillow."""
    import pythoncom
    import win32com.client
    from PIL import Image

    slides_out_dir.mkdir(parents=True, exist_ok=True)
    abs_pptx = str(pptx_path.resolve())

    pythoncom.CoInitialize()
    ppt_app = None
    presentation = None
    try:
        ppt_app = win32com.client.DispatchEx("PowerPoint.Application")
        try:
            presentation = ppt_app.Presentations.Open(abs_pptx, True, False, False)
        except Exception:
            # Fallback if Office policy requires a window to open.
            presentation = ppt_app.Presentations.Open(abs_pptx, True, False, True)

        total_in_deck = int(presentation.Slides.Count)
        target_count = min(slide_count, total_in_deck)

        with tempfile.TemporaryDirectory(prefix="pptx_export_") as tmp_dir:
            tmp_path = Path(tmp_dir)
            for idx in range(1, target_count + 1):
                png_path = tmp_path / f"slide-{idx:02d}.png"
                webp_path = slides_out_dir / f"slide-{idx:02d}.webp"
                presentation.Slides(idx).Export(str(png_path), "PNG", width, height)
                with Image.open(png_path) as img:
                    img.convert("RGB").save(
                        webp_path,
                        format="WEBP",
                        quality=webp_quality,
                        method=6,
                    )
                print(f"  [slide {idx:02d}/{target_count:02d}] exported -> {webp_path.name}")
    finally:
        if presentation is not None:
            try:
                presentation.Close()
            except Exception:
                pass
        if ppt_app is not None:
            try:
                ppt_app.Quit()
            except Exception:
                pass
        pythoncom.CoUninitialize()


async def synthesize_slide_mp3(
    spoken_text: str,
    mp3_path: Path,
    *,
    voice: str,
    rate: str,
    pitch: str,
    retries: int = 12,
    timeout_sec: float = 90.0,
) -> None:
    import edge_tts

    mp3_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = mp3_path.with_suffix(".tmp.mp3")

    last_error: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            communicate = edge_tts.Communicate(
                spoken_text,
                voice=voice,
                rate=rate,
                pitch=pitch,
            )
            await asyncio.wait_for(communicate.save(str(tmp_path)), timeout=timeout_sec)
            tmp_path.replace(mp3_path)
            return
        except Exception as exc:
            last_error = exc
            if tmp_path.exists():
                tmp_path.unlink(missing_ok=True)
            if attempt < retries:
                delay = min(1.5 * attempt, 10.0) + random.uniform(0.2, 1.0)
                print(
                    f"    TTS attempt {attempt} failed ({exc}); retrying in {delay:.1f}s...",
                    file=sys.stderr,
                    flush=True,
                )
                await asyncio.sleep(delay)

    raise RuntimeError(f"edge-tts failed after {retries} attempts: {last_error}")


def measure_mp3_duration(mp3_path: Path) -> float:
    from mutagen.mp3 import MP3

    info = MP3(str(mp3_path)).info
    return round(float(info.length), 2)


async def generate_audio_tracks(
    slides_data: list[dict[str, Any]],
    audio_out_dir: Path,
    cache_audio: dict[str, dict[str, Any]],
    *,
    voice: str,
    rate: str,
    pitch: str,
    force_audio: bool,
    skip_audio: bool,
    on_cache_update: Any = None,
    concurrency: int | None = None,
) -> tuple[dict[int, float], int, int]:
    """Generate per-slide MP3s with SHA-256 content-hash caching."""
    durations: dict[int, float] = {}
    generated_count = 0
    cached_count = 0
    pending: list[tuple[int, str, str, Path, str]] = []

    for slide in slides_data:
        idx = int(slide["index"])
        spoken_text: str = slide["spoken_text"]
        mp3_name = f"slide-{idx:02d}.mp3"
        mp3_path = audio_out_dir / mp3_name

        if not spoken_text.strip():
            durations[idx] = 0.0
            print(f"  [audio {idx:02d}] empty narration — skipped", flush=True)
            continue

        content_hash = sha256_text([spoken_text, voice, rate, pitch])
        cached_entry = cache_audio.get(str(idx))

        if skip_audio:
            if mp3_path.exists():
                durations[idx] = measure_mp3_duration(mp3_path)
                cached_count += 1
            else:
                durations[idx] = 0.0
            continue

        if (
            not force_audio
            and mp3_path.exists()
            and cached_entry
            and cached_entry.get("hash") == content_hash
        ):
            duration = float(cached_entry.get("durationSec") or measure_mp3_duration(mp3_path))
            durations[idx] = duration
            cached_count += 1
            print(f"  [audio {idx:02d}] cache hit ({duration:.1f}s) -> {mp3_name}", flush=True)
            continue

        pending.append((idx, spoken_text, mp3_name, mp3_path, content_hash))

    if pending:
        max_workers = concurrency if concurrency is not None else (3 if voice.lower().startswith("ru-") else 4)
        sem = asyncio.Semaphore(max(1, max_workers))

        async def _synth_one(item: tuple[int, str, str, Path, str]) -> None:
            nonlocal generated_count
            idx, spoken_text, mp3_name, mp3_path, content_hash = item
            async with sem:
                await synthesize_slide_mp3(
                    spoken_text,
                    mp3_path,
                    voice=voice,
                    rate=rate,
                    pitch=pitch,
                )
                duration = measure_mp3_duration(mp3_path)
                durations[idx] = duration
                cache_audio[str(idx)] = {
                    "hash": content_hash,
                    "durationSec": duration,
                    "voice": voice,
                    "rate": rate,
                    "pitch": pitch,
                }
                if on_cache_update is not None:
                    on_cache_update()
                generated_count += 1
                print(f"  [audio {idx:02d}] synthesized ({duration:.1f}s) -> {mp3_name}", flush=True)

        await asyncio.gather(*(_synth_one(item) for item in pending))

    return durations, generated_count, cached_count


def update_catalog(
    catalog_path: Path,
    *,
    module_id: str,
    lang: str,
    slide_count: int,
    total_duration_sec: float,
) -> None:
    if not catalog_path.exists():
        print(f"Note: catalog file not found at {catalog_path}; skipping catalog update.")
        return

    catalog = load_json(catalog_path, {})
    modules = catalog.get("modules")
    if not isinstance(modules, list):
        return

    updated = False
    for mod in modules:
        if mod.get("id") == module_id:
            mod["slideCount"] = slide_count
            langs = list(mod.get("availableLanguages") or [])
            if lang not in langs:
                langs.append(lang)
            mod["availableLanguages"] = [l for l in SUPPORTED_LANGS if l in langs]
            durations = dict(mod.get("durationByLanguage") or {})
            durations[lang] = round(total_duration_sec, 1)
            mod["durationByLanguage"] = durations
            updated = True
            break

    if updated:
        save_json(catalog_path, catalog)
        print(f"Updated catalog: {catalog_path}")
    else:
        print(f"Note: module '{module_id}' not found in {catalog_path}; skipping catalog update.")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Export a single PPTX file to WebP slides, edge-tts MP3 audio, and app manifest JSON."
    )
    parser.add_argument("--input", required=True, type=Path, help="Path to the source .pptx file")
    parser.add_argument("--module", help="Module slug (e.g. session-1). Auto-inferred from filename if omitted.")
    parser.add_argument("--lang", choices=SUPPORTED_LANGS, help="Deck language (en|ru|he). Auto-inferred if omitted.")
    parser.add_argument("--voice", help="edge-tts voice name. Defaults to curated neural voice per language.")
    parser.add_argument("--rate", default="+0%", help='edge-tts speaking rate (default: "+0%")')
    parser.add_argument("--pitch", default="+0Hz", help='edge-tts speaking pitch (default: "+0Hz")')
    parser.add_argument("--width", type=int, default=1600, help="Exported slide width in pixels (default: 1600)")
    parser.add_argument("--webp-quality", type=int, default=85, help="WebP quality 1-100 (default: 85)")
    parser.add_argument(
        "--pronunciations",
        type=Path,
        default=SCRIPT_DIR / "pronunciations.json",
        help="Path to optional pronunciation override JSON",
    )
    parser.add_argument(
        "--keep-headers",
        action="store_true",
        help="Keep leading 'Slide X.Y — ...' lines in spoken narration instead of stripping them",
    )
    parser.add_argument("--skip-slides", action="store_true", help="Skip PowerPoint slide export")
    parser.add_argument("--skip-audio", action="store_true", help="Skip edge-tts audio synthesis")
    parser.add_argument("--skip-pptx", action="store_true", help="Do not copy the original .pptx file to CDN output")
    parser.add_argument("--force-slides", action="store_true", help="Re-export slide images even if cached")
    parser.add_argument("--force-audio", action="store_true", help="Regenerate MP3 audio even if cached")
    parser.add_argument("--max-slides", type=int, help="Process only the first N slides (useful for smoke tests)")
    parser.add_argument("--dry-run", action="store_true", help="Inspect parsed notes/titles without exporting media")
    parser.add_argument(
        "--cdn-dir",
        type=Path,
        default=REPO_ROOT / "presentations-cdn-out",
        help="Upload-ready Cloudflare CDN output directory (default: <repo>/presentations-cdn-out)",
    )
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=REPO_ROOT / ".presentations-cache",
        help="Local cache metadata directory (default: <repo>/.presentations-cache)",
    )
    parser.add_argument(
        "--manifest-dir",
        type=Path,
        default=REPO_ROOT / "app" / "src" / "pages" / "Presentations" / "manifests",
        help="Output directory for generated per-deck JSON manifest",
    )
    parser.add_argument(
        "--catalog-file",
        type=Path,
        default=REPO_ROOT / "app" / "src" / "pages" / "Presentations" / "catalog.json",
        help="Path to catalog.json to update automatically",
    )
    parser.add_argument("--no-manifest", action="store_true", help="Do not write deck manifest JSON")
    parser.add_argument("--no-catalog-update", action="store_true", help="Do not modify catalog.json")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    pptx_path: Path = args.input.resolve()
    if not pptx_path.exists():
        print(f"Error: PPTX file not found: {pptx_path}", file=sys.stderr)
        return 1

    inferred_module, inferred_lang = infer_module_and_lang(pptx_path)
    module_id = args.module or inferred_module
    lang = args.lang or inferred_lang

    if not module_id:
        print("Error: could not infer --module from filename; please pass --module <slug>.", file=sys.stderr)
        return 1
    if not lang:
        print("Error: could not infer --lang from filename; please pass --lang <en|ru|he>.", file=sys.stderr)
        return 1

    voice = args.voice or DEFAULT_VOICES[lang]
    pronunciations: dict[str, dict[str, str]] = (
        load_json(args.pronunciations, {}) if args.pronunciations and args.pronunciations.exists() else {}
    )

    print(f"Input:  {pptx_path.name}")
    print(f"Module: {module_id} | Language: {lang} | Voice: {voice}")

    slide_w_emu, slide_h_emu, slides_data = extract_deck_content(
        pptx_path,
        lang=lang,
        strip_headers=not args.keep_headers,
        pronunciations=pronunciations,
        max_slides=args.max_slides,
    )
    export_width = int(args.width)
    export_height = max(1, round(export_width * (slide_h_emu / slide_w_emu)))
    print(f"Slides: {len(slides_data)} | Export size: {export_width}x{export_height}")

    if args.dry_run:
        for slide in slides_data:
            preview = slide["spoken_text"].replace("\n", " ")[:120]
            print(f"  Slide {slide['index']:02d}: {slide['title']}")
            print(f"    TTS ({len(slide['spoken_text'])} chars): {preview}...")
        return 0

    started = time.monotonic()
    deck_cdn_dir = args.cdn_dir / module_id / lang
    slides_out_dir = deck_cdn_dir / "slides"
    audio_out_dir = deck_cdn_dir / "audio"
    cache_path = args.cache_dir / f"{module_id}.{lang}.cache.json"
    cache = load_json(cache_path, {"slides": {}, "audio": {}})

    # 1. Export slide images via PowerPoint COM (with PPTX SHA-256 caching).
    pptx_hash = sha256_file(pptx_path)
    slides_fingerprint = sha256_text(
        [pptx_hash, str(export_width), str(export_height), str(args.webp_quality), str(len(slides_data))]
    )
    all_webps_present = all(
        (slides_out_dir / f"slide-{s['index']:02d}.webp").exists() for s in slides_data
    )

    if args.skip_slides:
        print("Skipping slide export (--skip-slides).")
    elif not args.force_slides and all_webps_present and cache.get("slides", {}).get("fingerprint") == slides_fingerprint:
        print(f"Slides cache hit ({len(slides_data)} WebP files unchanged) — skipped PowerPoint export.")
    else:
        print("Exporting slides via PowerPoint COM -> WebP...")
        export_slides_via_powerpoint_com(
            pptx_path,
            slides_out_dir,
            width=export_width,
            height=export_height,
            webp_quality=args.webp_quality,
            slide_count=len(slides_data),
        )
        cache["slides"] = {
            "fingerprint": slides_fingerprint,
            "pptxSha256": pptx_hash,
            "width": export_width,
            "height": export_height,
            "count": len(slides_data),
        }
        save_json(cache_path, cache)

    # 2. Generate per-slide MP3 narration via edge-tts (with per-slide content-hash caching).
    print("Generating per-slide audio via edge-tts...", flush=True)
    audio_cache = cache.setdefault("audio", {})
    durations, synthesized_n, cached_n = asyncio.run(
        generate_audio_tracks(
            slides_data,
            audio_out_dir,
            audio_cache,
            voice=voice,
            rate=args.rate,
            pitch=args.pitch,
            force_audio=args.force_audio,
            skip_audio=args.skip_audio,
            on_cache_update=lambda: save_json(cache_path, cache),
        )
    )
    save_json(cache_path, cache)

    # 3. Copy the original .pptx deck to CDN output for direct download.
    pptx_rel_path: str | None = None
    pptx_out_name = f"{module_id}-{lang}.pptx"
    pptx_out_path = deck_cdn_dir / pptx_out_name
    if args.skip_pptx:
        if pptx_out_path.exists():
            pptx_rel_path = f"{module_id}/{lang}/{pptx_out_name}"
    else:
        pptx_cache = cache.get("pptx") or {}
        if pptx_out_path.exists() and pptx_cache.get("sha256") == pptx_hash:
            print(f"PPTX cache hit -> {pptx_out_name}")
        else:
            deck_cdn_dir.mkdir(parents=True, exist_ok=True)
            shutil.copy2(pptx_path, pptx_out_path)
            cache["pptx"] = {"sha256": pptx_hash, "fileName": pptx_path.name}
            save_json(cache_path, cache)
            print(f"Copied original PPTX -> {pptx_out_name}")
        pptx_rel_path = f"{module_id}/{lang}/{pptx_out_name}"

    # 4. Emit lightweight manifest JSON for the web app.
    manifest_slides: list[dict[str, Any]] = []
    total_duration = 0.0
    for slide in slides_data:
        idx = int(slide["index"])
        duration = round(durations.get(idx, 0.0), 2)
        total_duration += duration
        has_audio = duration > 0 and (audio_out_dir / f"slide-{idx:02d}.mp3").exists()
        manifest_slides.append(
            {
                "index": idx,
                "title": slide["title"],
                "image": f"{module_id}/{lang}/slides/slide-{idx:02d}.webp",
                "audio": f"{module_id}/{lang}/audio/slide-{idx:02d}.mp3" if has_audio else None,
                "durationSec": duration,
                "transcript": slide["transcript"],
            }
        )

    total_duration = round(total_duration, 2)
    deck_title = slides_data[0]["title"] if slides_data else module_id
    manifest: dict[str, Any] = {
        "schemaVersion": 1,
        "moduleId": module_id,
        "language": lang,
        "title": deck_title,
        "voice": voice,
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "slideWidth": export_width,
        "slideHeight": export_height,
        "totalDurationSec": total_duration,
        "slides": manifest_slides,
    }
    if pptx_rel_path:
        manifest["pptx"] = pptx_rel_path
        manifest["pptxFileName"] = pptx_path.name

    if not args.no_manifest:
        manifest_path = args.manifest_dir / f"{module_id}.{lang}.json"
        save_json(manifest_path, manifest)
        print(f"Wrote manifest: {manifest_path}")

    if not args.no_catalog_update:
        update_catalog(
            args.catalog_file,
            module_id=module_id,
            lang=lang,
            slide_count=len(manifest_slides),
            total_duration_sec=total_duration,
        )

    elapsed = time.monotonic() - started
    print(
        f"Done in {elapsed:.1f}s | CDN output: {deck_cdn_dir} | "
        f"Audio synthesized: {synthesized_n}, cached: {cached_n} | Total duration: {total_duration:.1f}s"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
