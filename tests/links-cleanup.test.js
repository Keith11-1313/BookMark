const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const LINKS_SRC = fs.readFileSync(path.join(ROOT, 'js', 'links.js'), 'utf8');

test('BM-009: links.js does not call non-existent Store.exportJSON or Store.exportCSV', () => {
  assert.doesNotMatch(LINKS_SRC, /Store\.exportJSON/);
  assert.doesNotMatch(LINKS_SRC, /Store\.exportCSV/);
  assert.doesNotMatch(LINKS_SRC, /#btn-export-json/);
  assert.doesNotMatch(LINKS_SRC, /#btn-export-csv/);
});
