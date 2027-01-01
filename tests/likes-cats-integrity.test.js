const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const STORE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');
const LINKS_SRC = fs.readFileSync(path.join(ROOT, 'js', 'links.js'), 'utf8');
const PROMPTS_SRC = fs.readFileSync(path.join(ROOT, 'js', 'prompts.js'), 'utf8');
const SLIDES_SRC = fs.readFileSync(path.join(ROOT, 'js', 'slides.js'), 'utf8');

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
    removeItem(k) { map.delete(k); },
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
  };
  return { ls, map, writes };
}

function makeStore(ls) {
  const sandbox = {
    console,
    crypto: { randomUUID: () => '00000000-0000-0000-0000-000000000001' },
    localStorage: ls,
    Math, Date, JSON, Promise, Array, Object, String, Number, Boolean, Set, RegExp, Error,
    fetch: async () => ({ ok: true, json: async () => [] }),
  };
  const ctx = vm.createContext(sandbox);
  new vm.Script(STORE_SRC + '\n;globalThis.Store = Store;', { filename: 'store.js' }).runInContext(ctx);
  return ctx.Store;
}

function extractSaveCustomCat(src, ls) {
  const start = src.indexOf('function saveCustomCat(name)');
  assert.ok(start >= 0, 'saveCustomCat not found');
  const braceStart = src.indexOf('{', start);
  let depth = 0, end = -1;
  for (let i = braceStart; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  const ctx = vm.createContext({ localStorage: ls, JSON, Array });
  new vm.Script(`${src.slice(start, end)}\n;globalThis.saveCustomCat = saveCustomCat;`).runInContext(ctx);
  return ctx.saveCustomCat;
}

test('BM-019: toggleLike refuses to overwrite malformed, non-array, or unreadable likes_<type>', async () => {
  for (const bad of ['{broken', '{"a":1}', '42', 'null']) {
    const { ls, map, writes } = createTrackedStorage({ likes_bookmarks: bad });
    const Store = makeStore(ls);
    await Store.loadAll();

    assert.equal(Store.toggleLike('bookmarks', 'b1'), false);
    assert.equal(writes.length, 0, `toggleLike must not overwrite ${bad}`);
    assert.equal(map.get('likes_bookmarks'), bad);
  }

  const throwing = createTrackedStorage({}, { throwOnGet: true });
  const StoreThrow = makeStore(throwing.ls);
  assert.equal(StoreThrow.toggleLike('bookmarks', 'b1'), false);
  assert.equal(throwing.writes.length, 0);
});

test('BM-019: toggleLike still works for missing key and valid arrays', async () => {
  const { ls, writes } = createTrackedStorage();
  const Store = makeStore(ls);
  await Store.loadAll();

  assert.equal(Store.toggleLike('bookmarks', 'b1'), true);
  assert.equal(Store.isLiked('bookmarks', 'b1'), true);
  assert.equal(Store.toggleLike('bookmarks', 'b1'), false);
  assert.equal(Store.isLiked('bookmarks', 'b1'), false);
  assert.equal(writes.length, 2);
});

test('BM-019: saveCustomCat in links/prompts/slides refuses to overwrite malformed, non-array, or unreadable data', () => {
  const sources = [
    ['links.js', LINKS_SRC],
    ['prompts.js', PROMPTS_SRC],
    ['slides.js', SLIDES_SRC],
  ];

  for (const [name, src] of sources) {
    for (const bad of ['{broken', '{"a":1}', 'null', '123']) {
      const { ls, map, writes } = createTrackedStorage({ user_custom_cats: bad });
      const saveCustomCat = extractSaveCustomCat(src, ls);
      assert.equal(saveCustomCat('NewCat'), false, `${name} should abort for ${bad}`);
      assert.equal(writes.length, 0, `${name} must not overwrite ${bad}`);
      assert.equal(map.get('user_custom_cats'), bad);
    }

    const throwing = createTrackedStorage({}, { throwOnGet: true });
    assert.equal(extractSaveCustomCat(src, throwing.ls)('NewCat'), false);
    assert.equal(throwing.writes.length, 0);

    const ok = createTrackedStorage({ user_custom_cats: '["Existing"]' });
    assert.equal(extractSaveCustomCat(src, ok.ls)('Added'), true);
    assert.deepEqual(JSON.parse(ok.map.get('user_custom_cats')), ['Existing', 'Added']);
  }
});
