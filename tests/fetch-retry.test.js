const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const STORE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');
const SEMANTIC_SRC = fs.readFileSync(path.join(ROOT, 'js', 'semantic-search.js'), 'utf8');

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

function makeHarness({ fetchImpl, importImpl }) {
  const ls = createLocalStorage();
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    crypto: { randomUUID: (() => { let n = 0; return () => `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`; })() },
    localStorage: ls,
    Float32Array,
    Map,
    Set,
    Math,
    Date,
    JSON,
    Promise,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    fetch: fetchImpl,
    __mockImport: importImpl || (async () => { throw new Error('offline'); }),
  };

  const ctx = vm.createContext(sandbox);
  new vm.Script(STORE_SRC + '\n;globalThis.Store = Store;', { filename: 'store.js' }).runInContext(ctx);
  const patchedSemanticSrc = SEMANTIC_SRC.replace('await import(TRANSFORMERS_CDN)', 'await __mockImport(TRANSFORMERS_CDN)');
  new vm.Script(patchedSemanticSrc + '\n;globalThis.SemanticSearch = SemanticSearch;', { filename: 'semantic-search.js' }).runInContext(ctx);

  return { Store: ctx.Store, SemanticSearch: ctx.SemanticSearch, localStorage: ls };
}

test('BM-003: Store.load retries after network failure and preserves user items', async () => {
  let calls = 0;
  const { Store } = makeHarness({
    fetchImpl: async (url) => {
      assert.equal(url, 'data/bookmarks.json');
      calls += 1;
      if (calls === 1) throw new Error('network down');
      return {
        ok: true,
        json: async () => [{ id: 'https://curated.example/', url: 'https://curated.example/', title: 'Curated', tags: [] }],
      };
    },
  });

  const userItem = Store.addUser('bookmarks', { title: 'User Saved', url: 'https://user.example/', tags: [] });

  const first = await Store.load('bookmarks');
  assert.equal(calls, 1);
  assert.equal(first.length, 1);
  assert.equal(first[0].id, userItem.id);

  // Retry succeeds and merges curated + user items
  const second = await Store.load('bookmarks');
  assert.equal(calls, 2);
  assert.equal(second.length, 2);
  assert.ok(second.some(b => b.id === 'https://curated.example/'));
  assert.ok(second.some(b => b.id === userItem.id));

  // Subsequent load uses cache without re-fetching
  const third = await Store.load('bookmarks');
  assert.equal(calls, 2);
  assert.equal(third.length, 2);
});

test('BM-003: Store.load retries after HTTP error status', async () => {
  let calls = 0;
  const { Store } = makeHarness({
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return { ok: false, status: 503 };
      return {
        ok: true,
        json: async () => [{ id: '1', title: 'Recovered Note', body: '<p>ok</p>' }],
      };
    },
  });

  const first = await Store.load('notes');
  assert.equal(first.length, 0);
  assert.equal(calls, 1);

  const second = await Store.load('notes');
  assert.equal(second.length, 1);
  assert.equal(second[0].title, 'Recovered Note');
  assert.equal(calls, 2);
});

test('BM-003: Store.load retries after malformed JSON response', async () => {
  let calls = 0;
  const { Store } = makeHarness({
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) {
        return {
          ok: true,
          json: async () => { throw new SyntaxError('Unexpected token'); },
        };
      }
      return {
        ok: true,
        json: async () => [{ id: '1', title: 'Recovered Prompt', body: 'hi', tags: [] }],
      };
    },
  });

  const first = await Store.load('prompts');
  assert.equal(first.length, 0);
  assert.equal(calls, 1);

  const second = await Store.load('prompts');
  assert.equal(second.length, 1);
  assert.equal(calls, 2);
});

test('BM-003: SemanticSearch retries precomputed embeddings fetch after transient failure', async () => {
  let embCalls = 0;
  let modelOnline = false;
  let embedCalls = 0;

  const { Store, SemanticSearch } = makeHarness({
    fetchImpl: async (url) => {
      if (url === 'data/embeddings.json') {
        embCalls += 1;
        if (embCalls === 1) throw new Error('transient network error');
        return {
          ok: true,
          json: async () => ({
            model: 'Xenova/all-MiniLM-L6-v2',
            dim: 2,
            items: [{ type: 'link', id: 'https://curated.example/', v: [1, 0] }],
          }),
        };
      }
      if (url === 'data/bookmarks.json') {
        return {
          ok: true,
          json: async () => [{ id: 'https://curated.example/', url: 'https://curated.example/', title: 'Curated', tags: [] }],
        };
      }
      return { ok: true, json: async () => [] };
    },
    importImpl: async () => {
      if (!modelOnline) throw new Error('model offline');
      return {
        pipeline: async () => async () => {
          embedCalls += 1;
          return { data: Float32Array.from([1, 0]) };
        },
        env: { allowLocalModels: true },
      };
    },
  });

  await Store.loadAll();

  const ok1 = await SemanticSearch.warmup();
  assert.equal(ok1, false);
  assert.equal(embCalls, 1);
  assert.equal(SemanticSearch.getState().count, 0);

  // Network recovers
  modelOnline = true;
  const ok2 = await SemanticSearch.warmup();
  assert.equal(ok2, true);
  assert.equal(embCalls, 2);
  assert.equal(SemanticSearch.getState().count, 1);
  assert.equal(embedCalls, 0, 'curated item should use recovered precomputed embedding');
});
