import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { processAll, derivativeName, TV_WIDTH, TV_HEIGHT } from '../scripts/build-tv-photos.mjs';
import { buildManifest } from '../scripts/make-manifest.mjs';

async function makeJpeg(path, width, height, background, metadata) {
  let pipeline = sharp({ create: { width, height, channels: 3, background } });
  if (metadata) pipeline = pipeline.withMetadata(metadata);
  await pipeline.jpeg({ quality: 90 }).toFile(path);
}

test('derivativeName maps every image extension to .jpg', () => {
  assert.equal(derivativeName('IMG-20260101-000000-0.jpg'), 'IMG-20260101-000000-0.jpg');
  assert.equal(derivativeName('holiday.JPEG'), 'holiday.jpg');
  assert.equal(derivativeName('scan.png'), 'scan.jpg');
});

test('builds 16:9 TV versions, skips unchanged sources, cleans up and tolerates broken files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tv-photos-test-'));
  try {
    const photos = join(root, 'photos');
    mkdirSync(photos);
    const wide = 'IMG-20260101-000000-0.jpg';
    const tall = 'IMG-20260101-000001-0.jpg';
    const rotated = '05-rotated.jpg';
    await makeJpeg(join(photos, wide), 2400, 1600, { r: 200, g: 90, b: 40 });
    await makeJpeg(join(photos, tall), 800, 1200, { r: 40, g: 120, b: 200 });
    // Pixels are 600x400, but EXIF orientation 6 means it is displayed as 400x600 (portrait).
    await makeJpeg(join(photos, rotated), 600, 400, { r: 60, g: 160, b: 80 }, { orientation: 6 });
    const originalHashes = new Map([wide, tall, rotated].map((f) => [f, readFileSync(join(photos, f))]));

    const first = await processAll({ root });
    assert.equal(first.processed.length, 3);
    assert.equal(first.failed.length, 0);
    assert.equal(first.skipped.length, 0);

    const sources = JSON.parse(readFileSync(join(root, 'photos-tv', 'sources.json'), 'utf8'));
    assert.equal(sources.version, 1);
    assert.equal(sources.width, TV_WIDTH);
    assert.equal(sources.height, TV_HEIGHT);
    assert.equal(sources.sources[wide].mode, 'cover');
    assert.equal(sources.sources[tall].mode, 'pad');
    assert.equal(sources.sources[rotated].mode, 'pad');
    assert.deepEqual(sources.sources[rotated].source, [400, 600], 'EXIF orientation is applied to dimensions');

    for (const file of [wide, tall, rotated]) {
      const out = join(root, 'photos-tv', derivativeName(file));
      assert.ok(existsSync(out));
      const meta = await sharp(out).metadata();
      assert.equal(meta.format, 'jpeg');
      assert.equal(meta.width, TV_WIDTH);
      assert.equal(meta.height, TV_HEIGHT);
      assert.equal(meta.exif, undefined, 'EXIF/GPS must be stripped from TV versions');
      assert.deepEqual(readFileSync(join(photos, file)), originalHashes.get(file), 'originals must not change');
    }

    // Second run: nothing changed, nothing is re-encoded.
    const second = await processAll({ root });
    assert.equal(second.processed.length, 0);
    assert.equal(second.skipped.length, 3);

    // Removing a source removes its TV version.
    rmSync(join(photos, tall));
    const third = await processAll({ root });
    assert.deepEqual(third.removed, [tall]);
    assert.ok(!existsSync(join(root, 'photos-tv', tall)));

    // A corrupt upload does not stop the run and is not retried until it changes.
    const broken = 'IMG-20260101-000003-0.jpg';
    writeFileSync(join(photos, broken), 'this is not a jpeg');
    const fourth = await processAll({ root });
    assert.deepEqual(fourth.failed.map((f) => f.file), [broken]);
    assert.ok(!existsSync(join(root, 'photos-tv', broken)));
    const fifth = await processAll({ root });
    assert.equal(fifth.failed.length, 0);
    assert.ok(fifth.skipped.includes(broken));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('manifest prefers the TV version, falls back to the original, and keeps upload/seed order', () => {
  const root = mkdtempSync(join(tmpdir(), 'tv-photos-manifest-'));
  try {
    const photos = join(root, 'photos');
    const tv = join(root, 'photos-tv');
    mkdirSync(photos);
    mkdirSync(tv);
    for (const name of ['IMG-20260101-000000-0.jpg', 'IMG-20260102-000000-0.jpg', '02-beta.jpg', '01-alpha.png', '03-fallback.jpg']) {
      writeFileSync(join(photos, name), 'placeholder');
    }
    for (const name of ['IMG-20260102-000000-0.jpg', '01-alpha.jpg']) {
      writeFileSync(join(tv, name), 'placeholder');
    }

    const result = buildManifest({ root, repo: 'acme/tv', branch: 'dev' });
    assert.equal(result.items.length, 5);
    assert.deepEqual(result.items.map((it) => it.file), [
      'https://raw.githubusercontent.com/acme/tv/dev/photos-tv/IMG-20260102-000000-0.jpg',
      'https://raw.githubusercontent.com/acme/tv/dev/photos/IMG-20260101-000000-0.jpg',
      'https://raw.githubusercontent.com/acme/tv/dev/photos-tv/01-alpha.jpg',
      'https://raw.githubusercontent.com/acme/tv/dev/photos/02-beta.jpg',
      'https://raw.githubusercontent.com/acme/tv/dev/photos/03-fallback.jpg'
    ]);
    assert.deepEqual(result.items.map((it) => it.title), ['Photo', 'Photo', 'Alpha', 'Beta', 'Fallback']);
    assert.deepEqual(JSON.parse(readFileSync(join(root, 'photos.json'), 'utf8')), result.items);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
