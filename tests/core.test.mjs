import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../app/js/core.js');

const MANIFEST = 'https://raw.githubusercontent.com/andrew-deltoro/tv-photos/main/photos.json';
const RAW = 'https://raw.githubusercontent.com/andrew-deltoro/tv-photos/main/photos';

test('normalizes the repo manifest', () => {
  const data = JSON.parse(readFileSync(new URL('../photos.json', import.meta.url), 'utf8'));
  const items = Core.normalizeManifest(data, MANIFEST);
  assert.ok(items.length >= 12, 'expected at least the starter photos');
  assert.equal(new Set(items.map((it) => it.key)).size, items.length, 'keys must be unique');
  for (const it of items) {
    assert.match(it.url, /^https:\/\/raw\.githubusercontent\.com\/andrew-deltoro\/tv-photos\/main\/photos(?:-tv)?\//);
    assert.match(it.url, /\.(jpe?g|png|webp|avif|gif|bmp)$/i);
    assert.equal(it.key, it.url);
  }
  // The seeded starter photos are still present and keep their titles.
  const banff = items.find((it) => it.url.endsWith('/01-banff-moraine-lake.jpg'));
  assert.ok(banff);
  assert.equal(banff.title, 'Banff moraine lake');
});

test('accepts wrapped manifests and resolves relative paths', () => {
  const items = Core.normalizeManifest({
    photos: [
      { file: 'photos/a.jpg', title: '  A   photo  ' },
      { src: '/photos/b.PNG' },
      { url: 'https://example.com/c.webp' },
      { path: 'photos/a.jpg', title: 'duplicate' }
    ]
  }, 'https://example.com/repo/main/photos.json');
  assert.deepEqual(items.map((it) => it.url), [
    'https://example.com/repo/main/photos/a.jpg',
    'https://example.com/photos/b.PNG',
    'https://example.com/c.webp'
  ]);
  assert.equal(items[0].title, 'A photo');
  assert.equal(items[0].author, '');
  assert.equal(items[0].licence, '');
});

test('drops malformed, non-image, non-http and credential-bearing entries', () => {
  const items = Core.normalizeManifest([
    null,
    'nope',
    {},
    { file: '' },
    { file: 'photos/a.txt' },
    { file: 'javascript:alert(1)//.jpg' },
    { file: 'ftp://example.com/a.jpg' },
    { file: 'https://user:pass@example.com/a.jpg' },
    { file: 'https://example.com/ok.jpg', title: 'ok', author: 'me', licence: 'CC0' }
  ], MANIFEST);
  assert.equal(items.length, 1);
  assert.equal(items[0].url, 'https://example.com/ok.jpg');
  assert.equal(items[0].author, 'me');
  assert.equal(items[0].licence, 'CC0');
});

test('caps the number of entries', () => {
  const many = Array.from({ length: 2500 }, (_, i) => ({ file: `photos/${i}.jpg` }));
  const items = Core.normalizeManifest(many, MANIFEST);
  assert.equal(items.length, 2000);
});

test('diffItems reports added and removed keys, keeping manifest order', () => {
  const a = { key: 'a' };
  const b = { key: 'b' };
  const c = { key: 'c' };
  const d = { key: 'd' };
  const diff = Core.diffItems([a, b, c], [d, c, b]);
  assert.deepEqual(diff.added.map((x) => x.key), ['d']);
  assert.deepEqual(diff.removedKeys, ['a']);
});

test('shuffleKeys is deterministic for a seed and never mutates its input', () => {
  const keys = Array.from({ length: 20 }, (_, i) => `k${i}`);
  const copy = keys.slice();
  const a = Core.shuffleKeys(keys, 'seed-1');
  const b = Core.shuffleKeys(keys, 'seed-1');
  assert.deepEqual(keys, copy);
  assert.deepEqual(a, b);
  assert.deepEqual(a.slice().sort(), copy.slice().sort());
  assert.notDeepEqual(Core.shuffleKeys(keys, 'seed-2'), a);
});

test('buildConfig defaults and query overrides', () => {
  const defaults = { manifestUrl: MANIFEST, intervalMs: 12000, refreshMs: 300000, fadeMs: 1400, cacheSize: 4, preload: 2, shuffle: true, kenBurns: true };
  const base = Core.buildConfig(defaults, 'http://127.0.0.1:5173/', '');
  assert.equal(base.manifestUrl, MANIFEST);
  assert.equal(base.intervalMs, 12000);
  assert.equal(base.shuffle, true);
  assert.equal(base.kenBurns, true);
  assert.equal(base.hudMs, 2800);

  const custom = Core.buildConfig(defaults, 'http://127.0.0.1:5173/?x=1', '?manifest=%2Fphotos.json&interval=999999&refresh=1&fade=-5&shuffle=0&kenburns=false&cacheSize=1&preload=9');
  assert.equal(custom.manifestUrl, 'http://127.0.0.1:5173/photos.json');
  assert.equal(custom.intervalMs, 300000, 'interval is clamped');
  assert.equal(custom.refreshMs, 15000, 'refresh is clamped');
  assert.equal(custom.fadeMs, 0, 'fade is clamped');
  assert.equal(custom.shuffle, false);
  assert.equal(custom.kenBurns, false);
  assert.equal(custom.cacheSize, 2);
  assert.equal(custom.preload, 1);
});

test('buildConfig rejects a credential-bearing manifest override', () => {
  const cfg = Core.buildConfig({ manifestUrl: MANIFEST }, 'http://localhost/', '?manifest=https%3A%2F%2Fuser%3Apass%40example.com%2Fp.json');
  assert.equal(cfg.manifestUrl, MANIFEST);
});

test('displayTitle hides unnamed upload titles', () => {
  assert.equal(Core.displayTitle({ title: '0' }), '');
  assert.equal(Core.displayTitle({ title: 'Photo' }), '');
  assert.equal(Core.displayTitle({ title: '' }), '');
  assert.equal(Core.displayTitle({ title: '  Banff   moraine lake ' }), 'Banff moraine lake');
});
