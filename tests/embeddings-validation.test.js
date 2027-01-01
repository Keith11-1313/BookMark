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

function makeHarness({ precomputed, curatedBookmarks = [], queryVec = [1, 0] }) {
  const embedCalls = [];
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
    fetch: async (url) => {
      if (url === 'data/embeddings.json') {
        return { ok: true, json: async () => precomputed };
      }
      if (url === 'data/bookmarks.json') {
        return { ok: true, json: async () => curatedBookmarks };
      }
      return { ok: true, json: async () => [] };
    },
    __mockImport: async () => ({
      pipeline: async () => async (text) => {
        embedCalls.push(text);
        return { data: Float32Array.from(queryVec) };
      },
      env: { allowLocalModels: true },
    }),
  };

  const ctx = vm.createContext(sandbox);
  new vm.Script(STORE_SRC + '\n;globalThis.Store = Store;', { filename: 'store.js' }).runInContext(ctx);
  const patchedSemanticSrc = SEMANTIC_SRC.replace('await import(TRANSFORMERS_CDN)', 'await __mockImport(TRANSFORMERS_CDN)');
  new vm.Script(patchedSemanticSrc + '\n;globalThis.SemanticSearch = SemanticSearch;', { filename: 'semantic-search.js' }).runInContext(ctx);

  return { Store: ctx.Store, SemanticSearch: ctx.SemanticSearch, embedCalls };
}

test('BM-004: rejects wrong model payload', async () => {
  const { Store, SemanticSearch } = makeHarness({
    precomputed: {
      model: 'other/model',
      dim: 2,
      items: [{ type: 'link', id: 'https://a.example/', v: [1, 0] }],
    },
  });
  await Store.loadAll();
  await SemanticSearch.warmup();
  assert.equal(SemanticSearch.getState().count, 0);
});

test('BM-004: rejects invalid top-level dim values', async () => {
  for (const badDim of [undefined, null, 0, -2, 2.5, '2']) {
    const { Store, SemanticSearch } = makeHarness({
      precomputed: {
        model: 'Xenova/all-MiniLM-L6-v2',
        dim: badDim,
        items: [{ type: 'link', id: 'https://a.example/', v: [1, 0] }],
      },
    });
    await Store.loadAll();
    await SemanticSearch.warmup();
    assert.equal(SemanticSearch.getState().count, 0, `expected dim=${String(badDim)} to be rejected`);
  }
});

test('BM-004: rejects malformed entries without poisoning valid precomputed vectors', async () => {
  const { Store, SemanticSearch, embedCalls } = makeHarness({
    curatedBookmarks: [
      { id: 'https://valid.example/', url: 'https://valid.example/', title: 'Valid', tags: [] },
    ],
    precomputed: {
      model: 'Xenova/all-MiniLM-L6-v2',
      dim: 2,
      items: [
        null,
        { type: 'link', id: 'https://valid.example/', v: [1, 0] },
        { type: 'link', id: 'https://trunc.example/', v: [1] },
        { type: 'link', id: 'https://long.example/', v: [1, 0, 0] },
        { type: 'link', id: 'https://nan.example/', v: [NaN, 0] },
        { type: 'link', id: 'https://inf.example/', v: [Infinity, 0] },
        { type: 'link', id: 'https://str.example/', v: ['1', 0] },
        { type: 'invalid', id: 'https://badtype.example/', v: [1, 0] },
        { type: 'link', id: '', v: [1, 0] },
        { type: 'link', id: 123, v: [1, 0] },
      ],
    },
  });
  await Store.loadAll();
  await SemanticSearch.warmup();

  assert.equal(SemanticSearch.getState().count, 1);
  assert.equal(embedCalls.length, 0, 'valid curated item should not be re-embedded');

  const res = await SemanticSearch.search('test');
  assert.equal(res.length, 1);
  assert.equal(res[0].item.id, 'https://valid.example/');
});

test('BM-004: dotProduct guards against mismatched vector dimensions', async () => {
  const { Store, SemanticSearch } = makeHarness({
    curatedBookmarks: [
      { id: 'https://valid.example/', url: 'https://valid.example/', title: 'Valid', tags: [] },
    ],
    precomputed: {
      model: 'Xenova/all-MiniLM-L6-v2',
      dim: 2,
      items: [{ type: 'link', id: 'https://valid.example/', v: [1, 0] }],
    },
    queryVec: [1, 0, 0], // mismatched 3d query vs 2d precomputed vector
  });
  await Store.loadAll();
  const res = await SemanticSearch.search('test');
  assert.equal(res.length, 0, 'mismatched dimensions should score 0 instead of truncating');
});
