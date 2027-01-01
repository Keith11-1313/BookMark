const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const STORE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');

function createTrackedStorage(initial = {}, { throwOnGet = false } = {}) {
  const map = new Map(Object.entries(initial));
  const writes = [];
  const ls = {
    getItem(k) {
      if (throwOnGet) throw new Error('SecurityError');
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      writes.push({ key: String(k), value: String(v) });
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
  };
  return { ls, map, writes };
}

function makeStore(ls, curated = {}) {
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
  return ctx.Store;
}

test('BM-018: missing key allows normal item creation', async () => {
  const { ls, writes } = createTrackedStorage();
  const Store = makeStore(ls);
  await Store.loadAll();

  const item = Store.addUser('bookmarks', { title: 'First', url: 'https://first.example/', tags: ['a'] });
  assert.ok(item);
  assert.equal(writes.length, 1);
  assert.equal(Store.getUserItems('bookmarks').length, 1);
  assert.equal(Store.get('bookmarks').length, 1);
});

test('BM-018: valid empty array allows normal item creation', async () => {
  const { ls, writes } = createTrackedStorage({ user_bookmarks: '[]' });
  const Store = makeStore(ls);
  await Store.loadAll();

  const item = Store.addUser('bookmarks', { title: 'New', url: 'https://new.example/', tags: [] });
  assert.ok(item);
  assert.equal(writes.length, 1);
  assert.equal(Store.getUserItems('bookmarks').length, 1);
  assert.equal(Store.getUserItems('bookmarks')[0].id, item.id);
});

test('BM-018: valid existing collection remains intact after adding an item', async () => {
  const existing = [
    { id: 'u_existing', url: 'https://existing.example/', title: 'Existing', tags: ['keep'], notes: '', _isUser: true },
  ];
  const { ls, writes } = createTrackedStorage({ user_bookmarks: JSON.stringify(existing) });
  const Store = makeStore(ls);
  await Store.loadAll();

  const added = Store.addUser('bookmarks', { title: 'Second', url: 'https://second.example/', tags: [] });
  assert.ok(added);
  assert.equal(writes.length, 1);

  const stored = Store.getUserItems('bookmarks');
  assert.equal(stored.length, 2);
  assert.equal(stored[0].id, added.id);
  assert.equal(stored[1].id, 'u_existing');
  assert.equal(stored[1].title, 'Existing');
});

test('BM-018: malformed JSON is never overwritten by addUser, updateUser, or removeUser', async () => {
  const corrupted = '{"id":"u_1", broken json';
  const { ls, map, writes } = createTrackedStorage({ user_bookmarks: corrupted });
  const Store = makeStore(ls, {
    bookmarks: [{ id: 'https://curated.example/', url: 'https://curated.example/', title: 'Curated', tags: [] }],
  });
  await Store.loadAll();

  assert.equal(Store.addUser('bookmarks', { title: 'Should Fail', url: 'https://fail.example/' }), null);
  assert.equal(Store.updateUser('bookmarks', 'u_1', { title: 'Nope' }), null);
  assert.equal(Store.removeUser('bookmarks', 'u_1'), false);

  assert.equal(writes.length, 0, 'no write may occur when stored JSON is malformed');
  assert.equal(map.get('user_bookmarks'), corrupted, 'original malformed value must stay untouched');
  assert.equal(Store.get('bookmarks').length, 1, 'curated items remain readable');
});

test('BM-018: non-array JSON is never overwritten by addUser, updateUser, or removeUser', async () => {
  const payloads = ['{"a":1}', '42', '"hello"', 'null', 'true'];
  for (const raw of payloads) {
    const { ls, map, writes } = createTrackedStorage({ user_notes: raw });
    const Store = makeStore(ls);
    await Store.loadAll();

    assert.equal(Store.addUser('notes', { title: 'Nope', body: 'x' }), null, `addUser should fail for ${raw}`);
    assert.equal(Store.updateUser('notes', 'u_1', { title: 'Nope' }), null, `updateUser should fail for ${raw}`);
    assert.equal(Store.removeUser('notes', 'u_1'), false, `removeUser should fail for ${raw}`);
    assert.equal(writes.length, 0, `no write should occur for ${raw}`);
    assert.equal(map.get('user_notes'), raw, `original value ${raw} must remain intact`);
  }
});

test('BM-018: throwing getItem does not cause an empty collection to be written', async () => {
  const { ls, writes } = createTrackedStorage({}, { throwOnGet: true });
  const Store = makeStore(ls);
  await Store.loadAll();

  assert.equal(Store.addUser('prompts', { title: 'Nope', body: 'x' }), null);
  assert.equal(Store.updateUser('prompts', 'u_1', { title: 'Nope' }), null);
  assert.equal(Store.removeUser('prompts', 'u_1'), false);
  assert.equal(writes.length, 0, 'setItem must not be called when getItem throws');
});

test('BM-018: existing valid update and delete behavior remains unchanged', async () => {
  const { ls } = createTrackedStorage({ user_notes: '[]' });
  const Store = makeStore(ls);
  await Store.loadAll();

  const note = Store.addUser('notes', { title: 'Initial', body: '<p>v1</p>' });
  assert.ok(note);

  const updated = Store.updateUser('notes', note.id, { title: 'Updated', body: '<p>v2</p>' });
  assert.ok(updated);
  assert.equal(updated.title, 'Updated');
  assert.equal(updated.body, '<p>v2</p>');
  assert.equal(Store.getUserItems('notes').length, 1);

  assert.equal(Store.removeUser('notes', note.id), true);
  assert.equal(Store.getUserItems('notes').length, 0);
  assert.equal(Store.get('notes').length, 0);
});
