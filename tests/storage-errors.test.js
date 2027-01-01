const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const STORE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const SETTINGS_SRC = fs.readFileSync(path.join(ROOT, 'js', 'settings.js'), 'utf8');

function throwingStorage(errName = 'QuotaExceededError') {
  const err = () => { const e = new Error(errName); e.name = errName; return e; };
  return {
    getItem() { throw err(); },
    setItem() { throw err(); },
    removeItem() { throw err(); },
    get length() { return 0; },
    key() { return null; },
  };
}

function makeStoreWithStorage(localStorage, curated = {}) {
  const files = {
    'data/bookmarks.json': curated.bookmarks || [],
    'data/notes.json': curated.notes || [],
    'data/slides.json': curated.slides || [],
    'data/prompts.json': curated.prompts || [],
  };
  const sandbox = {
    console,
    crypto: { randomUUID: (() => { let n = 0; return () => `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`; })() },
    localStorage,
    Math, Date, JSON, Promise, Array, Object, String, Number, Boolean, Set, RegExp, Error,
    fetch: async (url) => ({ ok: true, json: async () => files[url] || [] }),
  };
  const ctx = vm.createContext(sandbox);
  new vm.Script(STORE_SRC + '\n;globalThis.Store = Store;', { filename: 'store.js' }).runInContext(ctx);
  return ctx.Store;
}

test('BM-006: Store mutations fail honestly and do not throw when localStorage throws', async () => {
  const Store = makeStoreWithStorage(throwingStorage('QuotaExceededError'), {
    bookmarks: [{ id: 'b1', url: 'https://a.dev', title: 'Alpha', tags: [] }],
  });
  await Store.loadAll();

  assert.equal(Store.addUser('bookmarks', { title: 'Unsaved', url: 'https://u.dev' }), null);
  assert.equal(Store.get('bookmarks').length, 1, 'unsaved item must not enter cache');

  assert.equal(Store.updateUser('bookmarks', 'b1', { title: 'Changed' }), null);
  assert.equal(Store.removeUser('bookmarks', 'b1'), false);

  assert.equal(Store.isLiked('bookmarks', 'b1'), false);
  assert.equal(Store.toggleLike('bookmarks', 'b1'), false, 'failed like write reports unliked state');

  assert.doesNotThrow(() => Store.clearUserData('all'));
});

test('BM-006: Store.updateUser and removeUser return failure when writes start throwing', async () => {
  const map = new Map();
  let failWrites = false;
  const ls = {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      if (failWrites) throw new Error('QuotaExceededError');
      map.set(String(k), String(v));
    },
    removeItem(k) { map.delete(k); },
  };
  const Store = makeStoreWithStorage(ls);
  await Store.loadAll();

  const item = Store.addUser('notes', { title: 'Saved', body: 'ok' });
  assert.ok(item);

  failWrites = true;
  assert.equal(Store.updateUser('notes', item.id, { title: 'New' }), null);
  assert.equal(Store.get('notes')[0].title, 'Saved', 'cache retains persisted value on write failure');
  assert.equal(Store.removeUser('notes', item.id), false);
  assert.equal(Store.get('notes').length, 1);
});

test('BM-006: App.getTheme and setTheme handle throwing localStorage without crashing', () => {
  const attrs = new Map();
  const sandbox = {
    localStorage: throwingStorage('SecurityError'),
    document: {
      addEventListener: () => {},
      documentElement: {
        setAttribute: (k, v) => attrs.set(k, v),
        removeAttribute: (k) => attrs.delete(k),
      },
    },
    window: { location: { origin: 'https://example.com' }, addEventListener: () => {} },
    history: { replaceState: () => {} },
    location: { hash: '' },
    URL, Math, Date, JSON, Promise, Array, Object, String, Number, Boolean, Set, RegExp, Error,
    setTimeout, clearTimeout, requestAnimationFrame: () => {},
  };
  const ctx = vm.createContext(sandbox);
  new vm.Script(APP_SRC + '\n;globalThis.App = App;', { filename: 'app.js' }).runInContext(ctx);

  assert.equal(ctx.App.getTheme(), 'default');
  assert.doesNotThrow(() => ctx.App.setTheme('dark-glass'));
  assert.equal(attrs.get('data-theme'), 'dark-glass');
});

test('BM-006: Settings handles malformed JSON and non-array localStorage values when counting keys', () => {
  const map = new Map([
    ['likes_bookmarks', '{not-json'],
    ['likes_notes', '123'],
    ['user_bookmarks', 'null'],
    ['user_custom_cats', '"oops"'],
  ]);
  const ls = new Proxy(
    { getItem: k => (map.has(k) ? map.get(k) : null) },
    {
      ownKeys: () => [...map.keys()],
      getOwnPropertyDescriptor: (_, p) => map.has(p) ? { configurable: true, enumerable: true, value: map.get(p) } : undefined,
    }
  );
  let capturedBody = '';
  const modalOk = { disabled: false, addEventListener: () => {} };
  const handlers = {};
  const clearBtn = {
    dataset: { scope: 'likes', label: 'Liked Items', btn: 'Clear Likes' },
    addEventListener: (ev, fn) => { handlers.clear = fn; },
  };
  const fakeContainer = {
    innerHTML: '',
    querySelector: (sel) => {
      if (sel === '#settings-confirm-body') return { set textContent(v) { capturedBody = v; } };
      if (sel === '#settings-confirm-title') return { textContent: '' };
      if (sel === '#settings-confirm-ok') return modalOk;
      if (sel === '#settings-confirm-backdrop') return { classList: { add: () => {}, remove: () => {} }, addEventListener: () => {} };
      return null;
    },
    querySelectorAll: (sel) => (sel === '.settings-clear-btn' ? [clearBtn] : []),
  };
  const sandbox = {
    localStorage: ls,
    App: { getTheme: () => 'default', setTheme: () => {}, toast: () => {} },
    Icons: { svg: () => '' },
    Dropdown: { enhance: () => {} },
    Store: { clearUserData: () => {} },
    Legal: { open: () => {} },
    document: { addEventListener: () => {}, removeEventListener: () => {}, getElementById: () => fakeContainer },
    JSON, Array, Object, String, Number, Boolean, Error, setTimeout,
  };
  const ctx = vm.createContext(sandbox);
  new vm.Script(SETTINGS_SRC + '\n;globalThis.Settings = Settings;', { filename: 'settings.js' }).runInContext(ctx);

  assert.doesNotThrow(() => ctx.Settings.render(fakeContainer));
  assert.doesNotThrow(() => handlers.clear());
  assert.equal(modalOk.disabled, true);
  assert.match(capturedBody, /no liked items saved/i);
});
