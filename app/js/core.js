/*
 * TV Photos - pure logic shared by the TV app and the unit tests.
 * No DOM, no network, no storage here.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TVPhotosCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEFAULT_MANIFEST_URL = 'https://raw.githubusercontent.com/andrew-deltoro/tv-photos/main/photos.json';
  var IMAGE_EXT_RE = /\.(?:jpe?g|png|gif|webp|avif|bmp)$/i;
  var MAX_ENTRIES = 2000;

  function parseQuery(search) {
    var q = {};
    String(search || '').replace(/^\?/, '').split('&').forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf('=');
      var k = i < 0 ? kv : kv.slice(0, i);
      var v = i < 0 ? '1' : kv.slice(i + 1);
      try {
        q[decodeURIComponent(k.replace(/\+/g, ' '))] = decodeURIComponent(v.replace(/\+/g, ' '));
      } catch (e) { /* ignore malformed pair */ }
    });
    return q;
  }

  // Only plain http(s) URLs without embedded credentials are allowed.
  function resolveHttpUrl(value, base) {
    if (typeof value !== 'string') return null;
    value = value.trim();
    if (!value || value.length > 4096) return null;
    try {
      var u = new URL(value, base);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      if (u.username || u.password) return null;
      return u.href;
    } catch (e) {
      return null;
    }
  }

  function cleanText(value, max) {
    if (typeof value !== 'string') return '';
    return value.replace(/\s+/g, ' ').trim().slice(0, max || 300);
  }

  /*
   * Accepts the repo's photos.json (an array of {file,title,author,licence})
   * or a wrapper such as {photos:[...]} / {items:[...]}. Returns normalized,
   * de-duplicated items with absolute URLs; malformed entries are dropped.
   */
  function normalizeManifest(data, manifestUrl) {
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (e) { return []; }
    }
    var base = resolveHttpUrl(manifestUrl, DEFAULT_MANIFEST_URL) || DEFAULT_MANIFEST_URL;
    var list = data;
    if (list && !Array.isArray(list)) list = list.photos || list.items || list.wallpapers;
    if (!Array.isArray(list)) return [];

    var out = [];
    var seen = {};
    for (var i = 0; i < list.length && i < MAX_ENTRIES; i++) {
      var w = list[i];
      if (!w || typeof w !== 'object') continue;
      var file = w.file || w.src || w.url || w.path;
      if (typeof file !== 'string' || !file) continue;
      var url = resolveHttpUrl(file, base);
      if (!url) continue;
      var pathname;
      try { pathname = new URL(url).pathname; } catch (e) { continue; }
      if (!IMAGE_EXT_RE.test(pathname)) continue;
      if (seen[url]) continue;
      seen[url] = true;
      out.push({
        key: url,
        url: url,
        title: cleanText(w.title, 200),
        author: cleanText(w.author, 200),
        licence: cleanText(w.licence || w.license, 200)
      });
    }
    return out;
  }

  // Keys added/removed between two normalized manifests.
  function diffItems(prevItems, nextItems) {
    var prev = {};
    var next = {};
    (prevItems || []).forEach(function (it) { if (it && it.key) prev[it.key] = true; });
    (nextItems || []).forEach(function (it) { if (it && it.key) next[it.key] = true; });
    return {
      added: (nextItems || []).filter(function (it) { return it && it.key && !prev[it.key]; }),
      removedKeys: (prevItems || []).filter(function (it) { return it && it.key && !next[it.key]; }).map(function (it) { return it.key; })
    };
  }

  function hashString(s) {
    s = String(s);
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  // Deterministic Fisher-Yates shuffle; returns a new array.
  function shuffleKeys(keys, seed) {
    var arr = (keys || []).slice();
    var rnd = mulberry32(hashString(seed == null ? 'tv-photos' : seed));
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  function toInt(value, fallback) {
    if (typeof value === 'number' && isFinite(value)) return Math.floor(value);
    if (typeof value === 'string' && /^\s*-?\d+\s*$/.test(value)) return parseInt(value, 10);
    return fallback;
  }

  function clampInt(value, fallback, min, max) {
    var n = toInt(value, fallback);
    if (n < min) n = min;
    if (n > max) n = max;
    return n;
  }

  function toBool(value, fallback) {
    if (typeof value === 'boolean') return value;
    if (typeof value !== 'string') return fallback;
    var s = value.trim().toLowerCase();
    if (s === '1' || s === 'true' || s === 'on' || s === 'yes') return true;
    if (s === '0' || s === 'false' || s === 'off' || s === 'no') return false;
    return fallback;
  }

  function buildConfig(defaults, locationHref, search) {
    var d = defaults || {};
    var q = parseQuery(search);
    var cfg = {};
    var base = locationHref || DEFAULT_MANIFEST_URL;

    var manifest = resolveHttpUrl(d.manifestUrl, base) || DEFAULT_MANIFEST_URL;
    if (q.manifest) manifest = resolveHttpUrl(q.manifest, base) || manifest;
    cfg.manifestUrl = manifest;

    cfg.intervalMs = clampInt(q.interval, clampInt(d.intervalMs, 12000, 2000, 300000), 2000, 300000);
    cfg.refreshMs = clampInt(q.refresh, clampInt(d.refreshMs, 300000, 15000, 3600000), 15000, 3600000);
    cfg.fadeMs = clampInt(q.fade, clampInt(d.fadeMs, 1400, 0, 5000), 0, 5000);
    cfg.bootRetryMs = clampInt(q.retry, clampInt(d.bootRetryMs, 10000, 3000, 120000), 3000, 120000);
    cfg.imageTimeoutMs = clampInt(d.imageTimeoutMs, 25000, 3000, 60000);
    cfg.hudMs = clampInt(q.hud, clampInt(d.hudMs, 2800, 800, 10000), 800, 10000);
    cfg.cacheSize = clampInt(q.cacheSize, clampInt(d.cacheSize, 4, 2, 8), 2, 8);
    cfg.preload = clampInt(q.preload, clampInt(d.preload, 2, 1, 3), 1, 3);
    if (cfg.preload > cfg.cacheSize - 1) cfg.preload = Math.max(1, cfg.cacheSize - 1);

    cfg.shuffle = toBool(q.shuffle, toBool(d.shuffle, true));
    var kenBurns = q.kenburns;
    if (kenBurns === undefined && q.still !== undefined) kenBurns = toBool(q.still, false) ? '0' : '1';
    cfg.kenBurns = toBool(kenBurns === undefined ? d.kenBurns : kenBurns, true);
    return cfg;
  }

  // The manifest uses "0" or "Photo" for unnamed phone uploads; don't show
  // those as if they were titles.
  function displayTitle(item) {
    if (!item) return '';
    var t = cleanText(item.title, 120);
    if (!t) return '';
    if (/^(photo|\d+)$/i.test(t)) return '';
    return t;
  }

  return {
    DEFAULT_MANIFEST_URL: DEFAULT_MANIFEST_URL,
    parseQuery: parseQuery,
    resolveHttpUrl: resolveHttpUrl,
    normalizeManifest: normalizeManifest,
    diffItems: diffItems,
    hashString: hashString,
    mulberry32: mulberry32,
    shuffleKeys: shuffleKeys,
    buildConfig: buildConfig,
    displayTitle: displayTitle
  };
}));
