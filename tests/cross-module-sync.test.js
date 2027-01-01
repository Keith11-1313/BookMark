const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const STORE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');
const LINKS_SRC = fs.readFileSync(path.join(ROOT, 'js', 'links.js'), 'utf8');

function createLocalStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(k); },
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
  };
}

function makeStore(curated = {}) {
  const ls = createLocalStorage();
  const files = {
    'data/bookmarks.json': curated.bookmarks || [],
    'data/notes.json': curated.notes || [],
    'data/slides.json': curated.slides || [],
    'data/prompts.json': curated.prompts || [],
  };
  const sandbox = {
    console,
    crypto: { randomUUID: (() => { let n = 0; return () => `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`; })() },
    localStorage: ls,
    Math, Date, JSON, Promise, Array, Object, String, Number, Boolean, Set, RegExp, Error,
    fetch: async (url) => ({ ok: true, json: async () => files[url] || [] }),
  };
  const ctx = vm.createContext(sandbox);
  new vm.Script(STORE_SRC + '\n;globalThis.Store = Store;', { filename: 'store.js' }).runInContext(ctx);
  return { Store: ctx.Store, localStorage: ls };
}

test('BM-011: removeUser cleans up orphaned likes and bm_note_<id> overrides', async () => {
  const { Store, localStorage } = makeStore({
    bookmarks: [{ id: 'https://curated.dev/', url: 'https://curated.dev/', title: 'Curated', tags: [] }],
  });
  await Store.loadAll();

  const b1 = Store.addUser('bookmarks', { title: 'Mine', url: 'https://mine.dev/', notes: 'orig', tags: [] });
  Store.toggleLike('bookmarks', 'https://curated.dev/');
  Store.toggleLike('bookmarks', b1.id);
  localStorage.setItem('bm_note_' + b1.id, 'inline override');

  assert.equal(Store.removeUser('bookmarks', b1.id), true);
  assert.equal(Store.isLiked('bookmarks', b1.id), false);
  assert.equal(Store.isLiked('bookmarks', 'https://curated.dev/'), true, 'other likes must remain');
  assert.equal(localStorage.getItem('bm_note_' + b1.id), null, 'inline note override must be removed');
});

test('BM-011: Store.searchAll uses effective bm_note_<id> override when present', async () => {
  const { Store, localStorage } = makeStore({
    bookmarks: [{ id: 'b1', url: 'https://a.dev/', title: 'Alpha', notes: 'original zebra', tags: [] }],
  });
  await Store.loadAll();

  assert.equal(Store.searchAll('zebra').length, 1);

  localStorage.setItem('bm_note_b1', 'override giraffe');
  assert.equal(Store.searchAll('zebra').length, 0, 'shadowed note should not match');
  assert.equal(Store.searchAll('giraffe').length, 1, 'inline override should match');

  localStorage.removeItem('bm_note_b1');
  assert.equal(Store.searchAll('zebra').length, 1);
  assert.equal(Store.searchAll('giraffe').length, 0);
});

test('BM-011: links.js loads effective note in edit modal and clears override on save', () => {
  assert.match(LINKS_SRC, /bookmark\?\.id \? getNote\(bookmark\) : \(bookmark\?\.notes \|\| ''\)/);
  assert.match(LINKS_SRC, /localStorage\.removeItem\('bm_note_' \+ editId\)/);
});
