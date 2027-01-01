const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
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
      contains(c) { return this._set.has(c); },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, evt = {}) {
      for (const fn of listeners.get(type) || []) fn(evt);
    },
    appendChild() {},
    remove() {},
    closest() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
}

function makeNotesHarness() {
  const updates = [];
  const removes = [];
  const timers = new Map();
  let nextTimer = 1;
  let confirmCb = null;

  const titleInput = createEl('input');
  titleInput.value = 'Draft Title';
  const bodyEl = createEl('div');
  bodyEl.innerHTML = '<p>Draft Body</p>';
  const statusEl = createEl('span');
  const deleteBtn = createEl('button');
  const gridEl = createEl('div');
  const layoutEl = createEl('div');
  const panelEl = createEl('div');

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

  const notes = [];
  const Store = {
    get: () => notes.slice(),
    isLiked: () => false,
    addUser: (_, data) => {
      const n = { ...data, id: 'u_1', _isUser: true, createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z' };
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
      removes.push(id);
      const idx = notes.findIndex(n => n.id === id);
      if (idx >= 0) notes.splice(idx, 1);
      return idx >= 0;
    },
  };

  const sandbox = {
    Store,
    Icons: { svg: () => '' },
    Dropdown: { enhance: () => {} },
    SmartAdd: { classify: () => null },
    App: {
      escapeHtml: s => String(s ?? ''),
      escapeAttr: s => String(s ?? ''),
      formatDate: () => 'now',
      formatDateFull: () => 'Jan 1, 2027',
      toast: () => {},
      confirm: (_, cb) => { confirmCb = cb; },
    },
    document: { getElementById: () => null },
    setTimeout: (fn) => { const id = nextTimer++; timers.set(id, fn); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    Date, Array, Object, String, Number, Boolean, Set,
  };

  const ctx = vm.createContext(sandbox);
  new vm.Script(NOTES_SRC + '\n;globalThis.Notes = Notes;', { filename: 'notes.js' }).runInContext(ctx);

  return {
    Notes: ctx.Notes,
    container,
    titleInput,
    bodyEl,
    deleteBtn,
    updates,
    removes,
    timers,
    triggerConfirm: () => confirmCb?.(),
  };
}

test('BM-010: Notes.unmount flushes pending debounced auto-save edits', () => {
  const h = makeNotesHarness();
  h.Notes.createNewNote(h.container, { title: 'Initial', body: '<p>Start</p>' });

  // Simulate user typing without waiting 600ms
  h.titleInput.value = 'Edited Before Unmount';
  h.bodyEl.innerHTML = '<p>Important unsaved text</p>';
  h.titleInput.dispatch('input');

  assert.equal(h.timers.size, 1, 'debounced save timer should be scheduled');
  assert.equal(h.updates.length, 0, 'save has not fired yet');

  h.Notes.unmount();

  assert.equal(h.timers.size, 0, 'timer should be cleared after flush');
  assert.equal(h.updates.length, 1, 'pending edit must be flushed on unmount');
  assert.equal(h.updates[0].title, 'Edited Before Unmount');
  assert.equal(h.updates[0].body, '<p>Important unsaved text</p>');
});

test('BM-010: deleting a note cancels pending auto-save instead of flushing it', () => {
  const h = makeNotesHarness();
  h.Notes.createNewNote(h.container, { title: 'To Delete', body: '<p>Temp</p>' });

  h.titleInput.value = 'Unsaved Edit On Deleted Note';
  h.bodyEl.dispatch('input');
  assert.equal(h.timers.size, 1);

  h.deleteBtn.dispatch('click');
  h.triggerConfirm();

  assert.equal(h.timers.size, 0, 'pending save timer must be cancelled on delete');
  assert.equal(h.removes.length, 1);
  assert.equal(h.updates.length, 0, 'deleted note must not be flushed/updated');
});
