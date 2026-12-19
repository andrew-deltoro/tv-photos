// Minimal fake browser for running app/js/*.js under Node's test runner.
// It implements only what the app touches: a tiny DOM, timers, XHR, Image,
// localStorage and requestAnimationFrame. No external dependencies.

import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..', '..', 'app');

class ClassList {
  constructor() { this.set = new Set(); }
  add(...names) { names.forEach((n) => this.set.add(n)); }
  remove(...names) { names.forEach((n) => this.set.delete(n)); }
  contains(name) { return this.set.has(name); }
  toggle(name, force) {
    if (force === undefined) force = !this.set.has(name);
    if (force) this.set.add(name); else this.set.delete(name);
    return force;
  }
}

class Element {
  constructor(tag, attrs = {}) {
    this.tagName = tag.toUpperCase();
    this.attrs = attrs;
    this.classList = new ClassList();
    this.style = {};
    this.children = [];
    this.parentNode = null;
    this.listeners = {};
    this._text = '';
  }
  get id() { return this.attrs.id || ''; }
  set className(value) {
    this.classList.set = new Set(String(value || '').split(/\s+/).filter(Boolean));
  }
  get className() { return Array.from(this.classList.set).join(' '); }
  getAttribute(name) { return this.attrs[name] === undefined ? null : this.attrs[name]; }
  set textContent(value) {
    this._text = String(value == null ? '' : value);
    this.children.forEach((c) => { c.parentNode = null; });
    this.children = [];
  }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) { this.children.splice(i, 1); child.parentNode = null; }
    return child;
  }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  dispatchEvent(type, event) {
    for (const fn of this.listeners[type] || []) fn(event);
  }
  click() { this.dispatchEvent('click', {}); }
  querySelector(selector) {
    return findFirst(this, selector);
  }
  get offsetWidth() { return 1920; }
}

function matches(el, selector) {
  // Supports ".class", "tag", and combinations used by the app.
  const classMatch = /\.([a-zA-Z0-9_-]+)/.exec(selector);
  const attrMatch = /\[([a-zA-Z0-9_-]+)="([^"]*)"\]/.exec(selector);
  const tagMatch = /^([a-zA-Z0-9]+)/.exec(selector);
  if (classMatch && !el.classList.contains(classMatch[1])) return false;
  if (attrMatch && el.getAttribute(attrMatch[1]) !== attrMatch[2]) return false;
  if (tagMatch && el.tagName !== tagMatch[1].toUpperCase()) return false;
  return true;
}

function findFirst(root, selector) {
  for (const child of root.children) {
    if (matches(child, selector)) return child;
    const nested = findFirst(child, selector);
    if (nested) return nested;
  }
  return null;
}

function makeSlide(index) {
  const slide = new Element('div', { class: 'slide', 'data-layer': String(index) });
  slide.classList.add('slide');
  slide.appendChild(new Element('div', { class: 'ambient' })).classList.add('ambient');
  slide.appendChild(new Element('div', { class: 'frame' })).classList.add('frame');
  return slide;
}

/**
 * Creates a running app instance.
 * options:
 *   query      - location.search (default '')
 *   manifest   - array or function returning array (or throwing)
 *   images     - map url -> {w,h} ; missing/custom error by returning null
 *   storage    - optional object to use as localStorage backing map
 *   startTime  - not used; fake timers start at 0
 */
export function createApp(options = {}) {
  const query = options.query || '';
  let now = 0;
  let nextTimerId = 1;
  const timers = new Map();
  const logs = [];
  const storage = options.storage || new Map();
  const images = options.images || {};
  let manifestSource = options.manifest || [];

  function setTimeoutFake(fn, delay) {
    const id = nextTimerId++;
    timers.set(id, { id, fn, due: now + Math.max(0, Number(delay) || 0) });
    return id;
  }
  function clearTimeoutFake(id) { timers.delete(id); }
  function setIntervalFake() { throw new Error('setInterval is not used by the app'); }

  async function flush() {
    for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
  }
  async function advance(ms) {
    const target = now + ms;
    await flush();
    for (;;) {
      let next = null;
      for (const t of timers.values()) {
        if (t.due > target) continue;
        if (!next || t.due < next.due || (t.due === next.due && t.id < next.id)) next = t;
      }
      if (!next) break;
      now = next.due;
      timers.delete(next.id);
      next.fn();
      await flush();
    }
    now = target;
    await flush();
  }

  // ----- fake DOM -----
  const documentListeners = {};
  const windowListeners = {};
  const document = {
    hidden: false,
    listeners: documentListeners,
    documentElement: new Element('html'),
    body: new Element('body'),
    fullscreenElement: null,
    getElementById(id) { return elements[id] || null; },
    addEventListener(type, fn) { (documentListeners[type] = documentListeners[type] || []).push(fn); },
    dispatchEvent(type, event) { for (const fn of documentListeners[type] || []) fn(event || {}); }
  };
  const stage = new Element('div', { id: 'stage', class: 'stage' });
  const slides = [makeSlide(0), makeSlide(1)];
  slides.forEach((s) => stage.appendChild(s));
  const boot = new Element('div', { id: 'boot', class: 'boot' });
  const bootMsg = new Element('div', { id: 'boot-msg', class: 'boot-msg' });
  const hud = new Element('div', { id: 'hud', class: 'hud' });
  const hudMain = new Element('div', { id: 'hud-main', class: 'hud-main' });
  const hudSub = new Element('div', { id: 'hud-sub', class: 'hud-sub' });
  hud.appendChild(hudMain);
  hud.appendChild(hudSub);
  const elements = { stage, boot, 'boot-msg': bootMsg, hud, 'hud-main': hudMain, 'hud-sub': hudSub };
  bootMsg.textContent = 'Loading photos…';
  boot.style.display = 'flex';

  // ----- fake network / images -----
  const server = {
    manifestOk: true,
    manifestCalls: 0,
    imageRequests: [],
    getManifest() {
      server.manifestCalls++;
      if (!server.manifestOk) throw new Error('offline');
      return typeof manifestSource === 'function' ? manifestSource() : manifestSource;
    },
    setManifest(next) { manifestSource = next; },
    image(url) {
      server.imageRequests.push(url);
      if (typeof images === 'function') return images(url);
      if (images && Object.prototype.hasOwnProperty.call(images, url)) return images[url];
      return { w: 1920, h: 1080 };
    }
  };

  class FakeImage {
    constructor() {
      this.naturalWidth = 0;
      this.naturalHeight = 0;
      this.complete = false;
      this.onload = null;
      this.onerror = null;
      this.alt = '';
      this.decoding = '';
      this.className = '';
      this.parentNode = null;
      this._src = '';
      this._waiters = [];
      this._settled = false;
      this._failed = false;
    }
    set src(url) {
      this._src = url;
      setTimeoutFake(() => {
        const res = server.image(url);
        if (res) {
          this.naturalWidth = res.w;
          this.naturalHeight = res.h;
          this.complete = true;
          this._settled = true;
          const waiters = this._waiters; this._waiters = [];
          waiters.forEach((w) => w.resolve());
          if (this.onload) this.onload();
        } else {
          this._failed = true;
          this._settled = true;
          const waiters = this._waiters; this._waiters = [];
          waiters.forEach((w) => w.reject(new Error('decode failed')));
          if (this.onerror) this.onerror();
        }
      }, 10);
    }
    get src() { return this._src; }
    decode() {
      if (this._failed) return Promise.reject(new Error('decode failed'));
      if (this._settled) return Promise.resolve();
      return new Promise((resolve, reject) => this._waiters.push({ resolve, reject }));
    }
  }

  class FakeXHR {
    constructor() {
      this.status = 0;
      this.responseText = '';
      this.onload = null;
      this.onerror = null;
      this.ontimeout = null;
      this.onabort = null;
      this.timeout = 0;
    }
    open(method, url) { this.method = method; this.url = url; }
    send() {
      setTimeoutFake(() => {
        try {
          const data = server.getManifest();
          this.status = 200;
          this.responseText = JSON.stringify(data);
          if (this.onload) this.onload();
        } catch (err) {
          this.status = 0;
          if (this.onerror) this.onerror();
        }
      }, 5);
    }
  }

  const localStorage = {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); },
    removeItem(key) { storage.delete(key); },
    clear() { storage.clear(); }
  };

  const location = {
    href: 'http://127.0.0.1:5173/' + query,
    search: query
  };

  const sandbox = {
    console: {
      log: (...a) => logs.push(['log', a.join(' ')]),
      warn: (...a) => logs.push(['warn', a.join(' ')]),
      error: (...a) => logs.push(['error', a.join(' ')])
    },
    location,
    document,
    localStorage,
    Image: FakeImage,
    XMLHttpRequest: FakeXHR,
    requestAnimationFrame: (fn) => setTimeoutFake(fn, 16),
    setTimeout: setTimeoutFake,
    clearTimeout: clearTimeoutFake,
    setInterval: setIntervalFake,
    URL,
    Promise,
    addEventListener(type, fn) { (windowListeners[type] = windowListeners[type] || []).push(fn); },
    removeEventListener() {},
    dispatchEvent(type, event) { for (const fn of windowListeners[type] || []) fn(event || {}); }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox);

  for (const file of ['js/core.js', 'js/config.js', 'js/app.js']) {
    vm.runInContext(readFileSync(join(APP, file), 'utf8'), context, { filename: file });
  }

  function key(code, repeat = false) {
    const event = {
      keyCode: code,
      repeat,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }
    };
    document.dispatchEvent('keydown', event);
    return event;
  }

  return {
    window: sandbox,
    document,
    elements,
    stage,
    slides,
    server,
    storage,
    logs,
    key,
    advance,
    flush,
    now: () => now,
    pendingTimers: () => timers.size,
    state: () => sandbox.TVPhotosApp.getState(),
    app: sandbox.TVPhotosApp
  };
}
