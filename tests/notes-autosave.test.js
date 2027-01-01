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
    setAttribute() {},
    remove() {},
    closest() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
}

function makeNotesHarness() {
  const updates = [];
  const removes = [];
  const toasts = [];
  const timers = new Map();
  let nextTimer = 1;
  let confirmCb = null;
  let failUpdates = false;
  let panelRemoved = false;

  const titleInput = createEl('input');
  titleInput.value = 'Draft Title';
  const bodyEl = createEl('div');
  bodyEl.innerHTML = '<p>Draft Body</p>';
  const statusEl = createEl('span');
  const deleteBtn = createEl('button');
  const closeBtn = createEl('button');
  const gridEl = createEl('div');
  const layoutEl = createEl('div');
  const panelEl = createEl('div');
  panelEl.remove = () => { panelRemoved = true; };

  panelEl.querySelector = (sel) => {
    if (sel === '#note-title') return titleInput;
    if (sel === '#note-body') return bodyEl;
    if (sel === '#save-status') return statusEl;
    if (sel === '#btn-delete-note') return deleteBtn;
    if (sel === '#btn-close-editor') return closeBtn;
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
      updates.push({ id, ...changes, failed: failUpdates });
      if (failUpdates) return null;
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

  return {
    Notes: ctx.Notes,
    container,
    notes,
    titleInput,
    bodyEl,
    statusEl,
    panelEl,
    deleteBtn,
    closeBtn,
    updates,
    removes,
    toasts,
    timers,
    wasPanelRemoved: () => panelRemoved,
    setFailUpdates: (v) => { failUpdates = v; },
    triggerConfirm: () => confirmCb?.(),
    runNextTimer: () => {
      const entry = timers.entries().next();
      if (entry.done) return;
      const [id, fn] = entry.value;
      timers.delete(id);
      fn();
    },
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

test('BM-019 (notes): failed flushSave preserves draft, blocks close, and succeeds on retry', () => {
  const h = makeNotesHarness();
  h.Notes.createNewNote(h.container, { title: 'Initial', body: '<p>Start</p>' });

  h.titleInput.value = 'Critical Draft';
  h.bodyEl.innerHTML = '<p>Do not lose this</p>';
  h.titleInput.dispatch('input');
  assert.equal(h.timers.size, 1);

  // Storage write fails when debounced timer fires
  h.setFailUpdates(true);
  h.runNextTimer();

  assert.equal(h.updates.length, 1);
  assert.equal(h.updates[0].failed, true);
  assert.match(h.statusEl.textContent, /save failed/i);
  assert.equal(h.statusEl.className, 'editor-save-status error');
  assert.equal(h.toasts[h.toasts.length - 1].type, 'error');
  assert.match(h.toasts[h.toasts.length - 1].msg, /draft kept/i);

  // Attempting to close editor while save still fails must NOT discard the draft
  h.closeBtn.dispatch('click');
  assert.equal(h.wasPanelRemoved(), false, 'editor must remain open when flush fails');
  assert.equal(h.updates.length, 2);

  // Storage recovers -> closing now retries, persists the preserved draft, and closes cleanly
  h.setFailUpdates(false);
  h.closeBtn.dispatch('click');

  assert.equal(h.wasPanelRemoved(), true, 'editor closes once retry succeeds');
  assert.equal(h.updates.length, 3);
  assert.equal(h.notes[0].title, 'Critical Draft');
  assert.equal(h.notes[0].body, '<p>Do not lose this</p>');
  assert.equal(h.timers.size, 0);
});

test('BM-019 (notes): failed unmount flush keeps draft in memory and restores it on re-render', () => {
  const h = makeNotesHarness();
  h.Notes.createNewNote(h.container, { title: 'Initial', body: '<p>Start</p>' });

  h.titleInput.value = 'Survived Unmount';
  h.bodyEl.innerHTML = '<p>Preserved across navigation</p>';
  h.bodyEl.dispatch('input');

  // Unmount fails to persist
  h.setFailUpdates(true);
  h.Notes.unmount();
  assert.equal(h.updates.length, 1);
  assert.equal(h.notes[0].title, 'Initial', 'store still holds old persisted value');

  // Re-render Notes page — should restore the unsaved draft contents into the editor
  h.Notes.render(h.container);
  assert.match(h.panelEl.innerHTML, /Survived Unmount/);
  assert.match(h.panelEl.innerHTML, /Preserved across navigation/);
  assert.match(h.statusEl.textContent, /save failed/i);

  // Storage recovers -> closing retries with the restored draft and persists once (no duplicate saves)
  h.setFailUpdates(false);
  h.closeBtn.dispatch('click');
  assert.equal(h.notes[0].title, 'Survived Unmount');
  assert.equal(h.notes[0].body, '<p>Preserved across navigation</p>');
  assert.equal(h.updates.length, 2);

  // Subsequent unmount does not trigger a repeated save
  h.Notes.unmount();
  assert.equal(h.updates.length, 2);
});
