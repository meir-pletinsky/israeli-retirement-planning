# Presentations Framework Guide

This guide explains how narrated `.pptx` course presentations are converted locally on Windows 11, hosted on Cloudflare CDN, and played in the `/presentations` page of the web app without adding heavy media files to Git or CI/CD.

## Architecture Overview

```
Local Windows 11 (on demand, one .pptx at a time)
  └── .github/skills/pptx-to-narrated-deck/scripts/generate_deck.py
        ├── PowerPoint COM + Pillow  ──▶ presentations-cdn-out/<module>/<lang>/slides/slide-XX.webp
        ├── python-pptx + edge-tts   ──▶ presentations-cdn-out/<module>/<lang>/audio/slide-XX.mp3
        ├── Source deck copy         ──▶ presentations-cdn-out/<module>/<lang>/<module>-<lang>.pptx
        ├── SHA-256 cache            ──▶ .presentations-cache/<module>.<lang>.cache.json  (gitignored)
        └── Lightweight JSON         ──▶ app/src/pages/Presentations/manifests/<module>.<lang>.json
                                         app/src/pages/Presentations/catalog.json

Cloudflare CDN (https://demos.gimlai.app/presentations/...)
  └── Serves .webp slide images, .mp3 narration files, and downloadable .pptx decks directly to the browser

GitHub Pages (app/)
  └── Bundles only the UI + tiny JSON manifests (no binary media in Git, no regeneration in CI)
```

## 1. Windows 11 Prerequisites (One-Time Setup)

1. **Microsoft PowerPoint** (desktop version) installed on Windows 11. COM automation renders Hebrew RTL text, bidirectional numbers, tables, and custom fonts identically to PowerPoint.
2. **Python 3.10+** available on `PATH`.
3. Install the generator's Python packages:

```powershell
python -m pip install -r .github/skills/pptx-to-narrated-deck/scripts/requirements.txt
```

Packages installed: `python-pptx`, `edge-tts`, `Pillow`, `pywin32`, `mutagen`.

## 2. Generating Artifacts for One `.pptx` File

Run the generator on a single `.pptx` file (or invoke the `pptx-to-narrated-deck` skill):

```powershell
python .github/skills/pptx-to-narrated-deck/scripts/generate_deck.py `
  --input "D:\israeli-retirement-planning\israeli-pension-products-presentation\Your Pension in Israel - Session 1 - The basics (EN).pptx"
```

### What happens automatically

- **Module & language detection**: Filenames containing `Session N` and `(EN)` / `(HE)` / `(RU)` automatically resolve to `--module session-N` and `--lang en|he|ru`.
- **Slide export**: PowerPoint exports 16:9 slides at `1600×900` PNG and converts them to `.webp` (`quality=85`) under `presentations-cdn-out/<module>/<lang>/slides/`. If the source `.pptx` SHA-256 and dimensions have not changed since the last run, PowerPoint is skipped completely.
- **Speaker notes cleaning**:
  - Leading metadata lines (`Slide 0.1 — Title`, `שקופית 0.2 — ...`, `Слайд 0.1 — ...`) are stripped from the spoken narration and used as slide titles in the manifest.
  - Parenthetical presenter cues such as `(section divider for slides ...)` / `(שקופית מעבר לשקופיות ...)` / `(разделитель раздела для слайдов ...)` are stripped.
  - Optional pronunciation overrides in `.github/skills/pptx-to-narrated-deck/scripts/pronunciations.json` improve `edge-tts` pronunciation of Israeli financial terms while keeping the displayed speaker-notes transcript clean and human-readable.
- **Incremental TTS caching**: Each slide's audio is keyed by `SHA-256(spoken_text, voice, rate, pitch)` in `.presentations-cache/`. Editing speaker notes on 2 slides and re-running only re-synthesizes those 2 `.mp3` files.
- **Manifest & catalog update**:
  - Writes `app/src/pages/Presentations/manifests/<module>.<lang>.json`.
  - Updates `slideCount`, `availableLanguages`, and `durationByLanguage` in `app/src/pages/Presentations/catalog.json`.

### Helpful options

- Inspect parsed titles and narration without exporting media: `--dry-run`
- Quick preview of the first 3 slides: `--max-slides 3`
- Override voice or speed: `--voice he-IL-AvriNeural --rate "-5%"`
- Re-synthesize only audio after tweaking speaker notes or pronunciations: `--skip-slides`
- Force full regeneration: `--force-slides --force-audio`

## 3. Previewing Locally Before Uploading to Cloudflare

Because `presentationsData.ts` supports an optional `VITE_PRESENTATIONS_CDN_URL` override during development, you can test newly generated slides and audio right on your machine before uploading:

Terminal 1 (from repo root — serves `presentations-cdn-out/` with CORS enabled or on localhost):

```powershell
python -m http.server 8787 --directory presentations-cdn-out
```

Terminal 2 (from `app/`):

```powershell
$env:VITE_PRESENTATIONS_CDN_URL = "http://localhost:8787"
npm run dev
```

Open `/presentations` in your browser to inspect every slide, RTL alignment, audio sync, auto-advance, playback speed, and speaker notes.

## 4. Uploading Generated Assets to Cloudflare CDN

`presentations-cdn-out/` contains **only** upload-ready `.webp`, `.mp3`, and original `.pptx` files (cache files live separately in `.presentations-cache/`).

Upload the generated directory to the Cloudflare R2 bucket backing `https://demos.gimlai.app` under the `presentations/` prefix so URLs match:

- `https://demos.gimlai.app/presentations/<module>/<lang>/slides/slide-01.webp`
- `https://demos.gimlai.app/presentations/<module>/<lang>/audio/slide-01.mp3`
- `https://demos.gimlai.app/presentations/<module>/<lang>/<module>-<lang>.pptx`

### Recommended: `rclone` (fast parallel sync & incremental updates)

The Cloudflare dashboard limits drag-and-drop uploads to 100 files at a time. `rclone` uploads in parallel, preserves MIME types automatically, and skips unchanged files on future updates.

#### One-time setup on Windows 11

1. Install `rclone`:

```powershell
winget install Rclone.Rclone
```

Open a new PowerShell window so `rclone` is on `PATH`.

2. In the Cloudflare Dashboard, go to **R2 Object Storage → Manage R2 API Tokens → Create API Token**, grant **Object Read & Write** for your bucket, and copy the **Access Key ID**, **Secret Access Key**, and your **Account ID** (from the R2 Overview page).

3. Configure the `r2` remote once:

```powershell
rclone config create r2 s3 `
  provider=Cloudflare `
  access_key_id="<ACCESS_KEY_ID>" `
  secret_access_key="<SECRET_ACCESS_KEY>" `
  endpoint="https://<ACCOUNT_ID>.r2.cloudflarestorage.com" `
  acl=private
```

#### Uploading decks

Upload the entire `presentations-cdn-out/` folder (add `--dry-run` first to preview paths):

```powershell
rclone copy presentations-cdn-out r2:<YOUR_BUCKET_NAME>/presentations `
  --transfers 16 `
  --header-upload "Cache-Control: public, max-age=86400" `
  --progress
```

Or upload a single regenerated deck:

```powershell
rclone copy presentations-cdn-out/session-1/en r2:<YOUR_BUCKET_NAME>/presentations/session-1/en `
  --transfers 16 `
  --header-upload "Cache-Control: public, max-age=86400" `
  --progress
```

### Alternative: Cloudflare `wrangler` (individual files or scripted loop)

```powershell
npx wrangler login
$root = (Resolve-Path presentations-cdn-out).Path
Get-ChildItem -Recurse -File presentations-cdn-out\session-1\en | ForEach-Object {
  $rel = $_.FullName.Substring($root.Length + 1).Replace('\', '/')
  npx wrangler r2 object put "<YOUR_BUCKET_NAME>/presentations/$rel" --file $_.FullName --cache-control "public, max-age=86400" --remote
}
```

> **Note**: Make sure your Cloudflare R2 bucket/custom domain allows `GET`/`HEAD` requests from `https://gimlai.app` (standard public asset serving works automatically for `<img>` and `<audio>` elements).

## 5. Publishing Manifest Changes to GitHub Pages

1. Commit the lightweight JSON files created/updated by the generator:
   - `app/src/pages/Presentations/manifests/<module>.<lang>.json`
   - `app/src/pages/Presentations/catalog.json`
2. Push to `main`. GitHub Actions builds and deploys `app/` automatically — `import.meta.glob("./manifests/*.json")` picks up newly added deck manifests with zero manual code edits.
3. Both `presentations-cdn-out/` and `.presentations-cache/` are gitignored and stay strictly on your local Windows machine.
