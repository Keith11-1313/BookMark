const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const SMART_ADD_SRC = fs.readFileSync(path.join(ROOT, 'js', 'smart-add.js'), 'utf8');

function makeSmartAdd() {
  const sandbox = {
    App: {
      escapeHtml: s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
      navigate: () => {},
    },
    Icons: { svg: () => '' },
    setTimeout,
  };
  const ctx = vm.createContext(sandbox);
  new vm.Script(SMART_ADD_SRC + '\n;globalThis.SmartAdd = SmartAdd;', { filename: 'smart-add.js' }).runInContext(ctx);
  return ctx.SmartAdd;
}

test('BM-005: SmartAdd.isUrl and normalizeUrl handle full and bare domains', () => {
  const SmartAdd = makeSmartAdd();
  assert.equal(SmartAdd.isUrl('https://example.com/path'), true);
  assert.equal(SmartAdd.isUrl('example.com'), true);
  assert.equal(SmartAdd.isUrl('not a url'), false);

  assert.equal(SmartAdd.normalizeUrl('example.com/docs'), 'https://example.com/docs');
  assert.equal(SmartAdd.normalizeUrl('http://example.com'), 'http://example.com');
});

test('BM-005: SmartAdd.classify distinguishes bookmarks, prompts, notes, and short queries', () => {
  const SmartAdd = makeSmartAdd();
  assert.equal(SmartAdd.classify(''), null);
  assert.equal(SmartAdd.classify('react'), null);
  assert.equal(SmartAdd.classify('https://github.com/Keith11-1313/BookMark'), 'bookmark');
  assert.equal(SmartAdd.classify('You are a senior JavaScript reviewer.'), 'prompt');
  assert.equal(SmartAdd.classify('Act as a concise copy editor'), 'prompt');
  assert.equal(
    SmartAdd.classify('This is a longer note paragraph with enough words to clearly be treated as a saved note rather than a search keyword.'),
    'note'
  );
  assert.equal(SmartAdd.classify('a'.repeat(501)), 'note');
});

test('BM-005: SmartAdd.firstLine and label format cleanly', () => {
  const SmartAdd = makeSmartAdd();
  assert.equal(SmartAdd.firstLine('## Heading title\nsecond line'), 'Heading title');
  assert.equal(SmartAdd.firstLine(''), 'Untitled');
  assert.equal(SmartAdd.firstLine('x'.repeat(80)).length, 60);

  assert.equal(SmartAdd.label('bookmark'), 'Add as site');
  assert.equal(SmartAdd.label('prompt'), 'Add to Prompts');
  assert.equal(SmartAdd.label('note'), 'Add to Notes');
});
