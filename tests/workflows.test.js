const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const LLMS_WORKFLOW = fs.readFileSync(
  path.join(ROOT, '.github', 'workflows', 'update-llms-full.yml'),
  'utf8'
);
const TEST_WORKFLOW = fs.readFileSync(
  path.join(ROOT, '.github', 'workflows', 'test.yml'),
  'utf8'
);

test('BM-017: update-llms-full.yml excludes data/embeddings.json wildcard trigger', () => {
  assert.doesNotMatch(LLMS_WORKFLOW, /data\/\*\.json/);
  assert.doesNotMatch(LLMS_WORKFLOW, /embeddings\.json/);
  for (const file of ['bookmarks.json', 'notes.json', 'prompts.json', 'slides.json']) {
    assert.match(LLMS_WORKFLOW, new RegExp(`'data/${file.replace('.', '\\.')}'`));
  }
});

test('BM-022: test.yml includes index.html and update-llms-full.yml in push and pull_request paths', () => {
  for (const rel of ['index.html', '.github/workflows/update-llms-full.yml']) {
    const escaped = rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matches = TEST_WORKFLOW.match(new RegExp(`'${escaped}'`, 'g')) || [];
    assert.equal(matches.length, 2, `Expected ${rel} in both push.paths and pull_request.paths`);
  }
});
