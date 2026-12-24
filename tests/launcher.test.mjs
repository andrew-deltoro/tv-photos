// Smoke test for the patched K & A launcher idea card (launcher/js/extras.js):
// it must fetch the new raw GitHub feeds and rotate between watch + cook items.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const EXTRAS = join(HERE, '..', 'launcher', 'js', 'extras.js');

class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.attrs = {};
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this._text = '';
    this.className = '';
    this.id = '';
  }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v == null ? '' : v); }
  get firstChild() { return this.children[0] || null; }
  appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) { this.children.splice(i, 1); child.parentNode = null; }
    return child;
  }
  getAttribute(name) { return this.attrs[name] === undefined ? null : this.attrs[name]; }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  removeAttribute(name) { delete this.attrs[name]; }
  set src(value) { this.attrs.src = String(value); }
  get src() { return this.attrs.src || ''; }
  findAll(pred, out = []) {
    for (const c of this.children) {
      if (pred(c)) out.push(c);
      c.findAll(pred, out);
    }
    return out;
  }
}

test('launcher extras fetches the new idea feeds and alternates watch / cook cards', () => {
  const stage = new El('div');
  stage.id = 'stage';
  const documentListeners = {};
  const document = {
    readyState: 'complete',
    hidden: false,
    getElementById(id) {
      if (stage.id === id) return stage;
      return stage.findAll((el) => el.id === id)[0] || null;
    },
    createElement(tag) { return new El(tag); },
    addEventListener(type, fn) { (documentListeners[type] = documentListeners[type] || []).push(fn); }
  };

  const picks = {
    items: [
      { title: 'Show One', year: 2024, kind: 'TV series', cast: 'BBC', why: 'Great show', tags: ['drama'], img: 'https://example.test/poster1.jpg' },
      { title: 'Movie Two', year: 2023, kind: 'Movie', cast: '', why: 'Fun film', tags: ['comedy'], img: 'https://example.test/poster2.jpg' }
    ]
  };
  const recipes = {
    items: [
      { title: 'Curry One', why: 'Tasty', time: '30 min', tags: ['curry'], img: 'https://example.test/curry1.jpg' },
      { title: 'Stew Two', why: 'Cozy', time: '40 min', tags: ['stew'] }
    ]
  };
  const requested = [];

  class FakeXHR {
    open(method, url) { this.url = url; }
    send() {
      requested.push(this.url);
      let data = null;
      if (this.url.includes('quotes.json')) data = { items: [{ sym: 'BTC', price: 100, change: 1.5 }] };
      else if (this.url.startsWith('https://raw.githubusercontent.com/') && this.url.includes('/data/picks.json')) data = picks;
      else if (this.url.startsWith('https://raw.githubusercontent.com/') && this.url.includes('/data/recipes.json')) data = recipes;
      if (data) {
        this.status = 200;
        this.responseText = JSON.stringify(data);
      } else {
        this.status = 404;
        this.responseText = '';
      }
      this.readyState = 4;
      if (this.onreadystatechange) this.onreadystatechange();
    }
  }

  const timers = [];
  const sandbox = {
    document,
    XMLHttpRequest: FakeXHR,
    setInterval: (fn, ms) => timers.push({ fn, ms, interval: true }),
    setTimeout: (fn, ms) => timers.push({ fn, ms, interval: false }),
    addEventListener() {},
    console
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(EXTRAS, 'utf8'), sandbox, { filename: 'extras.js' });

  // The new feeds are requested from raw.githubusercontent.com.
  assert.ok(requested.some((u) => u.startsWith('https://raw.githubusercontent.com/andrew-deltoro/tv-photos/main/data/picks.json')));
  assert.ok(requested.some((u) => u.startsWith('https://raw.githubusercontent.com/andrew-deltoro/tv-photos/main/data/recipes.json')));
  assert.ok(!requested.some((u) => u.startsWith('https://deltoro.dev/data/picks.json')));

  const byClass = (name) => stage.findAll((el) => el.className.split(/\s+/).includes(name))[0];
  const head = byClass('pk-head');
  const title = byClass('pk-title');
  assert.ok(head && title, 'the picks card was built');
  assert.equal(head.textContent, 'What to watch');
  assert.equal(title.textContent, 'Show One (2024)');

  // Each new background photo advances the card, alternating watch and cook.
  const firePhoto = () => (documentListeners['gh-photo'] || []).forEach((fn) => fn());
  firePhoto();
  assert.equal(head.textContent, 'What to make');
  assert.equal(title.textContent, 'Curry One');
  firePhoto();
  assert.equal(head.textContent, 'What to watch');
  assert.equal(title.textContent, 'Movie Two (2023)');
  firePhoto();
  assert.equal(head.textContent, 'What to make');
  assert.equal(title.textContent, 'Stew Two');

  // The single poster <img> is reused and hidden for items without an image.
  const imgs = stage.findAll((el) => el.className.split(/\s+/).includes('pk-img'));
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0].style.display, 'none');
});
