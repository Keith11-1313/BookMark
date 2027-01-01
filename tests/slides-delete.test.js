const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const SLIDES_SRC = fs.readFileSync(path.join(ROOT, 'js', 'slides.js'), 'utf8');

test('BM-012: slides.js refreshes allDecks from Store in refresh() and removes deleted deck immediately', () => {
  const decks = [
    { id: 'u_1', title: 'Temp Deck', category: 'Design', description: '', tags: [], images: ['a.jpg'], _isUser: true, createdAt: '2027-01-01T00:00:00.000Z' },
  ];
  let confirmCb = null;
  let deleteHandler = null;
  const toasts = [];
  const bodyEl = { innerHTML: '', querySelector: () => null };
  const fakeDeleteBtn = { addEventListener: (_, fn) => { deleteHandler = fn; } };
  const fakeCard = {
    dataset: { id: 'u_1' },
    addEventListener: () => {},
    querySelector: (sel) => (sel === '[data-action="delete"]' ? fakeDeleteBtn : null),
  };
  const fakeGrid = { querySelectorAll: () => [fakeCard] };
  bodyEl.querySelector = (sel) => (sel === '.gallery-grid' ? fakeGrid : null);

  const container = {
    innerHTML: '',
    querySelector: (sel) => {
      if (sel === '#gallery-body') return bodyEl;
      if (sel === '#gallery-search') return { value: '', addEventListener: () => {} };
      if (sel === '#gallery-cat-filter') return { value: 'all', addEventListener: () => {} };
      return null;
    },
    querySelectorAll: () => [],
  };

  const sandbox = {
    Store: {
      get: () => decks.slice(),
      isLiked: () => false,
      removeUser: (_, id) => {
        const idx = decks.findIndex(d => d.id === id);
        if (idx < 0) return false;
        decks.splice(idx, 1);
        return true;
      },
    },
    Icons: { svg: () => '' },
    Dropdown: { enhance: () => {} },
    App: {
      escapeHtml: s => String(s ?? ''),
      escapeAttr: s => String(s ?? ''),
      formatDate: () => 'now',
      toast: (msg, type) => toasts.push({ msg, type }),
      confirm: (_, cb) => { confirmCb = cb; },
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    document: {
      getElementById: () => null,
      createElement: () => ({ className: '', innerHTML: '', setAttribute: () => {}, addEventListener: () => {}, remove: () => {} }),
      body: { appendChild: () => {} },
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    setTimeout,
  };

  const ctx = vm.createContext(sandbox);
  new vm.Script(SLIDES_SRC + '\n;globalThis.Slides = Slides;', { filename: 'slides.js' }).runInContext(ctx);
  ctx.Slides.render(container);

  assert.match(bodyEl.innerHTML, /Temp Deck/);
  deleteHandler({ stopPropagation: () => {} });
  confirmCb();

  assert.doesNotMatch(bodyEl.innerHTML, /Temp Deck/, 'deleted deck must disappear immediately without remount');
  assert.match(bodyEl.innerHTML, /No decks found/);
  assert.equal(toasts[toasts.length - 1].msg, 'Deck deleted');
});

test('BM-012: slides.js delete handlers check Store.removeUser return value', () => {
  const matches = SLIDES_SRC.match(/if \(!Store\.removeUser\('slides'/g) || [];
  assert.equal(matches.length, 2, 'both grid and caption delete handlers should guard removeUser()');
});
