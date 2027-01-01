const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const LEGAL_SRC = fs.readFileSync(path.join(ROOT, 'js', 'legal.js'), 'utf8');

test('BM-016: Privacy Notice documents bookmark_smart_search and optional semantic search hosts', () => {
  assert.match(LEGAL_SRC, /bookmark_smart_search/);
  assert.match(LEGAL_SRC, /cdn\.jsdelivr\.net/);
  assert.match(LEGAL_SRC, /huggingface\.co/);
  assert.match(LEGAL_SRC, /all-MiniLM-L6-v2/);
});
