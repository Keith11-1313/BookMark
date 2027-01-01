const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const PALETTE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'command-palette.js'), 'utf8');
const DASHBOARD_SRC = fs.readFileSync(path.join(ROOT, 'js', 'dashboard.js'), 'utf8');
const SMART_ADD_SRC = fs.readFileSync(path.join(ROOT, 'js', 'smart-add.js'), 'utf8');

test('BM-015: no setTimeout(..., 100/120) navigation hooks remain', () => {
  assert.doesNotMatch(PALETTE_SRC, /setTimeout\(\(\) => Links\./);
  assert.doesNotMatch(DASHBOARD_SRC, /setTimeout\(\(\) => Links\./);
  assert.doesNotMatch(SMART_ADD_SRC, /setTimeout\(\(\) => (Links|Prompts|Notes)\./);
});

test('BM-015: SmartAdd.routeTo calls target module synchronously without setTimeout', () => {
  const calls = [];
  let timerCount = 0;
  const fakeContainer = { id: 'page-content' };
  const sandbox = {
    document: { getElementById: () => fakeContainer },
    App: { escapeHtml: s => String(s ?? ''), navigate: route => calls.push(`nav:${route}`) },
    Links: { openModal: (_, data) => calls.push(`links:${data.url}`) },
    Prompts: { openModal: (_, data) => calls.push(`prompts:${data.title}`) },
    Notes: { createNewNote: (_, data) => calls.push(`notes:${data.title}`) },
    Icons: { svg: () => '' },
    setTimeout: () => { timerCount += 1; return 0; },
  };
  const ctx = vm.createContext(sandbox);
  new vm.Script(SMART_ADD_SRC + '\n;globalThis.SmartAdd = SmartAdd;', { filename: 'smart-add.js' }).runInContext(ctx);

  ctx.SmartAdd.routeTo('bookmark', 'example.com');
  ctx.SmartAdd.routeTo('prompt', 'You are helpful');
  ctx.SmartAdd.routeTo('note', '## My Note\nbody');

  assert.equal(timerCount, 0, 'routeTo must not schedule timers');
  assert.deepEqual(Array.from(calls), [
    'nav:links',
    'links:https://example.com',
    'nav:prompts',
    'prompts:You are helpful',
    'nav:notes',
    'notes:My Note',
  ]);
});
