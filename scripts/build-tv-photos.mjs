// scripts/build-tv-photos.mjs
//
// Builds TV-friendly 16:9 versions of every image in photos/ into photos-tv/.
//
//   - landscape photos with aspect >= 1.5 (3:2, 16:10, 16:9, wider):
//       cover-cropped to 1920x1080
//   - 4:3, square and portrait photos:
//       shown whole, centred, with a blurred/darkened cover copy filling the
//       16:9 frame (nothing is cropped)
//
// All output is auto-oriented (EXIF rotation applied), converted to sRGB,
// stripped of metadata (EXIF/GPS included) and re-encoded as JPEG.
// Originals in photos/ are never modified. photos-tv/sources.json tracks the
// source hash/settings so unchanged photos are skipped on later runs.
//
// Run by .github/workflows/manifest.yml after each photo push, and locally
// with: npm run photos

import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

const EXTS = /\.(jpe?g|png|webp|avif|bmp|gif)$/i;

export const TV_WIDTH = 1920;
export const TV_HEIGHT = 1080;
export const COVER_MIN_ASPECT = 1.5;
export const DERIVATIVE_VERSION = 1; // bump when the look or size changes
export const SOURCES_FILE = 'sources.json';

export function derivativeName(file) {
  return file.replace(EXTS, '') + '.jpg';
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function readSources(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    if (parsed && parsed.sources && typeof parsed.sources === 'object') return parsed;
  } catch (e) { /* missing or corrupt: rebuild everything */ }
  return { sources: {} };
}

async function renderCover(input, outPath) {
  await sharp(input)
    .rotate()
    .resize(TV_WIDTH, TV_HEIGHT, { fit: 'cover', position: 'centre' })
    .toColourspace('srgb')
    .jpeg({ quality: 86, mozjpeg: true })
    .toFile(outPath);
}

async function renderPad(input, outPath) {
  const background = await sharp(input)
    .rotate()
    .resize(TV_WIDTH, TV_HEIGHT, { fit: 'cover', position: 'centre' })
    .blur(32)
    .modulate({ brightness: 0.5, saturation: 1.1 })
    .toColourspace('srgb')
    .jpeg({ quality: 90 })
    .toBuffer();

  const foreground = await sharp(input)
    .rotate()
    .resize(TV_WIDTH, TV_HEIGHT, { fit: 'inside', withoutEnlargement: false })
    .toColourspace('srgb')
    .jpeg({ quality: 92, mozjpeg: true })
    .toBuffer();

  await sharp(background)
    .composite([{ input: foreground, gravity: 'center' }])
    .jpeg({ quality: 86, mozjpeg: true })
    .toFile(outPath);
}

/**
 * Processes every image in <root>/photos into <root>/photos-tv.
 * Options exist mainly so tests can use small fixture directories.
 * Returns a report: { processed, skipped, failed, removed }.
 */
export async function processAll(opts = {}) {
  const root = resolve(opts.root || process.cwd());
  const srcDir = join(root, opts.srcDir || 'photos');
  const outDir = join(root, opts.outDir || 'photos-tv');
  const version = opts.version || DERIVATIVE_VERSION;
  const coverMinAspect = opts.coverMinAspect || COVER_MIN_ASPECT;
  const log = opts.log || function () {};

  if (!existsSync(srcDir)) throw new Error(`No photos directory at ${srcDir}`);
  mkdirSync(outDir, { recursive: true });

  const sidecarPath = join(outDir, SOURCES_FILE);
  const previous = readSources(sidecarPath).sources || {};
  const files = readdirSync(srcDir).filter((f) => EXTS.test(f)).sort();
  const nextSources = {};
  const report = { processed: [], skipped: [], failed: [], removed: [] };
  const wanted = {};

  for (const file of files) {
    const outName = derivativeName(file);
    wanted[outName] = true;
    const srcPath = join(srcDir, file);
    const dstPath = join(outDir, outName);
    const buf = readFileSync(srcPath);
    const hash = sha256(buf);
    const prev = previous[file];

    const upToDate = prev && prev.sha256 === hash && prev.v === version &&
      ((prev.error && !existsSync(dstPath)) || (!prev.error && existsSync(dstPath)));
    if (upToDate) {
      nextSources[file] = prev;
      report.skipped.push(file);
      continue;
    }

    try {
      const meta = await sharp(buf).metadata();
      const swap = meta.orientation >= 5 && meta.orientation <= 8;
      const w = swap ? meta.height : meta.width;
      const h = swap ? meta.width : meta.height;
      if (!w || !h) throw new Error('could not read image dimensions');
      const aspect = w / h;
      const mode = aspect >= coverMinAspect ? 'cover' : 'pad';
      if (mode === 'cover') await renderCover(srcPath, dstPath);
      else await renderPad(srcPath, dstPath);
      nextSources[file] = {
        sha256: hash,
        v: version,
        source: [w, h],
        output: [TV_WIDTH, TV_HEIGHT],
        mode
      };
      report.processed.push({ file, mode });
      log(`  ${mode.padEnd(5)} ${file}`);
    } catch (err) {
      // Keep the manifest working: a broken upload falls back to its original
      // URL and is not retried until the source file changes.
      try { if (existsSync(dstPath)) unlinkSync(dstPath); } catch (e) { /* ignore */ }
      const message = String((err && err.message) || err).slice(0, 200);
      nextSources[file] = { sha256: hash, v: version, error: message };
      report.failed.push({ file, error: message });
      log(`  FAIL  ${file}: ${message}`);
    }
  }

  // Remove derivatives whose source photo no longer exists (or is no longer
  // an image).
  for (const name of readdirSync(outDir)) {
    if (name === SOURCES_FILE || !EXTS.test(name)) continue;
    if (!wanted[name]) {
      unlinkSync(join(outDir, name));
      report.removed.push(name);
    }
  }

  const sidecar = {
    version,
    width: TV_WIDTH,
    height: TV_HEIGHT,
    coverMinAspect,
    sources: nextSources
  };
  const sidecarText = JSON.stringify(sidecar, null, 2) + '\n';
  let oldText = '';
  try { oldText = readFileSync(sidecarPath, 'utf8'); } catch (e) { /* new file */ }
  if (oldText !== sidecarText) writeFileSync(sidecarPath, sidecarText);

  return report;
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  processAll({ root, log: (message) => console.log(message) }).then((report) => {
    console.log(
      `TV versions: ${report.processed.length} processed, ${report.skipped.length} up to date, ` +
      `${report.failed.length} failed, ${report.removed.length} orphan(s) removed`
    );
    if (report.failed.length) {
      console.warn('Some photos could not be converted; the manifest keeps their original URL.');
    }
  }, (err) => {
    console.error(err && err.message ? err.message : err);
    process.exit(1);
  });
}
