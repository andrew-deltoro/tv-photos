# tv-photos

Photos for the **K & A** TV: the upload pipeline that collects photos from an
iPhone Shortcut, plus **TV Photos**, a standalone full-screen slideshow TV app.

This repo is deliberately separate from the website so the upload token used on
phones can only touch photos — never the deltoro.dev site code or deploy
pipeline.

```
phone Shortcut ──GitHub Contents API──▶ photos/IMG-YYYYMMDD-HHMMSS[-0].jpg
                                                    │ push to main
                                                    ▼
                                   .github/workflows/manifest.yml
                                                    │
                                                    ▼
                                          photos.json  (raw.githubusercontent.com, CORS *)
                                                    │
                                                    ▼
                                   TV Photos app  (app/ ├ Tizen .wgt / browser preview)
```

## What is in this repo

| Path | What it is |
|---|---|
| `photos/` | Uploaded photos (`IMG-…jpg`) and 12 CC0 starter landscapes (`01…12-*.jpg`, see `photos/CREDITS.md`) |
| `photos.json` | Generated manifest: newest uploads first, then the starter photos in `01..12` order. Never edit by hand. |
| `scripts/make-manifest.mjs` | Rebuilds `photos.json` from `photos/` |
| `.github/workflows/manifest.yml` | GitHub Action that runs the manifest builder on every photo push |
| `app/` | TV Photos app source (Samsung Tizen web app: `config.xml`, `index.html`, `js/`, `css/`, icon) |
| `scripts/build-wgt.mjs` | Packs `app/` into `dist/tv-photos-<version>.wgt` (unsigned) |
| `scripts/serve.mjs` | Zero-dependency local preview server for a desktop browser |
| `tests/` | Unit tests and a fake-browser integration harness (no dependencies) |

---

## How the upload pipeline currently works

### 1. iPhone Shortcut → GitHub

- The Shortcut commits one JPEG per photo directly to `main` under `photos/`
  using a fine-grained GitHub token stored in the Shortcut (never in this repo).
  The exact Shortcut actions are not in the repo; commit history shows the
  result: single-file commits authored by `andrew-deltoro` with the message
  `photo upload`, pushed straight to `main` (consistent with a GitHub Contents
  API `PUT`).
- **Naming:** `IMG-YYYYMMDD-HHMMSS.jpg`, where the timestamp is the phone's
  local time (Pacific in the history). iOS sometimes appends a suffix:
  `IMG-20261204-204847-0.jpg` (52 of 70 current uploads) or random digits such
  as `IMG-20261121-180843-904838.jpg` (12 of 70). All current uploads match
  `IMG-YYYYMMDD-HHMMSS[-digits].jpg`.
- **Timing:** batches arrive as fast as one commit every ~6 seconds. The
  filename timestamp and commit timestamp are typically 1 second apart (max 10
  seconds in the history).
- **History:** 118 commits total — 73 `photo upload` commits (three test or
  duplicate images were later removed; 70 remain), 34 `photos: rebuild
  manifest` commits, and 11 other commits (init, CI fixes, cleanups).
- **Inventory (2026-12-05):** 82 JPEGs = 70 uploads + 12 starter photos;
  68.9 MB total (0.01–3.27 MB per file, median 0.66 MB). The starter photos
  are all 1920×1080; uploads are mostly 1920×1440, 1920×2560, or 3840×2880 /
  3840×5120. 44 are landscape, 33 portrait, 5 square-ish.
- **Privacy note:** the repo is public and uploads keep their EXIF metadata.
  The current set includes device model and capture time, and a GPS EXIF block
  is present in 45 of 82 files (40 of the 52 `-0` uploads). If location should
  not be public, strip metadata in the Shortcut (or re-encode) before upload.

### 2. GitHub Action → `photos.json`

- Trigger: push to `main` touching `photos/**` or `scripts/make-manifest.mjs`
  (plus manual `workflow_dispatch`). Tag pushes do **not** trigger it.
- `scripts/make-manifest.mjs` lists image files (`jpg/jpeg/png/webp/avif/bmp/gif`),
  puts uploads first sorted newest-first, then the starter photos sorted by
  name, and writes an array of:
  ```json
  { "file": "https://raw.githubusercontent.com/andrew-deltoro/tv-photos/main/photos/<name>",
    "title": "Photo", "author": "", "licence": "" }
  ```
- The Action commits the rebuilt manifest as `photos-bot` only if it changed.
  Bulk uploads can start several runs at once; they share concurrency group
  `manifest`. Each attempt does `git fetch` + `git reset --hard origin/main`,
  regenerates the manifest from that latest tree, commits and pushes (up to 5
  attempts), so the last run to finish includes every uploaded file without
  merge conflicts. A queued duplicate run may be cancelled by a newer pending
  one, which is harmless because the surviving run reads the latest `main`.
- Titles for uploads used to come out as `"0"` because the trailing iOS suffix
  was not stripped; that is fixed here — unnamed uploads are now `"Photo"`
  (the app hides both).

### 3. Serving and limits

- Manifest URL for the TV:
  `https://raw.githubusercontent.com/andrew-deltoro/tv-photos/main/photos.json`
- Images and manifest are served from `raw.githubusercontent.com` with
  `Access-Control-Allow-Origin: *` and `Cache-Control: max-age=300`; no GitHub
  Pages or auth is needed.
- **No app-level quota or file-size limit** exists in the pipeline beyond
  GitHub's own limits (files should stay well under 100 MB; repos are
  recommended to stay under 1 GB). The app accepts up to 2000 manifest entries.
- **New-photo latency:** Shortcut push → Action rebuild ≈ 25–35 s, and
  raw.githubusercontent may cache for up to 5 minutes. The TV app re-reads the
  manifest every 5 minutes (and on resume/online), so a new photo normally
  appears within about 5–6 minutes without touching the TV.

---

## TV Photos app

A standalone **Samsung Tizen web app** (`.wgt`, `tv-samsung` profile, Tizen 3+),
matching the existing K & A launcher. It reads only the public manifest; it
holds no secrets and needs no sign-in.

### Behaviour

- Full-screen black stage; no persistent controls, clock, or captions burned
  into the picture.
- 12 s per photo, 1.4 s cross-fade, slow Ken Burns drift. Landscape photos fill
  the screen; portrait, square and 4:3 photos are shown whole with a blurred,
  cover-cropped copy filling the sides.
- **Shuffle** (default): a shuffled bag of all keys, never repeating the photo
  on screen when picking the next.
- **Preload/cache:** decoded images are kept in an in-memory LRU cache for the
  current photo, the next 2 photos, and the previous photo; the browser HTTP
  cache is used for anything older. The last good manifest is kept in
  `localStorage` so the app starts showing photos even if the network is down.
- **New uploads:** the manifest is refreshed every 5 minutes and when the app
  resumes, regains focus, or comes back online. Newly added keys jump the queue
  once (newest first), then join the normal shuffle. The current photo is never
  interrupted.
- **Robustness:** a photo that fails to load is skipped and retried after
  10 minutes; errors while loading are retried with backoff; if the manifest
  is unreachable the app shows a minimal retry message and keeps retrying
  (10 s while nothing is on screen, then 5 min). Manifest responses are fetched
  with a cache-busting timestamp so the browser does not reuse a stale copy.

### Remote controls

| Key | Action |
|---|---|
| Left / Right (or Rewind / Fast-forward) | Previous / next photo |
| OK / Enter, Play, Pause, Play/Pause | Pause / resume the slideshow (pauses the Ken Burns drift too) |
| Up / Info | Show the HUD for a moment (title/position, paused/playing, shuffle state) |
| Down | Toggle shuffle on/off (`In order` follows the manifest: newest first, then starter photos) |
| Back | Leaves the app (Tizen default) |

The HUD is hidden by default and fades out after ~2.8 s, so nothing is
permanently overlaid on the slideshow.

### Preview in a desktop browser

Requires Node 18+. No install step and no dependencies:

```powershell
npm run dev
# TV Photos preview: http://127.0.0.1:5173/
```

The page fetches the real manifest and photos from GitHub. Click the picture
or use the remote keys above; desktop extras: `Space` = pause, `D` = shuffle,
`R` = refresh manifest, `F` = fullscreen, `N`/`P` = next/previous.

Preview query overrides (all optional):

`?interval=6000&refresh=60000&fade=800&shuffle=0&kenburns=0&hud=2000&retry=5000&cacheSize=4&preload=2&manifest=<url>`

Defaults live in `app/js/config.js`; intervals are clamped to sensible ranges
(2–300 s per photo, 15 s–1 h manifest refresh).

### Tests

```powershell
npm test
```

17 tests: manifest normalization/URL safety, manifest diffing, shuffle,
config parsing, title handling, plus a fake-browser harness that runs the real
`app/js/*.js` and checks boot, auto-advance, remote keys, pause/resume, HUD,
new-photo queueing, broken-image skipping, offline retry/recovery, cached
manifest startup, and shuffle coverage.

### Build and install on the TV

```powershell
npm run build
# built dist/tv-photos-1.0.0.wgt (unsigned)
```

The build script packs `app/` (version taken from `app/config.xml`) into a
standard `.wgt` zip. **It is unsigned** — a retail Samsung TV only installs
packages signed with a Samsung certificate:

1. In Tizen Studio, create an author + Samsung distributor certificate profile
   in Certificate Manager (the free public/distributor certificate is enough;
   TV Photos only uses public-level privileges: `internet` and
   `tv.inputdevice`).
2. Sign the app: either import `app/` as a Tizen web project and use
   **Build Signed Package**, or run the Tizen CLI, e.g.
   `tizen package -t wgt -s <cert-profile> -- app` (run `tizen package --help`
   if your CLI version differs).
3. On the TV, enable Developer mode (Apps → enter `12345` → Developer mode on,
   reboot), connect with `sdb connect <TV_IP>`, then install:
   `tizen install -n dist/tv-photos-1.0.0.wgt -t <device-name>`.

`app/` metadata: package `TvPhotos1`, app id `TvPhotos1.TvPhotos`, widget
version `1.0.0`, content `index.html`. Keep certificates, passwords and
tokens out of git (`dist/` and `*.wgt` are ignored).

### Secrets

There are none in this repo. The upload token lives only in the iPhone
Shortcut and the manifest/photos are public. Do not add certificates, tokens
or `.p12` files here.

## Licence

Starter images are CC0 from Wikimedia Commons; see
[photos/CREDITS.md](photos/CREDITS.md). Photos uploaded through the Shortcut
are yours — by adding them here you are publishing them publicly on the
internet, which is what makes them loadable by the TV.
