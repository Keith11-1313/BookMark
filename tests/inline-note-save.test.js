const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const LINKS_SRC = fs.readFileSync(path.join(ROOT, 'js', 'links.js'), 'utf8');

function createEl(tag = 'div') {
  const listeners = new Map();
  return {
    tagName: tag.toUpperCase(),
    className: '',
    innerHTML: '',
    value: '',
    textContent: '',
    dataset: {},
    style: {},
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c, force) { force ? this._set.add(c) : this._set.delete(c); },
      contains(c) { return this._set.has(c); },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, evt = { stopPropagation() {}, preventDefault() {} }) {
      for (const fn of [...(listeners.get(type) || [])]) fn(evt);
    },
    clearListeners() {
      listeners.clear();
    },
    appendChild() {},
    setAttribute() {},
    remove() {},
    focus() {},
    setSelectionRange() {},
    closest() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
}

function makeLinksHarness() {
  const items = [
    { id: 'b_1', url: 'https://example.com/', title: 'Example', category: 'Other', tags: [], notes: 'original' },
  ];
  const map = new Map();
  let failWrite = false;
  let refreshCount = 0;
  const toasts = [];

  const display = createEl('div');
  const textarea = createEl('textarea');
  textarea.value = 'original';
  const actions = createEl('div');
  actions.style.display = 'none';
  const saveBtn = createEl('button');
  const cancelBtn = createEl('button');
  const noteWrap = createEl('div');
  noteWrap.querySelector = (sel) => {
    if (sel === '[data-action="edit-note"]') return display;
    if (sel === '.bookmark-note-input') return textarea;
    if (sel === '.bookmark-note-actions') return actions;
    if (sel === '[data-action="save-note"]') return saveBtn;
    if (sel === '[data-action="cancel-note"]') return cancelBtn;
    return null;
  };
  const cardEl = createEl('div');
  cardEl.dataset.id = 'b_1';
  cardEl.querySelector = (sel) => (sel === '.bookmark-note-wrap' ? noteWrap : null);
  const gridEl = createEl('div');
  gridEl.querySelectorAll = (sel) => {
    if (sel !== '.bookmark-card') return [];
    refreshCount += 1;
    for (const el of [display, textarea, saveBtn, cancelBtn, cardEl]) el.clearListeners();
    return [cardEl];
  };
  const container = createEl('div');
  container.querySelector = (sel) => {
    if (sel === '#links-grid') return gridEl;
    if (sel === '#dup-warning-area') return createEl('div');
    if (sel === '#links-sort') return { value: 'newest', addEventListener() {} };
    if (sel === '#links-search') return { value: '', addEventListener() {} };
    if (sel === '#smart-add-hint') return createEl('div');
    return null;
  };

  const sandbox = {
    Store: {
      get: () => items.slice(),
      isLiked: () => false,
    },
    Icons: { svg: () => '', category: () => '' },
    Dropdown: { enhance: () => {} },
    SmartAdd: { classify: () => null },
    App: {
      escapeHtml: s => String(s ?? ''),
      escapeAttr: s => String(s ?? ''),
      safeUrl: s => s,
      safeImageUrl: s => s || '',
      faviconFor: () => '',
      formatDate: () => 'now',
      toast: (msg, type) => toasts.push({ msg, type }),
      confirm: () => {},
    },
    localStorage: {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => {
        if (failWrite) throw new Error('QuotaExceededError');
        map.set(String(k), String(v));
      },
      removeItem: (k) => {
        if (failWrite) throw new Error('QuotaExceededError');
        map.delete(k);
      },
    },
    document: {
      getElementById: () => null,
      createElement: () => createEl('button'),
      body: { appendChild: () => {} },
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    URL, Map, Set, Array, Object, String, Number, Boolean, Date, JSON, Math, setTimeout, clearTimeout,
  };

  const ctx = vm.createContext(sandbox);
  new vm.Script(LINKS_SRC + '\n;globalThis.Links = Links;', { filename: 'links.js' }).runInContext(ctx);
  ctx.Links.render(container);

  return {
    display,
    textarea,
    actions,
    saveBtn,
    cancelBtn,
    map,
    toasts,
    getRefreshCount: () => refreshCount,
    setFailWrite: (v) => { failWrite = v; },
    openEditor: () => display.dispatch('click'),
  };
}

test('BM-021: failed inline save via button and Ctrl+Enter keeps editor open and preserves draft', () => {
  const h = makeLinksHarness();
  h.openEditor();
  h.textarea.value = 'Important unsaved bookmark note';
  const refreshesBefore = h.getRefreshCount();

  h.setFailWrite(true);

  // Save button failure
  h.saveBtn.dispatch('click');
  assert.equal(h.textarea.style.display, 'block', 'textarea must remain visible on failed save');
  assert.equal(h.actions.style.display, 'flex', 'save/cancel controls must remain visible');
  assert.equal(h.display.style.display, 'none');
  assert.equal(h.textarea.value, 'Important unsaved bookmark note', 'draft text must be preserved');
  assert.equal(h.getRefreshCount(), refreshesBefore, 'list must not refresh and destroy unsaved text');
  assert.deepEqual(h.toasts[h.toasts.length - 1], { msg: 'Could not save note (storage full or unavailable)', type: 'error' });

  // Ctrl+Enter failure behaves consistently
  h.textarea.dispatch('keydown', { key: 'Enter', ctrlKey: true, metaKey: false, stopPropagation() {}, preventDefault() {} });
  assert.equal(h.textarea.style.display, 'block');
  assert.equal(h.actions.style.display, 'flex');
  assert.equal(h.textarea.value, 'Important unsaved bookmark note');
  assert.equal(h.getRefreshCount(), refreshesBefore);
  assert.equal(h.toasts.length, 2);
});

test('BM-021: successful inline save persists note, closes editor, and refreshes list', () => {
  const h = makeLinksHarness();
  h.openEditor();
  h.textarea.value = 'Saved inline note';
  const refreshesBefore = h.getRefreshCount();

  h.saveBtn.dispatch('click');
  assert.equal(h.map.get('bm_note_b_1'), 'Saved inline note');
  assert.equal(h.textarea.style.display, 'none');
  assert.equal(h.actions.style.display, 'none');
  assert.equal(h.display.style.display, '');
  assert.equal(h.getRefreshCount(), refreshesBefore + 1);
  assert.deepEqual(h.toasts[h.toasts.length - 1], { msg: 'Note saved locally', type: 'success' });
});

test('BM-021: cancel button and Escape close editor normally without saving', () => {
  const h = makeLinksHarness();
  h.openEditor();
  h.textarea.value = 'Discarded edit';
  const refreshesBefore = h.getRefreshCount();

  h.cancelBtn.dispatch('click');
  assert.equal(h.map.has('bm_note_b_1'), false);
  assert.equal(h.textarea.style.display, 'none');
  assert.equal(h.actions.style.display, 'none');
  assert.equal(h.display.style.display, '');
  assert.equal(h.getRefreshCount(), refreshesBefore + 1);

  h.openEditor();
  h.textarea.value = 'Discarded via Esc';
  h.textarea.dispatch('keydown', { key: 'Escape', stopPropagation() {}, preventDefault() {} });
  assert.equal(h.map.has('bm_note_b_1'), false);
  assert.equal(h.textarea.style.display, 'none');
  assert.equal(h.getRefreshCount(), refreshesBefore + 2);
});
