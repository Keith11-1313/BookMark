const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const STORE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');

function createLocalStorage() {
  const map = new Map();
  const target = {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(k); },
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
  };
  return new Proxy(target, {
    ownKeys() { return [...map.keys()]; },
    getOwnPropertyDescriptor(_, prop) {
      if (map.has(prop)) {
        return { configurable: true, enumerable: true, value: map.get(prop), writable: true };
      }
      return undefined;
    },
  });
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

test('BM-005: Store addUser, updateUser, removeUser lifecycle preserves ID and _isUser', async () => {
  const { Store } = makeStore({
    bookmarks: [{ id: 'https://curated.dev/', url: 'https://curated.dev/', title: 'Curated', tags: ['dev'] }],
  });
  await Store.loadAll();

  const added = Store.addUser('bookmarks', { title: 'My Link', url: 'https://mine.dev/', tags: ['local'] });
  assert.ok(added.id.startsWith('u_'));
  assert.equal(added._isUser, true);
  assert.equal(Store.get('bookmarks').length, 2);
  assert.equal(Store.getUserItems('bookmarks').length, 1);

  const updated = Store.updateUser('bookmarks', added.id, { id: 'hijack', _isUser: false, title: 'Updated Link' });
  assert.equal(updated.id, added.id);
  assert.equal(updated._isUser, true);
  assert.equal(updated.title, 'Updated Link');

  assert.equal(Store.updateUser('bookmarks', 'missing', { title: 'X' }), null);
  assert.equal(Store.removeUser('bookmarks', 'missing'), false);
  assert.equal(Store.removeUser('bookmarks', added.id), true);
  assert.equal(Store.get('bookmarks').length, 1);
  assert.equal(Store.getUserItems('bookmarks').length, 0);
});

test('BM-005: Store.searchAll searches across bookmarks, notes, slides, and prompts', async () => {
  const { Store } = makeStore({
    bookmarks: [{ id: 'b1', url: 'https://a.dev', title: 'Alpha Tool', notes: 'widget helper', tags: ['cli'] }],
    notes: [{ id: 'n1', title: 'Widget Note', body: '<p>details</p>' }],
    slides: [{ id: 's1', title: 'Deck One', description: 'widget slides', category: 'Design', tags: [] }],
    prompts: [{ id: 'p1', title: 'Prompt One', body: 'build a widget', category: 'Coding', tags: [] }],
  });
  await Store.loadAll();

  const hits = Store.searchAll('widget');
  assert.equal(hits.length, 4);
  assert.deepEqual(Array.from(hits.map(h => h.type)).sort(), ['link', 'note', 'prompt', 'slides']);
});

test('BM-005: Store likes and clearUserData scopes work independently', async () => {
  const { Store, localStorage } = makeStore({
    bookmarks: [{ id: 'b1', url: 'https://a.dev', title: 'Alpha', tags: [] }],
  });
  await Store.loadAll();

  Store.addUser('bookmarks', { title: 'Local', url: 'https://b.dev', tags: [] });
  localStorage.setItem('bm_note_b1', 'custom note');
  localStorage.setItem('user_custom_cats', JSON.stringify(['MyCat']));

  assert.equal(Store.isLiked('bookmarks', 'b1'), false);
  assert.equal(Store.toggleLike('bookmarks', 'b1'), true);
  assert.equal(Store.isLiked('bookmarks', 'b1'), true);
  assert.equal(Store.getLiked('bookmarks').length, 1);

  Store.clearUserData('likes');
  assert.equal(Store.isLiked('bookmarks', 'b1'), false);
  assert.equal(Store.getUserItems('bookmarks').length, 1);
  assert.equal(localStorage.getItem('bm_note_b1'), 'custom note');

  Store.clearUserData('bm_notes');
  assert.equal(localStorage.getItem('bm_note_b1'), null);

  Store.clearUserData('cats');
  assert.equal(localStorage.getItem('user_custom_cats'), null);

  Store.clearUserData('user');
  assert.equal(Store.getUserItems('bookmarks').length, 0);
  assert.equal(Store.get('bookmarks').length, 1, 'curated bookmark remains after clearing user data');
});

test('BM-005: Store.suggestSpelling and suggestRelated return relevant matches', async () => {
  const { Store } = makeStore({
    bookmarks: [
      { id: 'b1', url: 'https://a.dev', title: 'JavaScript', category: 'Coding', tags: ['frontend'] },
      { id: 'b2', url: 'https://b.dev', title: 'React Guide', category: 'Coding', tags: ['ui'] },
    ],
  });
  await Store.loadAll();

  const spelling = Store.suggestSpelling('javascrpt', { scope: ['bookmarks'] });
  assert.ok(spelling.includes('javascript'));

  const related = Store.suggestRelated('react hooks', { scope: ['bookmarks'] });
  assert.ok(related.includes('React Guide'));
});
