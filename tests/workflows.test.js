const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const EMBEDDINGS_WORKFLOW = fs.readFileSync(
  path.join(ROOT, '.github', 'workflows', 'update-embeddings.yml'),
  'utf8'
);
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

test('BM-023: auto-commit workflows use distinct concurrency groups and safe rebase-retry push', () => {
  assert.match(EMBEDDINGS_WORKFLOW, /group:\s*update-embeddings-master/);
  assert.match(LLMS_WORKFLOW, /group:\s*update-llms-full-master/);

  for (const [name, yml] of [
    ['update-embeddings.yml', EMBEDDINGS_WORKFLOW],
    ['update-llms-full.yml', LLMS_WORKFLOW],
  ]) {
    assert.match(yml, /cancel-in-progress:\s*false/, `${name} must not cancel in-progress runs`);
    assert.match(yml, /git diff --cached --quiet/, `${name} must check staged diff (handles new files)`);
    assert.match(yml, /git pull --rebase origin master/, `${name} must rebase safely on push rejection`);
    assert.match(yml, /git rebase --abort/, `${name} must abort on rebase conflict`);
    assert.match(yml, /exit 1/, `${name} must fail loudly if push/rebase cannot complete`);
    assert.doesNotMatch(yml, /--force/, `${name} must never force-push`);
  }
});
