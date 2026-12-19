import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './helpers/fake-browser.mjs';

const A = 'https://example.test/photos/a.jpg';
const B = 'https://example.test/photos/b.jpg';
const C = 'https://example.test/photos/c.jpg';
const N = 'https://example.test/photos/new.jpg';
const BAD = 'https://example.test/photos/bad.jpg';
const MANIFEST = 'http%3A%2F%2Ftest%2Fphotos.json';

const BASE_MANIFEST = [
  { file: A, title: 'Alpha' },
  { file: B, title: 'Beta' },
  { file: C, title: 'Gamma' }
];

function query(overrides = {}) {
  const p = Object.assign({
    manifest: MANIFEST,
    interval: '5000',
    refresh: '60000',
    fade: '100',
    shuffle: '0',
    kenburns: '0',
    hud: '1000'
  }, overrides);
  return '?' + Object.entries(p).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}

const KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, INFO: 457 };

test('loads the manifest, shows the first photo and removes the boot screen', async () => {
  const h = createApp({ query: query(), manifest: BASE_MANIFEST });
  assert.equal(h.state().ready, false);
  await h.advance(50);
  const s = h.state();
  assert.equal(s.ready, true);
  assert.equal(s.total, 3);
  assert.equal(s.current, A);
  assert.equal(s.bootHidden, true);
  assert.equal(h.slides[0].classList.contains('show'), true);
  const frame = h.slides[0].querySelector('.frame');
  assert.equal(frame.children.length, 1);
  assert.equal(frame.children[0].src, A);
  assert.equal(h.server.imageRequests.length >= 1, true);
});

test('auto-advances in manifest order and wraps without repeating', async () => {
  const h = createApp({ query: query(), manifest: BASE_MANIFEST });
  await h.advance(50);
  assert.equal(h.state().current, A);
  await h.advance(5000);
  assert.equal(h.state().current, B);
  assert.equal(h.state().historyLength, 2);
  await h.advance(5000);
  assert.equal(h.state().current, C);
  await h.advance(5000);
  assert.equal(h.state().current, A);
  assert.equal(h.state().historyLength, 4);
});

test('remote keys: next, previous, pause/resume, HUD and shuffle toggle', async () => {
  const h = createApp({ query: query({ interval: '60000' }), manifest: BASE_MANIFEST });
  await h.advance(50);

  let ev = h.key(KEY.RIGHT);
  assert.equal(ev.defaultPrevented, true);
  await h.advance(30);
  assert.equal(h.state().current, B);

  h.key(KEY.LEFT);
  await h.advance(30);
  assert.equal(h.state().current, A);

  // Previous at the first photo does nothing and briefly says so.
  h.key(KEY.LEFT);
  await h.advance(30);
  assert.equal(h.state().current, A);
  assert.equal(h.elements.hud.classList.contains('show'), true);
  assert.match(h.elements['hud-main'].textContent, /First photo/);
  await h.advance(1100);
  assert.equal(h.elements.hud.classList.contains('show'), false);

  // OK pauses: auto-advance stops.
  h.key(KEY.ENTER);
  assert.equal(h.state().paused, true);
  await h.advance(120000);
  assert.equal(h.state().current, A);
  assert.equal(h.state().paused, true);

  // OK resumes; the next photo appears after the interval.
  h.key(KEY.ENTER);
  assert.equal(h.state().paused, false);
  await h.advance(60000);
  assert.equal(h.state().current, B);

  // Down toggles shuffle.
  assert.equal(h.state().shuffleOn, false);
  h.key(KEY.DOWN);
  assert.equal(h.state().shuffleOn, true);
  h.key(KEY.DOWN);
  assert.equal(h.state().shuffleOn, false);

  // Up/Info shows the HUD with the title.
  h.key(KEY.UP);
  assert.equal(h.elements.hud.classList.contains('show'), true);
  assert.equal(h.elements['hud-main'].textContent, 'Beta');
  await h.advance(1100);
  assert.equal(h.elements.hud.classList.contains('show'), false);

  // Info key does the same.
  h.key(KEY.INFO);
  assert.equal(h.elements.hud.classList.contains('show'), true);
});

test('a photo added to the manifest later jumps the queue once', async () => {
  const h = createApp({ query: query({ interval: '60000', refresh: '15000' }), manifest: BASE_MANIFEST });
  await h.advance(50);
  assert.equal(h.state().current, A);

  h.server.setManifest([{ file: N, title: 'Newest' }, ...BASE_MANIFEST]);
  await h.advance(15000); // refresh fires, XHR completes, manifest applied
  assert.ok(h.state().fresh.includes(N), 'new key should be queued');
  assert.equal(h.state().current, A, 'current photo is not interrupted');

  await h.advance(60000); // auto-advance picks the fresh photo
  assert.equal(h.state().current, N);
  assert.ok(!h.state().fresh.includes(N));
});

test('a broken photo is skipped for a working one', async () => {
  const h = createApp({
    query: query({ interval: '60000' }),
    manifest: [{ file: BAD, title: 'Broken' }, { file: A, title: 'Alpha' }, { file: B, title: 'Beta' }],
    images: (url) => (url === BAD ? null : { w: 1920, h: 1080 })
  });
  await h.advance(100);
  const s = h.state();
  assert.equal(s.ready, true);
  assert.equal(s.current, A);
  assert.equal(s.bootHidden, true);
});

test('shows an error, retries, and recovers when the manifest comes back', async () => {
  const h = createApp({ query: query({ retry: '5000', interval: '60000' }), manifest: BASE_MANIFEST });
  h.server.manifestOk = false;
  await h.advance(200);
  assert.equal(h.state().ready, false);
  assert.equal(h.state().bootHidden, false);
  assert.equal(h.elements.boot.classList.contains('error'), true);
  assert.match(h.elements['boot-msg'].textContent, /retrying/);

  h.server.manifestOk = true;
  await h.advance(5000 + 60);
  assert.equal(h.state().ready, true);
  assert.equal(h.state().current, A);
  assert.equal(h.state().bootHidden, true);
});

test('starts from the cached manifest when the network is down', async () => {
  const sharedStorage = new Map();
  const first = createApp({ query: query({ interval: '60000' }), manifest: BASE_MANIFEST, storage: sharedStorage });
  await first.advance(60);
  assert.equal(first.state().ready, true);
  assert.ok(sharedStorage.size > 0, 'manifest should be cached in localStorage');

  const second = createApp({ query: query({ interval: '60000' }), manifest: BASE_MANIFEST, storage: sharedStorage });
  second.server.manifestOk = false;
  await second.advance(100);
  const s = second.state();
  assert.equal(s.ready, true);
  assert.equal(s.total, 3);
  assert.equal(s.current, A);
  assert.equal(s.bootHidden, true);
  assert.equal(second.server.manifestCalls, 1, 'it still tried the network once');
});

test('shuffle mode visits every photo without showing the same one twice in a row', async () => {
  const h = createApp({ query: query({ shuffle: '1', interval: '5000', refresh: '60000' }), manifest: BASE_MANIFEST });
  await h.advance(50);
  const seen = [];
  for (let i = 0; i < 6; i++) {
    const s = h.state();
    assert.equal(s.ready, true);
    seen.push(s.current);
    await h.advance(5000);
  }
  for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1]);
  assert.deepEqual(Array.from(new Set(seen)).sort(), [A, B, C].sort());
});
