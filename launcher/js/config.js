/*
 * Glass Home - settings.
 *
 * Preview mode (a desktop browser, or ?preview=1 on the TV) uses a mock app
 * list and talks to the dev runner (node dev/run.js) instead of the TV service.
 *
 * Dock apps: each is resolved at start-up, first by the Tizen app IDs listed
 * (fast and exact), then by a case-insensitive name match over all installed
 * apps. Names are compared lower-case with "+" read as " plus" and other
 * punctuation removed, so "Disney+" is "disney plus". If the wrong app is
 * picked on the TV, put its exact Tizen app ID first in `ids`.
 */
(function () {
  'use strict';
  var q = {};
  String(location.search || '').replace(/^\?/, '').split('&').forEach(function (kv) {
    if (!kv) return;
    var i = kv.indexOf('=');
    try {
      q[decodeURIComponent(i < 0 ? kv : kv.slice(0, i))] = i < 0 ? '1' : decodeURIComponent(kv.slice(i + 1));
    } catch (e) { /* ignore malformed */ }
  });
  var preview = typeof window.tizen === 'undefined' || q.preview === '1';

  window.GH = window.GH || {};
  window.GH.query = q;
  window.GH.config = {
    preview: preview,
    // The photo/shortcut service in this package (app id <packageId>.Photos).
    serviceName: 'Photos',
    serviceBase: q.api || (preview ? 'http://127.0.0.1:18090' : 'http://127.0.0.1:8090'),
    // false: no photo website, so no + tile, shortcuts or uploaded photos; only
    // the bundled photos and the dock apps. For TVs that can't run the service
    // (2018 models have Node 4); also remove <tizen:service> and the
    // web.service feature from config.xml.
    photoService: false,

    // true on older TVs where apps won't start from the dock (on a 2018 TV
    // Netflix stayed black and Prime Video crashed): apps with a `storeId` are
    // opened through Samsung's own launcher (the TV's local API on port 8001,
    // as Smart Hub and phone remotes use), and the photos are hidden while an
    // app starts to free graphics memory. Falls back to the normal launch if
    // the launcher refuses. Off by default: not needed or tested on newer TVs.
    smartHubLaunch: true,

    // Optional HTTP(S) manifest on your NAS or another web server. Empty: off.
    // Paths in the list resolve relative to this URL. No photo service needed.
    photos: { remoteManifest: 'https://raw.githubusercontent.com/andrew-deltoro/tv-photos/main/photos.json', matchSky: false },

    photoIntervalMs: 15000,
    // How often to re-read the remote photo manifest so new uploads appear
    // without restarting the app. 0 disables the refresh.
    manifestRefreshMs: 600000,
    fadeMs: 1600,
    kenBurnsScale: 1.06,
    clockEveryMs: 15000,
    pollEveryMs: 20000,
    longPressMs: 700,
    // Date and time format, e.g. 'en-AU', 'en-GB', 'en-US'. Empty: the TV's own.
    locale: '',

    // How YouTube shortcuts are handed to the YouTube app. 'uri' sends
    // https://www.youtube.com/watch?v=...; 'payload' is Samsung's Smart Hub
    // deep-link form; 'both' sends both. Switchable on the TV under + (bottom
    // row). Tested on a 2023 Samsung on Tizen 8: 'payload' only worked while
    // YouTube was already running (from a fresh start YouTube showed "Who's
    // watching?" and dropped the video); 'uri' worked in both cases.
    youtubeMode: 'uri',

    // Weather under the clock (js/weather.js), from Open-Meteo (free, no key).
    // Off until you set your location. Find coordinates with
    // https://geocoding-api.open-meteo.com/v1/search?name=YOUR+TOWN
    weather: {
      enabled: false,
      place: '',                 // label under the forecast, e.g. 'Springfield'
      latitude: 0,
      longitude: 0,
      timezone: 'auto',          // or an IANA name such as 'Europe/London'
      temperatureUnit: 'celsius',   // or 'fahrenheit'
      refreshMs: 30 * 60 * 1000
    },

    // Screensaver (js/ambient.js): only the photos after this long idle.
    ambient: { enabled: true, afterMs: 3 * 60 * 1000 },

    // Evening dimming of the photos, by the TV's clock (24-hour).
    night: { enabled: true, from: '20:00', to: '06:00' },

    // The dock's apps, in order. Only apps that are actually installed on the
    // TV belong here: a tile for a missing app fails when selected. Add
    // entries back (with ids from `sdb shell 0 vd_applist`) if you install
    // Netflix, Prime Video, Disney+ or the browser.
    apps: [
      { key: 'youtube', label: 'YouTube', storeId: '111299001912', ids: ['9Ur5IzDKqV.TizenYouTube', 'com.samsung.tv.cobalt-yt'], names: ['^youtube$'], icon: false },
      { key: 'disney', label: 'Disney+', ids: ['MCmYXNxgcu.DisneyPlus'], names: ['^disney plus$', '\\bdisney'], icon: false },
      { key: 'prime', label: 'Prime Video', storeId: ['3201910019365', '3201512006785'], ids: ['org.tizen.primevideo', 'org.tizen.ignition', 'evKhCgZelL.AmazonIgnitionLauncher2'],
        names: ['^prime video$', '^amazon prime video$', '\\bprime video\\b'], icon: false },
      { key: 'hulu', label: 'Hulu', ids: [], names: ['^hulu$', '\\bhulu\\b'], icon: false },
      { key: 'peacock', label: 'Peacock', ids: [], names: ['^peacock$', '\\bpeacock\\b'], icon: false }
    ],

    // HDMI inputs on the dock, after the apps. `hdmi` is the port number; OK
    // switches the TV to it and opens Samsung's TV viewer full screen.
    inputs: []
  };
}());
