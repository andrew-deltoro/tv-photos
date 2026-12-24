# tv-photos

Photos for the **K & A** TV: the upload pipeline that collects photos from an
iPhone Shortcut, makes TV-fit 16:9 copies automatically, and **TV Photos**, a
standalone full-screen slideshow TV app.

This repo is deliberately separate from the website so the upload token used on
phones can only touch photos — never the deltoro.dev site code or deploy
pipeline.

```
phone Shortcut ──GitHub Contents API──▶ photos/IMG-YYYYMMDD-HHMMSS[-0].jpg
                                                    │ push to main
                                                    ▼
                                   .github/workflows/manifest.yml
                                     ├─ scripts/build-tv-photos.mjs ──▶ photos-tv/<name>.jpg
                                     └─ scripts/make-manifest.mjs  ──▶ photos.json
                                                    │
                                                    ▼
                                  raw.githubusercontent.com (CORS *, cache 5 min)
                                                    │
                                                    ▼
                                   TV Photos app  (app/ ├ Tizen .wgt / browser preview)
                                   + existing K & A launcher (same manifest)
```

## What is in this repo

| Path | What it is |
|---|---|
| `photos/` | Originals: uploaded photos (`IMG-…jpg`) and 12 CC0 starter landscapes (`01…12-*.jpg`, see `photos/CREDITS.md`) |
| `photos-tv/` | Generated 1920×1080 16:9 TV versions + `sources.json` (hash/settings cache). Never edit by hand. |
| `photos.json` | Generated manifest: newest uploads first, then the starter photos in `01..12` order. Points at `photos-tv/` when a TV version exists. Never edit by hand. |
| `scripts/build-tv-photos.mjs` | Builds `photos-tv/` from `photos/` with `sharp` (incremental, strips EXIF, auto-orients) |
| `scripts/make-manifest.mjs` | Rebuilds `photos.json` from `photos/` + `photos-tv/` |
| `.github/workflows/manifest.yml` | GitHub Action that runs both builders on every photo push |
| `data/picks.json`, `data/recipes.json` | Daily-refreshed idea feeds for the K & A launcher's right-hand "What to watch" / "What to make" card |
| `scripts/build-ideas.mjs` | Generates those feeds from keyless public APIs + a curated vegan list |
| `.github/workflows/ideas.yml` | Daily scheduled Action that refreshes the idea feeds |
| `app/` | TV Photos standalone app source (Samsung Tizen web app: `config.xml`, `index.html`, `js/`, `css/`, icon) |
| `launcher/` | K & A Glass Home launcher runtime files recovered from the `launcher-v19` release, with `js/extras.js` pointed at the new idea feeds and version bumped to 1.19.0 |
| `scripts/build-wgt.mjs` | Packs `app/` or `launcher/` into an unsigned `.wgt` in `dist/` |
| `scripts/serve.mjs` | Zero-dependency local preview server for a desktop browser |
| `tests/` | Unit tests, a fake-browser integration harness, image-pipeline tests, and idea-feed tests |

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
- **History:** the original history has 118 commits — 73 `photo upload`
  commits (three test or duplicate images were later removed; 70 remain), 34
  manifest rebuilds, and 11 other commits (init, CI fixes, cleanups).
- **Inventory:** 82 originals = 70 uploads + 12 starter photos; 68.9 MB total
  (0.01–3.27 MB per file, median 0.66 MB). The starter photos are all
  1920×1080; uploads are mostly 1920×1440, 1920×2560, or 3840×2880 / 3840×5120.
  44 are landscape, 33 portrait, 5 square-ish.
- **Privacy note:** the repo is public and the **originals** keep their EXIF
  metadata (device model, capture time, and a GPS EXIF block in 45 of 82 files,
  including 40 of the 52 `-0` uploads). The generated `photos-tv/` copies have
  all metadata stripped, so the TV does not see it, but the originals remain
  public in `photos/`. To remove location from the public repo too, strip
  metadata in the Shortcut before uploading (or ask to sanitise originals).

### 2. GitHub Action → TV versions + `photos.json`

- Trigger: push to `main` touching `photos/**`, `scripts/build-tv-photos.mjs`,
  `scripts/make-manifest.mjs`, `package.json`, `package-lock.json` or the
  workflow itself (plus manual `workflow_dispatch`). Tag pushes and the bot's
  own `photos-tv/` + `photos.json` commits do **not** re-trigger it.
- **Step A — TV versions (`scripts/build-tv-photos.mjs`, `sharp`):**
  - Every image in `photos/` gets a 1920×1080 JPEG in `photos-tv/` with the
    same stem (`IMG-….jpg` / `01-banff-moraine-lake.jpg`).
  - Landscape photos with aspect ≥ 1.5 (3:2, 16:10, 16:9, wider) are
    cover-cropped to 1920×1080.
  - 4:3, square and portrait photos are shown whole, centred, with a darkened
    blurred cover copy filling the 16:9 frame — nothing is cropped.
  - EXIF rotation is applied, colour is converted to sRGB, and metadata
    (EXIF/GPS) is stripped.
  - `photos-tv/sources.json` stores each source's SHA-256 + pipeline version,
    so unchanged photos are skipped (a normal run takes ~1 s; only new photos
    are encoded). Derivatives whose source was removed are deleted. A corrupt
    image is skipped, keeps its fallback original URL, and is not retried until
    the source changes.
  - Bump `DERIVATIVE_VERSION` in the script when the look or output size
    changes, then run `npm run photos` to rebuild everything.
- **Step B — manifest (`scripts/make-manifest.mjs`):** lists image files
  (`jpg/jpeg/png/webp/avif/bmp/gif`), puts uploads first sorted newest-first,
  then the starter photos sorted by name. Each entry uses the `photos-tv/` URL
  when a TV version exists, otherwise the original `photos/` URL:
  ```json
  { "file": "https://raw.githubusercontent.com/andrew-deltoro/tv-photos/main/photos-tv/<name>.jpg",
    "title": "Photo", "author": "", "licence": "" }
  ```
- **Commit / concurrency:** the Action commits `photos-tv/` + `photos.json` as
  `photos-bot` only if something changed. Bulk uploads can start several runs
  at once; they share concurrency group `manifest`. Each attempt does
  `git reset --hard origin/main`, regenerates from that latest tree, commits and
  pushes (up to 5 attempts), so the last run includes every uploaded file
  without merge conflicts. A queued duplicate run may be cancelled by a newer
  pending one, which is harmless because the surviving run reads latest `main`.
- Titles for uploads used to come out as `"0"` because the trailing iOS suffix
  was not stripped; that is fixed here — unnamed uploads are now `"Photo"`
  (the app hides both).

### 3. Serving and limits

- Manifest URL for the TV:
  `https://raw.githubusercontent.com/andrew-deltoro/tv-photos/main/photos.json`
- Images and manifest are served from `raw.githubusercontent.com` with
  `Access-Control-Allow-Origin: *` and `Cache-Control: max-age=300`; no GitHub
  Pages or auth is needed.
- **Size:** the 82 TV versions total **16 MB** (42–498 KB each) versus 68.9 MB
  for the originals — much less to download, decode and cache on the TV. Both
  sets live in GitHub; originals are kept for reference, TV copies are what the
  manifest uses.
- **No app-level quota or file-size limit** exists beyond GitHub's own limits
  (files should stay well under 100 MB; repos are recommended to stay under
  1 GB). The app accepts up to 2000 manifest entries.
- **New-photo latency:** Shortcut push → Action rebuild ≈ 30–60 s (longer on
  the first run after a processing-version change), and raw.githubusercontent
  may cache for up to 5 minutes. The TV Photos app re-reads the manifest every
  5 minutes (and on resume/online); the K & A launcher refreshes every
  10 minutes. So a new photo normally appears within about 5–10 minutes without
  touching the TV.

### 4. Idea feeds — daily `picks.json` + `recipes.json`

The K & A launcher's right-hand card reads two small JSON files (it interleaves
them and advances with each background photo, refreshing every 30 minutes).
They are regenerated off the TV so the TV only ever holds a few KB of JSON and
one reused poster `<img>`:

- `data/picks.json` — "What to watch": 12 well-rated, still-running TV shows
  from the keyless [TVmaze](https://www.tvmaze.com/api) API + 12 movies from
  Apple's keyless top-movies RSS feed, interleaved. Posters come from TVmaze /
  Apple.
- `data/recipes.json` — "What to make": vegan recipes from TheMealDB's `Vegan`
  category (with photos) plus a curated list of plant-based ideas, shuffled
  into a 24-item rotation.
- Both are shuffled with a date-based seed: a daily run produces a fresh
  order/subset; re-running the same day is deterministic and produces no diff.
- `.github/workflows/ideas.yml` runs daily at 11:17 UTC (and on manual
  `workflow_dispatch`), calls `node scripts/build-ideas.mjs`, and commits
  `data/picks.json` + `data/recipes.json` as `ideas-bot` when changed. No API
  keys or secrets are needed; if an API is unreachable the generator falls back
  to curated/static items so the card keeps working.
- The launcher's `js/extras.js` now fetches the raw GitHub URLs for these
  files, falling back to the old `deltoro.dev/data/…` copies if GitHub is
  unreachable.

---

## TV Photos app

A standalone **Samsung Tizen web app** (`.wgt`, `tv-samsung` profile, Tizen 3+),
matching the existing K & A launcher. It reads only the public manifest; it
holds no secrets and needs no sign-in.

### Behaviour

- Full-screen black stage; no persistent controls, clock, or captions burned
  into the picture.
- 12 s per photo, 1.4 s cross-fade, slow Ken Burns drift. The manifest normally
  serves 16:9 TV versions, so every photo fills the screen with no bars and no
  cropping in the app. If a TV version is missing (e.g. a failed conversion),
  the app falls back to showing the original whole with a blurred fill behind it.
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

Requires Node 18+. No install step is needed just for the preview:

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

### Photo pipeline and tests

```powershell
npm install      # installs sharp (devDependency), needed for the photo pipeline/tests
npm run photos   # rebuild photos-tv/ + photos.json locally (incremental)
npm run ideas    # refresh data/picks.json + data/recipes.json locally
npm test         # 29 tests
```

29 tests: manifest normalization/URL safety, manifest diffing, shuffle,
config parsing, title handling, a fake-browser harness that runs the real
`app/js/*.js` (boot, auto-advance, remote keys, pause/resume, HUD, new-photo
queueing, broken-image skipping, offline retry/recovery, cached manifest
startup, shuffle coverage), image-pipeline tests (cover/pad output, EXIF
auto-orient and metadata stripping, incremental skip, orphan cleanup,
corrupt-file fallback, manifest TV/original URL selection), and idea-feed
tests (TVmaze/iTunes/TheMealDB shaping, fallbacks, interleaving, deterministic
shuffles), and a launcher smoke test for `extras.js` (new feed URLs, card
alternation, reused poster image).

### Build and install on the TV

```powershell
npm run build           # dist/tv-photos-1.0.0.wgt  (standalone slideshow, 74 KB)
npm run build:launcher  # dist/KandA-1.19.0.wgt      (K & A launcher with new feeds, ~665 KB)
npm run build:all       # both
```

The build script packs `app/` or `launcher/` (version taken from its
`config.xml`) into a standard `.wgt` zip. **The outputs are unsigned.** There
are two ways to get them onto the TV:

**Option A — TizenBrew Installer (the local web portal, easiest if you used it
before):**
1. Start TizenBrew Installer Desktop on the PC (the tool whose browser UI lives
   at `http://localhost:8091/ui/dist/index.html`).
2. Open that URL, enter the TV's IP (TV: **Settings → General → Network →
   Network Status → IP Settings**), and connect. Developer mode must be on
   with this PC's IP set as the Host PC IP.
3. Choose **Select to install** and pick `dist/KandA-1.19.0.wgt` (updates the
   existing K & A app in place — same package `GlassHome1`, so it uses no
   extra app slot) or `dist/tv-photos-1.0.0.wgt` (installs the separate
   **TV Photos** app, package `TvPhotos1`).
4. If prompted to sign in to your Samsung account to re-sign for Tizen 7+,
   follow the prompt. No Tizen Studio installation is needed for this route.

**Option B — Tizen Studio:**
1. Create an author + Samsung distributor certificate profile in Certificate
   Manager (public-level privileges are enough: `internet`,
   `tv.inputdevice`, `application.launch`, `application.info`, `tv.window` for
   the launcher).
2. Sign the app: import `app/` (or `launcher/`) as a Tizen web project and use
   **Build Signed Package**, or run the Tizen CLI, e.g.
   `tizen package -t wgt -s <cert-profile> -- app`.
3. Connect via `sdb connect <TV_IP>` and install:
   `tizen install -n dist/<name>.wgt -t <device-name>`, or use Device Manager's
   **Remote Device Manager** with the TV IP and **Run As → Tizen Web
   Application**.

- `app/` metadata: package `TvPhotos1`, app id `TvPhotos1.TvPhotos`, version
  `1.0.0`.
- `launcher/` metadata: package `GlassHome1`, app id `GlassHome1.GlassHome`,
  version `1.19.0` (recovered from the `launcher-v19` release asset; the
  unused `service/` runtime and old signatures were left out, keeping the
  package smaller than the 1.18.0 release).
- Installing a signed package over an existing one with the same package ID
  upgrades it in place.
- Keep certificates, passwords and tokens out of git (`dist/` and `*.wgt` are
  ignored).

### Secrets

There are no secrets in this repo. The upload token lives only in the iPhone
Shortcut and the manifest/photos are public. Do not add certificates, tokens
or `.p12` files here.

## Licence

Starter images are CC0 from Wikimedia Commons; see
[photos/CREDITS.md](photos/CREDITS.md). Photos uploaded through the Shortcut
are yours — by adding them here you are publishing them publicly on the
internet, which is what makes them loadable by the TV.
