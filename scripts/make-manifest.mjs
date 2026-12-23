// scripts/make-manifest.mjs
//
// Rebuilds photos.json at the repo root from the images in photos/.
// Entries point at the 16:9 TV version in photos-tv/ when one exists,
// otherwise at the original in photos/. URLs are absolute
// raw.githubusercontent.com URLs so the TV can load them directly
// (raw.githubusercontent sends Access-Control-Allow-Origin: *).
//
// Run by .github/workflows/manifest.yml after each photo push, and locally
// with: npm run manifest (or npm run photos to build TV versions too).

import { readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const EXTS = /\.(jpe?g|png|webp|avif|bmp|gif)$/i;
export const DEFAULT_REPO = 'andrew-deltoro/tv-photos';

function titleFor(file) {
  const base = file
    .replace(EXTS, '')
    .replace(/^(IMG-)?\d{8}-\d{6}(?:-\d+)?-?/, '')   // Shortcut timestamp + iOS duplicate suffix
    .replace(/^\d{2}-/, '')                          // starter numeric prefix
    .replace(/[-_]+/g, ' ')
    .trim();
  if (!base) return 'Photo';
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/**
 * Writes <root>/photos.json from <root>/photos (and <root>/photos-tv when
 * present). Options allow tests to point at a temporary directory.
 */
export function buildManifest(opts = {}) {
  const root = resolve(opts.root || process.cwd());
  const dir = join(root, opts.dir || 'photos');
  const tvDir = join(root, opts.tvDir || 'photos-tv');
  const out = join(root, opts.out || 'photos.json');
  const repo = opts.repo || process.env.REPO_SLUG || DEFAULT_REPO;
  const branch = opts.branch || process.env.REPO_BRANCH || 'main';

  if (!existsSync(dir)) throw new Error(`No ${dir} directory.`);

  const base = `https://raw.githubusercontent.com/${repo}/${branch}/photos`;
  const tvBase = `https://raw.githubusercontent.com/${repo}/${branch}/photos-tv`;

  const all = readdirSync(dir).filter((f) => EXTS.test(f));

  // Newest uploads (timestamped by the Shortcut) first, then the seeded
  // starter photos in their intentional 01..12 order.
  const isUpload = (f) => /^(IMG-)?\d{8}-\d{6}/.test(f);
  const uploads = all.filter(isUpload).sort().reverse();
  const seeds = all.filter((f) => !isUpload(f)).sort();

  const files = [...uploads, ...seeds];

  const items = files.map((file) => {
    const stem = file.replace(EXTS, '');
    const tvName = `${stem}.jpg`;
    const useTv = existsSync(join(tvDir, tvName));
    const url = useTv
      ? `${tvBase}/${encodeURIComponent(tvName)}`
      : `${base}/${encodeURIComponent(file)}`;
    return {
      file: url,
      title: titleFor(file),
      author: '',
      licence: ''
    };
  });

  writeFileSync(out, JSON.stringify(items, null, 2) + '\n');
  return { out, items };
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  try {
    const result = buildManifest();
    console.log(`wrote ${result.out} with ${result.items.length} photos`);
  } catch (err) {
    console.error(err && err.message ? err.message : err);
    process.exit(1);
  }
}
