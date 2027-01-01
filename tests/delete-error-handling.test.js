const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const LINKS_SRC = fs.readFileSync(path.join(ROOT, 'js', 'links.js'), 'utf8');
const PROMPTS_SRC = fs.readFileSync(path.join(ROOT, 'js', 'prompts.js'), 'utf8');
const NOTES_SRC = fs.readFileSync(path.join(ROOT, 'js', 'notes.js'), 'utf8');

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
    dispatch(type, evt = { stopPropagation() {} }) {
      for (const fn of [...(listeners.get(type) || [])]) fn(evt);
    },
    clearListeners() {
      listeners.clear();
    },
    appendChild() {},
    setAttribute() {},
    remove() {},
    closest() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
}

test('BM-020: links.js keeps bookmark and shows error toast when Store.removeUser returns false', () => {
  const items = [
    { id: 'u_1', url: 'https://mine.example/', title: 'Mine', category: 'Other', tags: [], notes: '', _isUser: true },
  ];
  let failRemove = true;
  let confirmCb = null;
  const toasts = [];
  const deleteBtn = createEl('button');
  const cardEl = createEl('div');
  cardEl.dataset.id = 'u_1';
  cardEl.querySelector = (sel) => (sel === '[data-action="delete"]' ? deleteBtn : null);
  const gridEl = createEl('div');
  gridEl.querySelectorAll = (sel) => {
    if (sel !== '.bookmark-card') return [];
    deleteBtn.clearListeners();
    cardEl.clearListeners();
    return [cardEl];
  };
  const dupArea = createEl('div');
  const container = createEl('div');
  container.querySelector = (sel) => {
    if (sel === '#links-grid') return gridEl;
    if (sel === '#dup-warning-area') return dupArea;
    if (sel === '#links-sort') return { value: 'newest', addEventListener() {} };
    if (sel === '#links-search') return { value: '', addEventListener() {} };
    if (sel === '#smart-add-hint') return createEl('div');
    return null;
  };

  const sandbox = {
    Store: {
      get: () => items.slice(),
      isLiked: () => false,
      removeUser: (_, id) => {
        if (failRemove) return false;
        const idx = items.findIndex(x => x.id === id);
        if (idx >= 0) items.splice(idx, 1);
        return idx >= 0;
      },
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
      confirm: (_, cb) => { confirmCb = cb; },
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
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

  assert.match(gridEl.innerHTML, /Mine/);

  // Failed deletion
  deleteBtn.dispatch('click');
  confirmCb();
  assert.equal(items.length, 1);
  assert.match(gridEl.innerHTML, /Mine/, 'bookmark must remain visible on failed delete');
  assert.deepEqual(toasts[toasts.length - 1], { msg: 'Could not delete bookmark (storage unavailable)', type: 'error' });

  // Successful deletion
  failRemove = false;
  deleteBtn.dispatch('click');
  confirmCb();
  assert.equal(items.length, 0);
  assert.doesNotMatch(gridEl.innerHTML, /Mine/);
  assert.deepEqual(toasts[toasts.length - 1], { msg: 'Bookmark deleted', type: 'success' });
});

test('BM-020: prompts.js keeps prompt and viewer open when Store.removeUser returns false', () => {
  const items = [
    { id: 'u_p1', title: 'My Prompt', category: 'Coding', body: 'Hello world', tags: [], _isUser: true },
  ];
  let failRemove = true;
  let confirmCb = null;
  let viewerRemoved = false;
  const toasts = [];
  const deleteBtn = createEl('button');
  const cardEl = createEl('div');
  cardEl.dataset.id = 'u_p1';
  cardEl.querySelector = (sel) => (sel === '[data-action="delete"]' ? deleteBtn : null);
  const gridEl = createEl('div');
  gridEl.querySelectorAll = (sel) => {
    if (sel !== '.prompt-card') return [];
    deleteBtn.clearListeners();
    cardEl.clearListeners();
    return [cardEl];
  };
  const layoutEl = createEl('div');
  const viewerEl = createEl('div');
  viewerEl.remove = () => { viewerRemoved = true; };
  const container = createEl('div');
  container.querySelector = (sel) => {
    if (sel === '#prompts-grid') return gridEl;
    if (sel === '#prompts-layout') return layoutEl;
    if (sel === '.prompt-viewer-panel') return viewerEl;
    if (sel === '#prompts-search') return { value: '', addEventListener() {} };
    if (sel === '#prompts-cat-filter') return { value: 'all', addEventListener() {} };
    if (sel === '#prompts-sort') return { value: 'newest', addEventListener() {} };
    if (sel === '#smart-add-hint') return createEl('div');
    return null;
  };

  const sandbox = {
    Store: {
      get: () => items.slice(),
      isLiked: () => false,
      removeUser: (_, id) => {
        if (failRemove) return false;
        const idx = items.findIndex(x => x.id === id);
        if (idx >= 0) items.splice(idx, 1);
        return idx >= 0;
      },
    },
    Icons: { svg: () => '' },
    Dropdown: { enhance: () => {} },
    SmartAdd: { classify: () => null },
    App: {
      escapeHtml: s => String(s ?? ''),
      escapeAttr: s => String(s ?? ''),
      formatDate: () => 'now',
      formatDateFull: () => 'Jan 1, 2027',
      toast: (msg, type) => toasts.push({ msg, type }),
      confirm: (_, cb) => { confirmCb = cb; },
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    document: {
      getElementById: () => null,
      createElement: () => createEl('button'),
      body: { appendChild: () => {} },
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    Set, Array, Object, String, Number, Boolean, Date, JSON, setTimeout, clearTimeout,
  };

  const ctx = vm.createContext(sandbox);
  new vm.Script(PROMPTS_SRC + '\n;globalThis.Prompts = Prompts;', { filename: 'prompts.js' }).runInContext(ctx);
  ctx.Prompts.render(container);

  // Open viewer for u_p1
  cardEl.dispatch('click', { target: { closest: () => null }, stopPropagation() {} });
  assert.equal(layoutEl.classList.contains('has-editor') || layoutEl.classList.contains('has-viewer'), true);

  // Failed deletion
  deleteBtn.dispatch('click');
  confirmCb();
  assert.equal(items.length, 1);
  assert.equal(viewerRemoved, false, 'prompt viewer must stay open on failed delete');
  assert.match(gridEl.innerHTML, /My Prompt/);
  assert.deepEqual(toasts[toasts.length - 1], { msg: 'Could not delete prompt (storage unavailable)', type: 'error' });

  // Successful deletion
  failRemove = false;
  deleteBtn.dispatch('click');
  confirmCb();
  assert.equal(items.length, 0);
  assert.equal(viewerRemoved, true, 'prompt viewer must close after successful delete');
  assert.doesNotMatch(gridEl.innerHTML, /My Prompt/);
  assert.deepEqual(toasts[toasts.length - 1], { msg: 'Prompt deleted', type: 'success' });
});

test('BM-020: notes.js keeps note, editor, and pending draft when Store.removeUser returns false', () => {
  const notes = [];
  const timers = new Map();
  let nextTimer = 1;
  let failRemove = true;
  let confirmCb = null;
  let panelRemoved = false;
  const toasts = [];
  const updates = [];

  const titleInput = createEl('input');
  const bodyEl = createEl('div');
  const statusEl = createEl('span');
  const deleteBtn = createEl('button');
  const gridEl = createEl('div');
  const layoutEl = createEl('div');
  const panelEl = createEl('div');
  panelEl.remove = () => { panelRemoved = true; };
  panelEl.querySelector = (sel) => {
    if (sel === '#note-title') return titleInput;
    if (sel === '#note-body') return bodyEl;
    if (sel === '#save-status') return statusEl;
    if (sel === '#btn-delete-note') return deleteBtn;
    return null;
  };
  const container = createEl('div');
  container.querySelector = (sel) => {
    if (sel === '#notes-layout') return layoutEl;
    if (sel === '.note-editor-panel') return panelEl;
    if (sel === '#notes-grid') return gridEl;
    return null;
  };

  const sandbox = {
    Store: {
      get: () => notes.slice(),
      isLiked: () => false,
      addUser: (_, data) => {
        const n = { ...data, id: 'u_n1', _isUser: true, createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z' };
        notes.unshift(n);
        return n;
      },
      updateUser: (_, id, changes) => {
        updates.push({ id, ...changes });
        const idx = notes.findIndex(n => n.id === id);
        if (idx < 0) return null;
        notes[idx] = { ...notes[idx], ...changes };
        return notes[idx];
      },
      removeUser: (_, id) => {
        if (failRemove) return false;
        const idx = notes.findIndex(n => n.id === id);
        if (idx >= 0) notes.splice(idx, 1);
        return idx >= 0;
      },
    },
    Icons: { svg: () => '' },
    Dropdown: { enhance: () => {} },
    SmartAdd: { classify: () => null },
    App: {
      escapeHtml: s => String(s ?? ''),
      escapeAttr: s => String(s ?? ''),
      formatDate: () => 'now',
      formatDateFull: () => 'Jan 1, 2027',
      toast: (msg, type) => toasts.push({ msg, type }),
      confirm: (_, cb) => { confirmCb = cb; },
    },
    document: {
      getElementById: () => null,
      createElement: () => createEl('button'),
      body: { appendChild: () => {} },
    },
    setTimeout: (fn) => { const id = nextTimer++; timers.set(id, fn); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    Date, Array, Object, String, Number, Boolean, Set,
  };

  const ctx = vm.createContext(sandbox);
  new vm.Script(NOTES_SRC + '\n;globalThis.Notes = Notes;', { filename: 'notes.js' }).runInContext(ctx);
  ctx.Notes.createNewNote(container, { title: 'Saved', body: '<p>Old</p>' });

  // Schedule an unsaved draft
  titleInput.value = 'Unsaved Draft';
  bodyEl.innerHTML = '<p>Keep me if delete fails</p>';
  titleInput.dispatch('input');
  assert.equal(timers.size, 1);

  // Failed deletion: must keep note, editor, and pending draft timer
  deleteBtn.dispatch('click');
  confirmCb();
  assert.equal(notes.length, 1);
  assert.equal(panelRemoved, false, 'note editor must stay open on failed delete');
  assert.equal(timers.size, 1, 'pending draft save must NOT be cancelled on failed delete');
  assert.deepEqual(toasts[toasts.length - 1], { msg: 'Could not delete note (storage unavailable)', type: 'error' });

  // Successful deletion: cancels pending draft, closes editor, reports success
  failRemove = false;
  deleteBtn.dispatch('click');
  confirmCb();
  assert.equal(notes.length, 0);
  assert.equal(panelRemoved, true, 'note editor must close on successful delete');
  assert.equal(timers.size, 0, 'pending draft save must be cancelled after successful delete');
  assert.equal(updates.length, 0, 'deleted draft must not be flushed after successful delete');
  assert.deepEqual(toasts[toasts.length - 1], { msg: 'Note deleted', type: 'success' });
});
