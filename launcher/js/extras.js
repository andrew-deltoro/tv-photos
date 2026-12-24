/*
 * K&A extras for Glass Home (Tizen 4 / 2018-safe: ES5, XMLHttpRequest only).
 *
 * 1) Market ticker: reads ONE static file from deltoro.dev
 *    (https://deltoro.dev/data/quotes.json), which is refreshed server-side
 *    because Yahoo sends no CORS headers and a TV browser cannot read it.
 *    If that file is missing, it falls back to CoinGecko directly so the
 *    widget still shows something useful.
 * 2) Words of wisdom: local quote list, one per clock hour, no network.
 */
(function () {
  'use strict';

  var QUOTES_URL = 'https://deltoro.dev/data/quotes.json';
  // Watch + cook feeds are generated daily by the tv-photos GitHub Action and
  // served from raw.githubusercontent.com (CORS *). Fall back to the old
  // deltoro.dev files if GitHub is unreachable.
  var PICKS_URL = 'https://raw.githubusercontent.com/andrew-deltoro/tv-photos/main/data/picks.json';
  var RECIPES_URL = 'https://raw.githubusercontent.com/andrew-deltoro/tv-photos/main/data/recipes.json';
  var OLD_PICKS_URL = 'https://deltoro.dev/data/picks.json';
  var OLD_RECIPES_URL = 'https://deltoro.dev/data/recipes.json';
  var PICK_MS = 20000;
  var CRYPTO_URL = 'https://api.coingecko.com/api/v3/coins/markets' +
    '?vs_currency=usd&order=volume_desc&per_page=10&page=1&sparkline=false';
  var STABLES = { USDT: 1, USDC: 1, DAI: 1, FDUSD: 1, TUSD: 1, BUSD: 1, USDD: 1, PYUSD: 1, USDE: 1, XUSD: 1 };
  var TICKER_MS = 5 * 60 * 1000;
  var WISDOM_MS = 60 * 1000;

  var WISDOM = [
    ['You have power over your mind \u2014 not outside events. Realize this, and you will find strength.', 'Marcus Aurelius'],
    ['We suffer more often in imagination than in reality.', 'Seneca'],
    ['The impediment to action advances action. What stands in the way becomes the way.', 'Marcus Aurelius'],
    ['Waste no more time arguing what a good man should be. Be one.', 'Marcus Aurelius'],
    ['Let everything happen to you: beauty and terror. Just keep going. No feeling is final.', 'Rilke'],
    ['The only way out is through.', 'Robert Frost'],
    ['Tell me, what is it you plan to do with your one wild and precious life?', 'Mary Oliver'],
    ['Nothing is so much to be feared as fear.', 'Thoreau'],
    ['In the middle of winter, I at last discovered that there was in me an invincible summer.', 'Camus'],
    ['The price of anything is the amount of life you exchange for it.', 'Thoreau'],
    ['It is not that we have a short time to live, but that we waste much of it.', 'Seneca'],
    ['He who has a why to live can bear almost any how.', 'Nietzsche'],
    ['Simplicity is the ultimate sophistication.', 'Leonardo da Vinci'],
    ['Between stimulus and response there is a space. In that space lies our freedom.', 'Viktor Frankl'],
    ['When we are no longer able to change a situation, we are challenged to change ourselves.', 'Viktor Frankl'],
    ['You do not rise to the level of your goals. You fall to the level of your systems.', 'James Clear'],
    ['Attention is the rarest and purest form of generosity.', 'Simone Weil'],
    ['Who looks outside, dreams; who looks inside, awakes.', 'Carl Jung'],
    ['Until you make the unconscious conscious, it will direct your life and you will call it fate.', 'Carl Jung'],
    ['The wound is the place where the light enters you.', 'Rumi'],
    ['Yesterday I was clever, so I wanted to change the world. Today I am wise, so I am changing myself.', 'Rumi'],
    ['A ship in harbor is safe, but that is not what ships are built for.', 'John Shedd'],
    ['Do not go where the path may lead; go instead where there is no path and leave a trail.', 'Emerson'],
    ['It is never too late to be what you might have been.', 'George Eliot'],
    ['The journey of a thousand miles begins with a single step.', 'Lao Tzu'],
    ['Knowing others is intelligence; knowing yourself is true wisdom.', 'Lao Tzu'],
    ['We are what we repeatedly do. Excellence, then, is not an act but a habit.', 'Will Durant'],
    ['The unexamined life is not worth living.', 'Socrates'],
    ['Man is condemned to be free.', 'Sartre'],
    ['Happiness is not something ready made. It comes from your own actions.', 'Dalai Lama'],
    ['What we think, we become.', 'Buddha'],
    ['The best time to plant a tree was twenty years ago. The second best time is now.', 'Proverb']
  ];

  var rowsEl = null;
  var noteEl = null;

  function xhrJson(url, onDone) {
    var req = new XMLHttpRequest();
    var finished = false;
    function done(v) {
      if (finished) { return; }
      finished = true;
      onDone(v);
    }
    try {
      req.open('GET', url, true);
      req.timeout = 12000;
      req.onreadystatechange = function () {
        if (req.readyState !== 4) { return; }
        if (req.status >= 200 && req.status < 300) {
          try { done(JSON.parse(req.responseText)); } catch (e) { done(null); }
        } else {
          done(null);
        }
      };
      req.ontimeout = function () { done(null); };
      req.onerror = function () { done(null); };
      req.send();
    } catch (e) {
      done(null);
    }
  }

  function fmtPrice(p) {
    if (typeof p !== 'number' || !isFinite(p)) { return '--'; }
    if (p >= 10000) { return p.toFixed(0); }
    if (p >= 1000) { return p.toFixed(1); }
    if (p >= 100) { return p.toFixed(2); }
    if (p >= 1) { return p.toFixed(2); }
    return p.toFixed(4);
  }

  function fmtChange(c) {
    if (typeof c !== 'number' || !isFinite(c)) { return '--'; }
    return (c >= 0 ? '+' : '') + c.toFixed(2) + '%';
  }

  function setNote(text) {
    if (noteEl) { noteEl.textContent = text || ''; }
  }

  function render(items) {
    if (!rowsEl) { return; }
    while (rowsEl.firstChild) { rowsEl.removeChild(rowsEl.firstChild); }

    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var row = document.createElement('div');
      row.className = 'row';

      var sym = document.createElement('span');
      sym.className = 'sym';
      sym.textContent = it.sym;

      var px = document.createElement('span');
      px.className = 'px';
      px.textContent = '$' + fmtPrice(it.price);

      var ch = document.createElement('span');
      ch.className = 'ch ' + (it.change >= 0 ? 'up' : 'dn');
      ch.textContent = fmtChange(it.change);

      row.appendChild(sym);
      row.appendChild(px);
      row.appendChild(ch);
      rowsEl.appendChild(row);
    }
  }

  function normalise(list, cryptoOnly) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it || !it.sym) { continue; }
      if (STABLES[String(it.sym).toUpperCase()]) { continue; }
      out.push({
        sym: String(it.sym).toUpperCase(),
        price: it.price,
        change: it.change,
        dollarVol: it.dollarVol || it.total_volume || 0,
        crypto: !!cryptoOnly || !!it.crypto
      });
    }
    out.sort(function (a, b) { return b.dollarVol - a.dollarVol; });
    return out.slice(0, 10);
  }

  function fallbackCrypto() {
    xhrJson(CRYPTO_URL, function (data) {
      if (!data || !data.length) {
        setNote('market data unavailable');
        return;
      }
      var mapped = [];
      for (var i = 0; i < data.length; i++) {
        mapped.push({
          sym: data[i].symbol,
          price: data[i].current_price,
          change: data[i].price_change_percentage_24h,
          crypto: true
        });
      }
      render(normalise(mapped, true));
      setNote('crypto only \u2014 deltoro.dev feed not live yet');
    });
  }

  function refreshTicker() {
    if (document.hidden) { return; }
    xhrJson(QUOTES_URL + '?t=' + Date.now(), function (data) {
      if (data && data.items && data.items.length) {
        render(normalise(data.items, false));
        setNote('');
      } else {
        fallbackCrypto();
      }
    });
  }

  function refreshWisdom() {
    var hour = Math.floor(Date.now() / 3600000);
    var pick = WISDOM[hour % WISDOM.length];
    var q = document.getElementById('wisdom-q');
    var a = document.getElementById('wisdom-a');
    if (q && a) {
      q.textContent = '\u201C' + pick[0] + '\u201D';
      a.textContent = pick[1];
    }
  }

  // ---------- what to watch / what to cook ----------
  var watch = [];
  var cook = [];
  var queue = [];
  var rot = 0;
  var pkHead = null, pkTitle = null, pkWhy = null, pkMeta = null, pkImg = null;

  // Interleave so the card alternates watch / cook rather than showing one
  // list then the other.
  function buildQueue() {
    queue = [];
    var w = 0, c = 0;
    while (w < watch.length || c < cook.length) {
      if (w < watch.length) { queue.push({ t: 'w', d: watch[w++] }); }
      if (c < cook.length) { queue.push({ t: 'c', d: cook[c++] }); }
    }
  }

  function showNext() {
    if (!queue.length || !pkTitle) { return; }
    var entry = queue[rot % queue.length];
    rot++;
    var p = entry.d || {};

    // Photo of the dish / poster, when the feed has one. Text-only otherwise.
    if (pkImg) {
      if (p.img) {
        if (pkImg.getAttribute('src') !== p.img) { pkImg.src = p.img; }
        pkImg.style.display = 'block';
      } else {
        pkImg.removeAttribute('src');
        pkImg.style.display = 'none';
      }
    }

    if (entry.t === 'c') {
      pkHead.textContent = 'What to make';
      pkTitle.textContent = p.title || '';
      pkWhy.textContent = p.why || '';
      pkMeta.textContent = [p.time, (p.tags || []).join(' / ')]
        .filter(Boolean).join(' \u00B7 ');
    } else {
      pkHead.textContent = 'What to watch';
      pkTitle.textContent = p.title + (p.year ? ' (' + p.year + ')' : '');
      pkWhy.textContent = p.why || '';
      pkMeta.textContent = [p.kind, p.cast, (p.tags || []).join(' / ')]
        .filter(Boolean).join(' \u00B7 ');
    }
  }

  function refreshPicks() {
    if (document.hidden) { return; }
    function apply(data, fallbackUrl, setter) {
      if (data && data.items && data.items.length) {
        setter(data.items);
        buildQueue();
        if (!rot) { showNext(); }
        return;
      }
      // Feed missing or malformed: try the old deltoro.dev copy so the card
      // keeps working if GitHub is unreachable.
      xhrJson(fallbackUrl + '?t=' + Date.now(), function (old) {
        if (!old || !old.items || !old.items.length) { return; }
        setter(old.items);
        buildQueue();
        if (!rot) { showNext(); }
      });
    }
    xhrJson(PICKS_URL + '?t=' + Date.now(), function (data) {
      apply(data, OLD_PICKS_URL, function (items) { watch = items; });
    });
    xhrJson(RECIPES_URL + '?t=' + Date.now(), function (data) {
      apply(data, OLD_RECIPES_URL, function (items) { cook = items; });
    });
  }

  // Match the right card to the left one so the two read as a pair.
  function syncCardHeight() {
    var left = document.getElementById('extras');
    var right = document.getElementById('picks');
    if (!left || !right) { return; }
    right.style.height = left.offsetHeight + 'px';
  }

  function build() {
    var stage = document.getElementById('stage');
    if (!stage) { return; }
    var wrap = document.createElement('div');
    wrap.id = 'extras';

    var head = document.createElement('div');
    head.className = 'ex-head';
    head.textContent = 'Top volume \u00B7 24h';

    rowsEl = document.createElement('div');
    rowsEl.id = 'ticker';

    noteEl = document.createElement('div');
    noteEl.className = 'ex-note';

    var wisdom = document.createElement('div');
    wisdom.id = 'wisdom';
    var q = document.createElement('div');
    q.className = 'q';
    q.id = 'wisdom-q';
    var a = document.createElement('div');
    a.className = 'a';
    a.id = 'wisdom-a';
    wisdom.appendChild(q);
    wisdom.appendChild(a);

    wrap.appendChild(head);
    wrap.appendChild(rowsEl);
    wrap.appendChild(noteEl);
    wrap.appendChild(wisdom);
    stage.appendChild(wrap);

    // Second card, right side: what to watch, rotated every 20 seconds.
    var pk = document.createElement('div');
    pk.id = 'picks';

    pkHead = document.createElement('div');
    pkHead.className = 'pk-head';
    pkHead.textContent = 'What to watch';

    pkImg = document.createElement('img');
    pkImg.className = 'pk-img';
    pkImg.style.display = 'none';
    pkImg.onerror = function () { pkImg.style.display = 'none'; };

    pkTitle = document.createElement('div');
    pkTitle.className = 'pk-title';
    pkWhy = document.createElement('div');
    pkWhy.className = 'pk-why';
    pkMeta = document.createElement('div');
    pkMeta.className = 'pk-meta';

    pk.appendChild(pkHead);
    pk.appendChild(pkImg);
    pk.appendChild(pkTitle);
    pk.appendChild(pkWhy);
    pk.appendChild(pkMeta);
    stage.appendChild(pk);

    refreshWisdom();
    refreshTicker();
    refreshPicks();

    setInterval(function () {
      refreshWisdom();
      if (!document.hidden) { refreshTicker(); }
    }, WISDOM_MS);
    setInterval(refreshTicker, TICKER_MS);
    // Advance with each background photo so the two stay in step; the timer is
    // only a fallback for when photos are paused.
    document.addEventListener('gh-photo', function () {
      showNext();
      syncCardHeight();
    });
    setInterval(showNext, PICK_MS * 3);
    setInterval(refreshPicks, 30 * 60 * 1000);
    setTimeout(syncCardHeight, 400);
    setTimeout(syncCardHeight, 2000);
    window.addEventListener('resize', syncCardHeight);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }
}());
