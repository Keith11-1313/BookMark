const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const PALETTE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'command-palette.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const LINKS_SRC = fs.readFileSync(path.join(ROOT, 'js', 'links.js'), 'utf8');
const NOTES_SRC = fs.readFileSync(path.join(ROOT, 'js', 'notes.js'), 'utf8');
const PROMPTS_SRC = fs.readFileSync(path.join(ROOT, 'js', 'prompts.js'), 'utf8');
const SLIDES_SRC = fs.readFileSync(path.join(ROOT, 'js', 'slides.js'), 'utf8');

test('BM-008: App.init keyboard shortcuts ignore contenteditable elements', async () => {
  const listeners = new Map();
  const rendered = [];
  const activeEl = { tagName: 'DIV', isContentEditable: true };
  const mainEl = { innerHTML: '', scrollTop: 0 };

  const sandbox = {
    localStorage: { getItem: () => null, setItem: () => {} },
    document: {
      activeElement: activeEl,
      documentElement: { setAttribute: () => {}, removeAttribute: () => {} },
      getElementById: (id) => (id === 'app' ? { style: {} } : mainEl),
      addEventListener: (type, fn) => listeners.set(type, fn),
      removeEventListener: (type) => listeners.delete(type),
    },
    window: { location: { origin: 'https://example.com' }, addEventListener: () => {} },
    history: { replaceState: () => {} },
    location: { hash: '#notes' },
    Store: { loadAll: async () => {} },
    Sidebar: { init: () => {}, setActive: () => {} },
    CommandPalette: { init: () => {}, isOpen: () => false, open: () => {}, close: () => {} },
    Dashboard: { render: () => rendered.push('dashboard'), unmount: () => {} },
    Links: { render: () => rendered.push('links'), unmount: () => {} },
    Notes: { render: () => rendered.push('notes'), unmount: () => {} },
    Slides: { render: () => rendered.push('slides'), unmount: () => {} },
    Prompts: { render: () => rendered.push('prompts'), unmount: () => {} },
    Settings: { render: () => rendered.push('settings'), unmount: () => {} },
    URL, Math, Date, JSON, Promise, Array, Object, String, Number, Boolean, Set, RegExp, Error,
    setTimeout, clearTimeout, requestAnimationFrame: (cb) => cb(),
  };

  const ctx = vm.createContext(sandbox);
  new vm.Script(APP_SRC + '\n;globalThis.App = App;', { filename: 'app.js' }).runInContext(ctx);
  await ctx.App.init();

  const keydown = listeners.get('keydown');
  assert.ok(keydown);

  let prevented = false;
  keydown({ key: '1', ctrlKey: false, metaKey: false, altKey: false, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, false);
  assert.equal(ctx.App.getRoute(), 'notes', 'typing 1 inside contenteditable must not navigate');

  // Outside editing, shortcut still navigates
  sandbox.document.activeElement = { tagName: 'BODY', isContentEditable: false };
  keydown({ key: '2', ctrlKey: false, metaKey: false, altKey: false, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(ctx.App.getRoute(), 'links');
});

test('BM-008: App.confirm removes keydown listener and restores focus on cancel', () => {
  const added = [];
  const removed = [];
  let triggerFocused = false;
  const trigger = { focus: () => { triggerFocused = true; } };
  let cancelClick = null;

  const backdrop = {
    id: '',
    className: '',
    innerHTML: '',
    classList: { add: () => {}, remove: () => {} },
    setAttribute: () => {},
    addEventListener: () => {},
    remove: () => {},
    querySelector: (sel) => {
      if (sel === '#app-confirm-cancel') {
        return { addEventListener: (_, fn) => { cancelClick = fn; }, focus: () => {} };
      }
      return { addEventListener: () => {} };
    },
  };

  const sandbox = {
    localStorage: { getItem: () => null, setItem: () => {} },
    document: {
      activeElement: trigger,
      body: { appendChild: () => {} },
      getElementById: () => null,
      createElement: () => backdrop,
      addEventListener: (type, fn) => { if (type === 'keydown') added.push(fn); },
      removeEventListener: (type, fn) => { if (type === 'keydown') removed.push(fn); },
      documentElement: { setAttribute: () => {}, removeAttribute: () => {} },
    },
    Icons: { svg: () => '' },
    window: { location: { origin: 'https://example.com' }, addEventListener: () => {} },
    history: { replaceState: () => {} },
    location: { hash: '' },
    URL, Math, Date, JSON, Promise, Array, Object, String, Number, Boolean, Set, RegExp, Error,
    setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: (cb) => cb(),
  };

  const ctx = vm.createContext(sandbox);
  new vm.Script(APP_SRC + '\n;globalThis.App = App;', { filename: 'app.js' }).runInContext(ctx);
  ctx.App.confirm('Delete item?', () => {});

  assert.equal(added.length, 1);
  cancelClick();
  assert.equal(removed.length, 1);
  assert.equal(removed[0], added[0], 'exact keydown handler must be removed on close');
  assert.equal(triggerFocused, true, 'focus must return to previous active element');
});

test('BM-008: CommandPalette markup and JS include combobox/listbox ARIA and focus management', () => {
  assert.match(INDEX_HTML, /id="palette-input"[^>]*role="combobox"/);
  assert.match(INDEX_HTML, /aria-controls="palette-results"/);
  assert.match(INDEX_HTML, /id="palette-results"[^>]*role="listbox"/);

  assert.match(PALETTE_SRC, /role="option"/);
  assert.match(PALETTE_SRC, /aria-activedescendant/);
  assert.match(PALETTE_SRC, /e\.key === 'Home'/);
  assert.match(PALETTE_SRC, /e\.key === 'End'/);
  assert.match(PALETTE_SRC, /aria-expanded/);
  assert.match(PALETTE_SRC, /lastFocusedEl/);
});

test('BM-008: modals, inline notes, note cards, and icon buttons expose keyboard/ARIA support', () => {
  assert.match(LINKS_SRC, /modalEscHandler/);
  assert.match(LINKS_SRC, /e\.key === 'Escape'/);
  assert.match(PROMPTS_SRC, /modalEscHandler/);
  assert.match(PROMPTS_SRC, /aria-label="Edit prompt"/);
  assert.match(PROMPTS_SRC, /aria-label="Delete prompt"/);
  assert.match(SLIDES_SRC, /modalEscHandler/);
  assert.match(SLIDES_SRC, /isContentEditable/);
  assert.match(SLIDES_SRC, /aria-label="Edit deck"/);
  assert.match(SLIDES_SRC, /aria-label="Delete deck"/);
  assert.match(NOTES_SRC, /e\.key === 'Enter' \|\| e\.key === ' '.*e\.preventDefault\(\)/s);
});
