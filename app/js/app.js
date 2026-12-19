/*
 * TV Photos - full-screen slideshow for the tv-photos manifest.
 *
 * Kept deliberately plain ES5-style JavaScript: Samsung TVs in the wild run
 * Tizen 3+ (old Chromium), where modern syntax is not guaranteed.
 */
(function () {
  'use strict';

  var Core = window.TVPhotosCore;
  var DEFAULTS = window.TV_PHOTOS_CONFIG || {};
  var cfg = Core.buildConfig(DEFAULTS, window.location.href, window.location.search);
  var isTizen = typeof window.tizen !== 'undefined';

  var KEY = {
    LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40,
    ENTER: 13, BACK: 10009, ESC: 27, BACKSPACE: 8,
    PLAY: 415, PAUSE: 19, PLAY_PAUSE: 10252, FF: 417, REWIND: 412, INFO: 457
  };

  var BAD_COOLDOWN_MS = 10 * 60 * 1000;
  var HISTORY_LIMIT = 50;
  var RETRY_DELAY_MS = 20000;

  function byId(id) { return document.getElementById(id); }

  var stage = byId('stage');
  var boot = byId('boot');
  var bootMsg = byId('boot-msg');
  var hud = byId('hud');
  var hudMain = byId('hud-main');
  var hudSub = byId('hud-sub');

  var layers = [
    { el: stage.querySelector('.slide[data-layer="0"]'), ambient: null, frame: null, anim: null, token: 0 },
    { el: stage.querySelector('.slide[data-layer="1"]'), ambient: null, frame: null, anim: null, token: 0 }
  ];
  layers.forEach(function (l) {
    l.ambient = l.el.querySelector('.ambient');
    l.frame = l.el.querySelector('.frame');
    l.el.style.transitionDuration = cfg.fadeMs + 'ms';
  });

  // ---------- state ----------
  var items = [];            // normalized manifest, in manifest order
  var byKey = {};            // key -> item
  var fresh = [];            // keys added by a later refresh, shown next
  var bag = [];              // shuffle bag (popped from the end)
  var bagSeq = 0;
  var shuffleOn = cfg.shuffle;
  var historyKeys = [];      // keys actually displayed
  var historyPos = -1;
  var currentKey = null;
  var current = null;
  var bad = {};              // key -> time a load failed (skipped for 10 min)
  var paused = false;
  var busy = false;
  var started = false;
  var layerFront = -1;
  var showSeq = 0;
  var slideTimer = null;
  var dueAt = 0;
  var remaining = 0;

  var manifestFetching = false;
  var refreshTimer = null;
  var lastRefreshAttempt = 0;

  var imageCache = {};       // key -> { img, at }
  var loading = {};          // key -> Promise<img>
  var bootHidden = false;
  var hudTimer = null;
  var hudVisible = false;

  // ---------- small helpers ----------
  function stopSlideTimer() {
    if (slideTimer) { clearTimeout(slideTimer); slideTimer = null; }
  }

  function isBad(key) {
    var t = bad[key];
    if (!t) return false;
    if (Date.now() - t > BAD_COOLDOWN_MS) { delete bad[key]; return false; }
    return true;
  }

  function saveCache() {
    try {
      window.localStorage.setItem('tvphotos.v1.' + Core.hashString(cfg.manifestUrl), JSON.stringify({
        savedAt: Date.now(),
        items: items.slice(0, 500)
      }));
    } catch (e) { /* storage full or unavailable: not fatal */ }
  }

  function loadCachedItems() {
    try {
      var raw = window.localStorage.getItem('tvphotos.v1.' + Core.hashString(cfg.manifestUrl));
      if (!raw) return [];
      var obj = JSON.parse(raw);
      if (!obj || !Array.isArray(obj.items)) return [];
      return Core.normalizeManifest(obj.items, cfg.manifestUrl);
    } catch (e) { return []; }
  }

  // ---------- boot screen ----------
  function showBoot(message, isError) {
    bootHidden = false;
    boot.style.display = 'flex';
    boot.classList.remove('hide');
    if (isError) boot.classList.add('error'); else boot.classList.remove('error');
    if (message && bootMsg.textContent !== message) bootMsg.textContent = message;
  }

  function hideBoot() {
    if (bootHidden) return;
    bootHidden = true;
    boot.classList.add('hide');
    setTimeout(function () {
      if (bootHidden) boot.style.display = 'none';
    }, 550);
  }

  // ---------- HUD (only visible for a moment after a remote press) ----------
  function renderHud() {
    if (!current) {
      hudMain.textContent = items.length ? 'Loading photo' : 'Loading photos';
      hudSub.textContent = items.length ? '' : '';
      return;
    }
    var idx = -1;
    for (var i = 0; i < items.length; i++) {
      if (items[i].key === currentKey) { idx = i; break; }
    }
    var title = Core.displayTitle(current);
    hudMain.textContent = title || ('Photo ' + (idx >= 0 ? idx + 1 : '?') + ' of ' + items.length);
    var bits = [paused ? 'Paused' : 'Playing'];
    if (!shuffleOn) bits.push('In order');
    bits.push(idx >= 0 ? (idx + 1) + ' / ' + items.length : items.length + ' photos');
    hudSub.textContent = bits.join(' \u00b7 ');
  }

  function flashHud(message) {
    if (message) {
      hudMain.textContent = message;
      hudSub.textContent = '';
    } else {
      renderHud();
    }
    hud.classList.add('show');
    hudVisible = true;
    if (hudTimer) clearTimeout(hudTimer);
    hudTimer = setTimeout(function () {
      hudTimer = null;
      hud.classList.remove('show');
      hudVisible = false;
    }, cfg.hudMs);
  }

  // ---------- image cache / loader ----------
  function getImage(key, url) {
    if (imageCache[key]) {
      imageCache[key].at = Date.now();
      return Promise.resolve(imageCache[key].img);
    }
    if (loading[key]) return loading[key];

    var p = new Promise(function (resolve, reject) {
      var img = new Image();
      var settled = false;
      var timer = null;
      function cleanup() {
        if (timer) { clearTimeout(timer); timer = null; }
        img.onload = null;
        img.onerror = null;
      }
      function ok() {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(img);
      }
      function fail() {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('load failed: ' + url));
      }
      img.decoding = 'async';
      img.alt = '';
      img.onload = ok;
      img.onerror = fail;
      timer = setTimeout(fail, cfg.imageTimeoutMs);
      img.src = url;
      if (img.decode) {
        img.decode().then(ok, function () {
          if (img.complete && img.naturalWidth) ok(); else fail();
        });
      }
    });

    loading[key] = p;
    p.then(function (img) {
      delete loading[key];
      imageCache[key] = { img: img, at: Date.now() };
    }, function () {
      delete loading[key];
    });
    return p;
  }

  // ---------- picking the next photo ----------
  function pickNextKey() {
    var k;
    while (fresh.length) {
      k = fresh.shift();
      if (k !== currentKey && byKey[k] && !isBad(k)) return k;
    }
    var len = items.length;
    if (!len) return null;

    if (shuffleOn) {
      var guard = len * 2 + 4;
      while (guard-- > 0) {
        if (!bag.length) {
          bag = Core.shuffleKeys(items.map(function (it) { return it.key; }), Date.now() + ':' + (bagSeq++));
        }
        k = bag.pop();
        if (k && k !== currentKey && byKey[k] && !isBad(k)) return k;
      }
      for (var i = 0; i < len; i++) {
        k = items[i].key;
        if (k !== currentKey && !isBad(k)) return k;
      }
      return null;
    }

    var idx = -1;
    if (currentKey) {
      for (var j = 0; j < len; j++) {
        if (items[j].key === currentKey) { idx = j; break; }
      }
    }
    for (var step = 1; step <= len; step++) {
      k = items[(idx + step + len) % len].key;
      if (k !== currentKey && !isBad(k)) return k;
    }
    return null;
  }

  // What would we show next? Does not change the bag or the fresh queue.
  function peekNextKeys(n) {
    var out = [];
    function add(k) {
      if (out.length >= n) return;
      if (k && k !== currentKey && byKey[k] && !isBad(k) && out.indexOf(k) < 0) out.push(k);
    }
    if (shuffleOn) {
      for (var i = 0; i < fresh.length; i++) add(fresh[i]);
      for (var j = bag.length - 1; j >= 0; j--) add(bag[j]);
      for (var m = 0; m < items.length; m++) add(items[m].key);
    } else {
      var idx = -1;
      if (currentKey) {
        for (var a = 0; a < items.length; a++) {
          if (items[a].key === currentKey) { idx = a; break; }
        }
      }
      for (var step = 1; step <= items.length; step++) add(items[(idx + step + items.length) % items.length].key);
    }
    return out;
  }

  function pickPreviousFromHistory() {
    for (var i = historyPos - 1; i >= 0; i--) {
      var k = historyKeys[i];
      if (byKey[k] && !isBad(k)) return { index: i, key: k };
    }
    return null;
  }

  function trimCache() {
    var keys = Object.keys(imageCache);
    if (keys.length <= cfg.cacheSize) return;
    var protect = {};
    if (currentKey) protect[currentKey] = true;
    peekNextKeys(cfg.preload + 1).forEach(function (k) { protect[k] = true; });
    var prev = pickPreviousFromHistory();
    if (prev) protect[prev.key] = true;
    keys.sort(function (a, b) { return imageCache[a].at - imageCache[b].at; });
    for (var i = 0; i < keys.length; i++) {
      if (Object.keys(imageCache).length <= cfg.cacheSize) break;
      if (protect[keys[i]]) continue;
      delete imageCache[keys[i]];
    }
  }

  function preloadUpcoming() {
    if (!items.length) return;
    var keys = peekNextKeys(cfg.preload);
    var prev = pickPreviousFromHistory();
    if (prev && keys.indexOf(prev.key) < 0) keys.push(prev.key);
    keys.forEach(function (k) {
      if (!k || k === currentKey || imageCache[k] || loading[k] || isBad(k)) return;
      getImage(k, byKey[k].url).then(function () {
        trimCache();
      }, function () {
        bad[k] = Date.now();
      });
    });
    trimCache();
  }

  // ---------- rendering ----------
  function startKenBurns(layer, img, key) {
    if (layer.anim) { try { layer.anim.cancel(); } catch (e) { /* ignore */ } layer.anim = null; }
    if (!cfg.kenBurns || !img.animate) return;
    var rnd = Core.mulberry32(Core.hashString(key + ':' + new Date().toDateString()));
    var dx = ((rnd() * 2 - 1) * 1.2).toFixed(2);
    var dy = ((rnd() * 2 - 1) * 0.7).toFixed(2);
    var duration = cfg.intervalMs + cfg.fadeMs * 2 + 4000;
    var zoomIn = rnd() < 0.5;
    var from = zoomIn ? 'scale(1) translate3d(0, 0, 0)' : 'scale(1.045) translate3d(' + dx + '%, ' + dy + '%, 0)';
    var to = zoomIn ? 'scale(1.045) translate3d(' + dx + '%, ' + dy + '%, 0)' : 'scale(1) translate3d(0, 0, 0)';
    layer.anim = img.animate(
      [{ transform: from }, { transform: to }],
      { duration: duration, easing: 'linear', fill: 'forwards' }
    );
    if (paused) { try { layer.anim.pause(); } catch (e) { /* ignore */ } }
  }

  function scheduleSlideTimer(ms) {
    stopSlideTimer();
    var delay = typeof ms === 'number' ? ms : cfg.intervalMs;
    if (delay < 250) delay = 250;
    dueAt = Date.now() + delay;
    remaining = delay;
    slideTimer = setTimeout(function () {
      slideTimer = null;
      remaining = 0;
      if (paused) return;
      if (busy) { scheduleSlideTimer(300); return; }
      advanceNext({ auto: true });
    }, delay);
  }

  function scheduleSlideRetry() {
    stopSlideTimer();
    dueAt = Date.now() + RETRY_DELAY_MS;
    remaining = RETRY_DELAY_MS;
    slideTimer = setTimeout(function () {
      slideTimer = null;
      remaining = 0;
      if (paused || busy) return;
      advanceNext({ auto: false });
    }, RETRY_DELAY_MS);
  }

  function display(key, item, img, opts) {
    if (opts.direction === 'prev' && typeof opts.historyIndex === 'number') {
      historyPos = opts.historyIndex;
    } else {
      if (historyPos < historyKeys.length - 1) historyKeys = historyKeys.slice(0, historyPos + 1);
      historyKeys.push(key);
      historyPos = historyKeys.length - 1;
      if (historyKeys.length > HISTORY_LIMIT) {
        historyKeys.shift();
        historyPos--;
      }
    }

    var nextIndex = layerFront < 0 ? 0 : 1 - layerFront;
    var layer = layers[nextIndex];
    var oldLayer = layerFront >= 0 ? layers[layerFront] : null;

    layer.token++;
    var myToken = layer.token;

    var ratio = (img.naturalWidth && img.naturalHeight) ? (img.naturalWidth / img.naturalHeight) : 1.78;
    if (ratio < 1.5) {
      // Portrait/square/4:3 photos: fill the pillarbox with a blurred copy.
      layer.ambient.style.backgroundImage = 'url("' + String(item.url).replace(/"/g, '%22') + '")';
      layer.ambient.style.display = 'block';
    } else {
      layer.ambient.style.backgroundImage = '';
      layer.ambient.style.display = 'none';
    }

    layer.frame.textContent = '';
    img.className = 'photo';
    layer.frame.appendChild(img);
    startKenBurns(layer, img, key);

    layer.el.style.zIndex = '2';
    if (oldLayer) oldLayer.el.style.zIndex = '1';

    if (oldLayer) {
      layer.el.classList.remove('instant');
      layer.el.classList.remove('show');
      void layer.el.offsetWidth; // start from opacity 0 on this layer
      requestAnimationFrame(function () {
        if (layer.token === myToken) layer.el.classList.add('show');
      });

      oldLayer.el.classList.remove('show');
      var oldToken = oldLayer.token;
      setTimeout(function () {
        if (oldLayer.token !== oldToken) return; // layer was reused as the new one
        if (oldLayer.anim) { try { oldLayer.anim.cancel(); } catch (e) { /* ignore */ } oldLayer.anim = null; }
        oldLayer.frame.textContent = '';
        oldLayer.ambient.style.backgroundImage = '';
        oldLayer.ambient.style.display = 'none';
      }, cfg.fadeMs + 180);
    } else {
      layer.el.classList.add('instant');
      layer.el.classList.add('show');
      requestAnimationFrame(function () {
        if (layer.token === myToken) layer.el.classList.remove('instant');
      });
    }

    layerFront = nextIndex;
    currentKey = key;
    current = item;
    started = true;
    hideBoot();

    if (!paused) scheduleSlideTimer(); else remaining = cfg.intervalMs;
    preloadUpcoming();
    if (hudVisible) renderHud();
  }

  function handleLoadFailure(opts) {
    var attempt = (opts.attempt || 0) + 1;
    if (opts.direction === 'prev' && attempt <= 6) {
      var p = pickPreviousFromHistory();
      if (p) {
        requestShow(p.key, { direction: 'prev', historyIndex: p.index, attempt: attempt });
        return;
      }
    }
    if (attempt <= 6) {
      advanceNext({ auto: opts.auto, manual: opts.manual }, attempt);
      return;
    }
    showBoot('Photos could not be loaded \u2014 retrying\u2026', true);
    scheduleSlideRetry();
  }

  function requestShow(key, opts) {
    opts = opts || {};
    var item = byKey[key];
    if (!item) return;
    var seq = ++showSeq;
    stopSlideTimer();
    busy = true;
    getImage(key, item.url).then(function (img) {
      if (seq !== showSeq) return;
      busy = false;
      display(key, item, img, opts);
    }, function () {
      if (seq !== showSeq) return;
      busy = false;
      bad[key] = Date.now();
      handleLoadFailure(opts);
    });
  }

  function advanceNext(opts, attempt) {
    opts = opts || {};
    attempt = attempt || 0;
    var key = pickNextKey();
    if (!key) {
      if (currentKey && byKey[currentKey] && !isBad(currentKey)) {
        // Only one usable photo (or the rest are cooling off): stay put.
        if (!paused) scheduleSlideTimer();
        return;
      }
      showBoot(items.length ? 'Photos could not be loaded \u2014 retrying\u2026' : 'No photos yet \u2014 retrying\u2026', true);
      scheduleSlideRetry();
      return;
    }
    requestShow(key, { direction: 'next', attempt: attempt, auto: !!opts.auto, manual: !!opts.manual });
  }

  function nextPhoto() {
    advanceNext({ manual: true });
  }

  function prevPhoto() {
    var p = pickPreviousFromHistory();
    if (!p) {
      if (current) flashHud('First photo');
      return;
    }
    requestShow(p.key, { direction: 'prev', historyIndex: p.index, manual: true });
  }

  function togglePause(force) {
    var next = typeof force === 'boolean' ? force : !paused;
    if (next === paused) return;
    paused = next;
    if (paused) {
      if (slideTimer) {
        remaining = Math.max(0, dueAt - Date.now());
        stopSlideTimer();
      } else {
        remaining = 0;
      }
      layers.forEach(function (l) {
        if (l.anim) { try { l.anim.pause(); } catch (e) { /* ignore */ } }
      });
    } else {
      layers.forEach(function (l) {
        if (l.anim) { try { l.anim.play(); } catch (e) { /* ignore */ } }
      });
      if (!busy) {
        if (!currentKey) advanceNext({ manual: false });
        else if (slideTimer === null) scheduleSlideTimer(remaining > 0 ? Math.max(1000, remaining) : cfg.intervalMs);
      }
    }
    flashHud();
  }

  function toggleShuffle() {
    shuffleOn = !shuffleOn;
    bag = [];
    flashHud();
  }

  // ---------- manifest sync ----------
  function addCacheBust(url) {
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now();
  }

  function requestText(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      var done = false;
      function finish(ok, value) {
        if (done) return;
        done = true;
        if (ok) resolve(value); else reject(value);
      }
      try {
        xhr.open('GET', url, true);
        xhr.timeout = timeoutMs;
        xhr.onload = function () {
          if (xhr.status >= 200 && xhr.status < 300) finish(true, xhr.responseText);
          else finish(false, new Error('HTTP ' + xhr.status));
        };
        xhr.onerror = function () { finish(false, new Error('Network error')); };
        xhr.ontimeout = function () { finish(false, new Error('Timed out')); };
        xhr.onabort = function () { finish(false, new Error('Aborted')); };
        xhr.send();
      } catch (e) {
        finish(false, e);
      }
    });
  }

  function scheduleRefresh(ms) {
    if (refreshTimer) clearTimeout(refreshTimer);
    var delay = typeof ms === 'number' ? ms : cfg.refreshMs;
    refreshTimer = setTimeout(function () {
      refreshTimer = null;
      refreshManifest('timer');
    }, delay);
  }

  function applyManifest(next) {
    var hadItems = items.length > 0;
    var diff = Core.diffItems(items, next);
    items = next;
    byKey = {};
    items.forEach(function (it) { byKey[it.key] = it; });

    if (hadItems) {
      // New uploads jump the queue once (newest first, as the manifest orders them).
      diff.added.forEach(function (it) {
        if (it.key !== currentKey && fresh.indexOf(it.key) < 0) fresh.push(it.key);
      });
    }
    fresh = fresh.filter(function (k) { return byKey[k] && k !== currentKey; });
    bag = bag.filter(function (k) { return byKey[k]; });
    saveCache();

    if (!started) {
      if (items.length) startSlideshow();
    } else if (!currentKey && !busy && items.length) {
      advanceNext({ manual: false });
    } else if (currentKey) {
      preloadUpcoming();
    }
  }

  function refreshManifest(reason) {
    if (manifestFetching) return;
    var now = Date.now();
    if (reason === 'focus' && now - lastRefreshAttempt < 60000) return;
    lastRefreshAttempt = now;
    manifestFetching = true;
    if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }

    requestText(addCacheBust(cfg.manifestUrl), Math.min(15000, Math.max(5000, cfg.imageTimeoutMs))).then(function (text) {
      manifestFetching = false;
      var data;
      try { data = JSON.parse(text); } catch (e) { throw new Error('Manifest is not valid JSON'); }
      var next = Core.normalizeManifest(data, cfg.manifestUrl);
      if (!next.length) throw new Error('Manifest has no usable photos');
      console.log('[tv-photos] manifest: ' + next.length + ' photos');
      applyManifest(next);
      scheduleRefresh(cfg.refreshMs);
    }).catch(function (err) {
      manifestFetching = false;
      console.warn('[tv-photos] manifest refresh failed: ' + (err && err.message ? err.message : err));
      if (!items.length) {
        showBoot('Can\u2019t load photos yet \u2014 retrying\u2026', true);
        scheduleRefresh(cfg.bootRetryMs);
      } else {
        scheduleRefresh(cfg.refreshMs);
      }
    });
  }

  function startSlideshow() {
    started = true;
    advanceNext({ manual: false });
  }

  // ---------- input ----------
  function onKeyDown(e) {
    if (e.defaultPrevented) return;
    var k = e.keyCode;

    if (k === KEY.LEFT || k === KEY.REWIND) { e.preventDefault(); prevPhoto(); return; }
    if (k === KEY.RIGHT || k === KEY.FF) { e.preventDefault(); nextPhoto(); return; }
    if (k === KEY.ENTER || k === KEY.PLAY_PAUSE) {
      e.preventDefault();
      if (e.repeat) return;
      togglePause();
      return;
    }
    if (k === KEY.PLAY) { e.preventDefault(); togglePause(false); return; }
    if (k === KEY.PAUSE) { e.preventDefault(); togglePause(true); return; }
    if (k === KEY.UP || k === KEY.INFO) { e.preventDefault(); flashHud(); return; }
    if (k === KEY.DOWN) { e.preventDefault(); if (e.repeat) return; toggleShuffle(); return; }

    if (!isTizen) {
      if (k === 32) { e.preventDefault(); if (!e.repeat) togglePause(); return; } // Space
      if (k === 70) { toggleFullscreen(); return; }                               // F
      if (k === 82) { refreshManifest('manual'); return; }                        // R
      if (k === 78) { nextPhoto(); return; }                                      // N
      if (k === 80) { prevPhoto(); return; }                                      // P
    }
  }

  function toggleFullscreen() {
    var doc = document;
    try {
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc);
      } else {
        var el = doc.documentElement;
        (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
      }
    } catch (e) { /* ignore */ }
  }

  function registerTvKeys() {
    if (!isTizen || !window.tizen || !window.tizen.tvinputdevice) return;
    ['MediaPlay', 'MediaPause', 'MediaPlayPause', 'MediaFastForward', 'MediaRewind', 'Info'].forEach(function (name) {
      try { window.tizen.tvinputdevice.registerKey(name); } catch (e) { /* not available on this model */ }
    });
  }

  var cursorTimer = null;
  function wakeCursor() {
    if (isTizen) return;
    document.body.classList.remove('idle');
    if (cursorTimer) clearTimeout(cursorTimer);
    cursorTimer = setTimeout(function () { document.body.classList.add('idle'); }, 2000);
  }

  function bindUi() {
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousemove', wakeCursor);

    if (!isTizen) {
      // Desktop preview convenience only.
      stage.addEventListener('click', function () { nextPhoto(); });
    }
    window.addEventListener('online', function () { refreshManifest('online'); });
    window.addEventListener('focus', function () { refreshManifest('focus'); });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) refreshManifest('visible');
    });
  }

  // ---------- startup ----------
  function init() {
    bindUi();
    registerTvKeys();

    var cached = loadCachedItems();
    if (cached.length) {
      items = cached;
      byKey = {};
      items.forEach(function (it) { byKey[it.key] = it; });
      startSlideshow();
    } else {
      showBoot('Loading photos\u2026', false);
    }
    refreshManifest('startup');
  }

  // Small hook for debugging on the TV and for the headless smoke test.
  window.TVPhotosApp = {
    getState: function () {
      return {
        ready: !!currentKey,
        paused: paused,
        shuffleOn: shuffleOn,
        total: items.length,
        current: currentKey,
        currentTitle: current ? current.title : '',
        historyPos: historyPos,
        historyLength: historyKeys.length,
        fresh: fresh.slice(),
        bootHidden: bootHidden,
        layerFront: layerFront
      };
    },
    next: nextPhoto,
    prev: prevPhoto,
    pause: function () { togglePause(true); },
    play: function () { togglePause(false); },
    toggleShuffle: toggleShuffle,
    refresh: function () { refreshManifest('manual'); },
    config: cfg
  };

  init();
}());
