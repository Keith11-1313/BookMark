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
  const target = {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(k); },
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    _dump() { return Object.fromEntries(map); },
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

function makeHarness({ precomputed = null, curated = {} } = {}) {
  const ls = createLocalStorage();
  const embedCalls = [];

  // Deterministic 2D unit vectors based on keywords so semantic similarity reflects text changes
  function fakeEmbed(text) {
    embedCalls.push(text);
    const t = String(text).toLowerCase();
    if (t.includes('python') || t.includes('ml')) return [1, 0];
    if (t.includes('rust') || t.includes('systems')) return [0, 1];
    return [0.7071, 0.7071];
  }

  const fakePipeline = async () => async (text) => ({
    data: Float32Array.from(fakeEmbed(text)),
  });

  const dataFiles = {
    'data/bookmarks.json': curated.bookmarks || [],
    'data/notes.json': curated.notes || [],
    'data/slides.json': curated.slides || [],
    'data/prompts.json': curated.prompts || [],
  };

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
        if (!precomputed) return { ok: false, status: 404 };
        return { ok: true, json: async () => precomputed };
      }
      if (url in dataFiles) {
        return { ok: true, json: async () => dataFiles[url] };
      }
      return { ok: false, status: 404 };
    },
  };

  const ctx = vm.createContext(sandbox);
  sandbox.__mockImport = async () => ({ pipeline: fakePipeline, env: { allowLocalModels: true } });

  new vm.Script(STORE_SRC + '\n;globalThis.Store = Store;', { filename: 'store.js' })
    .runInContext(ctx);
  const patchedSemanticSrc = SEMANTIC_SRC.replace('await import(TRANSFORMERS_CDN)', 'await __mockImport(TRANSFORMERS_CDN)');
  new vm.Script(patchedSemanticSrc + '\n;globalThis.SemanticSearch = SemanticSearch;', { filename: 'semantic-search.js' })
    .runInContext(ctx);

  return {
    Store: ctx.Store,
    SemanticSearch: ctx.SemanticSearch,
    localStorage: ls,
    embedCalls,
  };
}

test('BM-002: editing a user item invalidates its vector and updates semantic search results', async () => {
  const { Store, SemanticSearch, embedCalls } = makeHarness();
  await Store.loadAll();

  const item = Store.addUser('bookmarks', {
    title: 'Python Guide',
    url: 'https://example.com/guide',
    category: 'Learning',
    tags: ['python'],
    notes: 'Learn python basics',
  });

  const before = await SemanticSearch.search('python');
  assert.equal(before.length, 1);
  assert.equal(before[0].item.id, item.id);
  assert.equal(SemanticSearch.getState().count, 1);

  const embedsBeforeEdit = embedCalls.length;

  // Edit user bookmark from Python -> Rust
  Store.updateUser('bookmarks', item.id, {
    title: 'Rust Book',
    tags: ['rust'],
    notes: 'Learn systems programming',
  });

  const afterPython = await SemanticSearch.search('python');
  assert.equal(afterPython.length, 0, 'stale Python vector should no longer match');

  const afterRust = await SemanticSearch.search('rust');
  assert.equal(afterRust.length, 1);
  assert.equal(afterRust[0].item.id, item.id);
  assert.ok(embedCalls.length > embedsBeforeEdit, 'edited item should be re-embedded');
  assert.equal(SemanticSearch.getState().count, 1);

  // Keyword search stays consistent
  assert.equal(Store.searchAll('Rust Book').length, 1);
  assert.equal(Store.searchAll('Python Guide').length, 0);
});

test('BM-002: deleting a user item removes its vector and updates indexed count', async () => {
  const { Store, SemanticSearch } = makeHarness();
  await Store.loadAll();

  const n1 = Store.addUser('notes', { title: 'Python Note', body: '<p>python tips</p>' });
  const n2 = Store.addUser('notes', { title: 'Rust Note', body: '<p>rust systems</p>' });

  await SemanticSearch.warmup();
  assert.equal(SemanticSearch.getState().count, 2);

  Store.removeUser('notes', n1.id);
  assert.equal(SemanticSearch.getState().count, 1);

  const results = await SemanticSearch.search('python');
  assert.equal(results.length, 0);

  const rustResults = await SemanticSearch.search('rust');
  assert.equal(rustResults.length, 1);
  assert.equal(rustResults[0].item.id, n2.id);
});

test('BM-002: clearUserData("user") prunes user vectors while preserving curated precomputed vectors', async () => {
  const curatedBookmarks = [
    { id: 'https://curated.dev/', url: 'https://curated.dev/', title: 'Curated Python', category: 'AI', tags: ['python'], notes: '' },
  ];
  const precomputed = {
    model: 'Xenova/all-MiniLM-L6-v2',
    dim: 2,
    generatedAt: '2027-01-01T00:00:00.000Z',
    items: [{ type: 'link', id: 'https://curated.dev/', v: [1, 0] }],
  };

  const { Store, SemanticSearch, embedCalls } = makeHarness({
    curated: { bookmarks: curatedBookmarks },
    precomputed,
  });
  await Store.loadAll();

  Store.addUser('prompts', { title: 'Rust Reviewer', category: 'Coding', body: 'Review rust systems code', tags: ['rust'] });

  await SemanticSearch.warmup();
  assert.equal(SemanticSearch.getState().count, 2);
  // Only the user item should have been embedded locally; curated item used precomputed vector
  assert.equal(embedCalls.length, 1);
  assert.match(embedCalls[0], /Rust Reviewer/);

  Store.clearUserData('user');
  assert.equal(SemanticSearch.getState().count, 1);

  const afterClear = await SemanticSearch.search('python');
  assert.equal(afterClear.length, 1);
  assert.equal(afterClear[0].item.id, 'https://curated.dev/');
  // Curated item was still never re-embedded (only the query "python" was embedded)
  assert.equal(embedCalls.length, 2);
  assert.equal(embedCalls[1], 'python');
});

test('BM-002: itemToText reflects bm_note_<id> inline override and clears cleanly', async () => {
  const { Store, SemanticSearch, localStorage } = makeHarness({
    curated: {
      bookmarks: [{ id: 'https://example.com/', url: 'https://example.com/', title: 'Example', notes: 'original python note', tags: [] }],
    },
  });
  await Store.loadAll();

  const bm = Store.get('bookmarks')[0];
  assert.match(SemanticSearch.itemToText('link', bm), /original python note/);

  localStorage.setItem('bm_note_' + bm.id, 'override rust systems note');
  SemanticSearch.invalidateItem('bookmarks', bm.id);
  assert.match(SemanticSearch.itemToText('link', bm), /override rust systems note/);
  assert.doesNotMatch(SemanticSearch.itemToText('link', bm), /original python note/);

  Store.clearUserData('bm_notes');
  assert.match(SemanticSearch.itemToText('link', bm), /original python note/);
});
