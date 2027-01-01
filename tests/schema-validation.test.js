const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const STORE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');

function createLocalStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(k); },
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
  };
}

function makeStore({ fetchImpl, initialStorage = {} }) {
  const ls = createLocalStorage(initialStorage);
  const sandbox = {
    console,
    crypto: { randomUUID: (() => { let n = 0; return () => `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`; })() },
    localStorage: ls,
    Math, Date, JSON, Promise, Array, Object, String, Number, Boolean, Set, RegExp, Error,
    fetch: fetchImpl,
  };
  const ctx = vm.createContext(sandbox);
  new vm.Script(STORE_SRC + '\n;globalThis.Store = Store;', { filename: 'store.js' }).runInContext(ctx);
  return { Store: ctx.Store, localStorage: ls };
}

test('BM-007: non-array JSON payload is rejected without poisoning retry cache', async () => {
  let calls = 0;
  const { Store } = makeStore({
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return { ok: true, json: async () => ({ not: 'an array' }) };
      return { ok: true, json: async () => [{ id: 'b1', url: 'https://a.dev', title: 'Ok', tags: [] }] };
    },
  });

  const first = await Store.load('bookmarks');
  assert.equal(first.length, 0);
  assert.equal(calls, 1);

  const second = await Store.load('bookmarks');
  assert.equal(second.length, 1);
  assert.equal(calls, 2);
});

test('BM-007: malformed items in curated JSON and localStorage are dropped or normalized', async () => {
  const { Store } = makeStore({
    initialStorage: {
      user_bookmarks: JSON.stringify([
        null,
        'str',
        { id: '', url: 'https://bad.dev' },
        { id: 'u_1', url: 'https://good.dev', title: 42, tags: ['ok', 123, null], notes: null },
      ]),
      likes_bookmarks: JSON.stringify({ invalid: true }),
    },
    fetchImpl: async (url) => {
      if (url === 'data/bookmarks.json') {
        return {
          ok: true,
          json: async () => [
            null,
            [],
            { title: 'No ID' },
            { id: 'b1', url: 'https://curated.dev', title: 'Curated', tags: 'not-array', notes: 99 },
          ],
        };
      }
      return { ok: true, json: async () => [] };
    },
  });

  await Store.loadAll();
  const list = Store.get('bookmarks');
  assert.equal(list.length, 2);

  const curated = list.find(b => b.id === 'b1');
  assert.deepEqual(Array.from(curated.tags), []);
  assert.equal(curated.notes, '');

  const user = list.find(b => b.id === 'u_1');
  assert.equal(user.title, '');
  assert.deepEqual(Array.from(user.tags), ['ok']);
  assert.equal(user.notes, '');

  assert.equal(Store.isLiked('bookmarks', 'b1'), false);
  // BM-019: non-array likes_bookmarks must not be overwritten automatically
  assert.equal(Store.toggleLike('bookmarks', 'b1'), false);
  assert.equal(Store.isLiked('bookmarks', 'b1'), false);
});

test('BM-007: Store.addUser and updateUser normalize array fields', async () => {
  const { Store } = makeStore({
    fetchImpl: async () => ({ ok: true, json: async () => [] }),
  });
  await Store.loadAll();

  const slide = Store.addUser('slides', { title: 'Deck', images: ['a.jpg', 42], tags: 'bad' });
  assert.deepEqual(Array.from(slide.images), ['a.jpg']);
  assert.deepEqual(Array.from(slide.tags), []);

  const updated = Store.updateUser('slides', slide.id, { images: null, tags: ['design', {}] });
  assert.deepEqual(Array.from(updated.images), []);
  assert.deepEqual(Array.from(updated.tags), ['design']);
});

test('BM-007: all curated repository data/*.json files pass schema normalization intact', async () => {
  const rawCounts = {};
  const { Store } = makeStore({
    fetchImpl: async (url) => {
      const content = JSON.parse(fs.readFileSync(path.join(ROOT, url), 'utf8'));
      rawCounts[url] = content.length;
      return { ok: true, json: async () => content };
    },
  });

  await Store.loadAll();
  assert.equal(Store.get('bookmarks').length, rawCounts['data/bookmarks.json']);
  assert.equal(Store.get('notes').length, rawCounts['data/notes.json']);
  assert.equal(Store.get('slides').length, rawCounts['data/slides.json']);
  assert.equal(Store.get('prompts').length, rawCounts['data/prompts.json']);
});
