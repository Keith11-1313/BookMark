const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const LLMS_WORKFLOW = fs.readFileSync(
  path.join(ROOT, '.github', 'workflows', 'update-llms-full.yml'),
  'utf8'
);

test('BM-017: update-llms-full.yml excludes data/embeddings.json wildcard trigger', () => {
  assert.doesNotMatch(LLMS_WORKFLOW, /data\/\*\.json/);
  assert.doesNotMatch(LLMS_WORKFLOW, /embeddings\.json/);
  for (const file of ['bookmarks.json', 'notes.json', 'prompts.json', 'slides.json']) {
    assert.match(LLMS_WORKFLOW, new RegExp(`'data/${file.replace('.', '\\.')}'`));
  }
});
