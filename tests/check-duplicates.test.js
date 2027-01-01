const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SCRIPT_SRC = path.join(ROOT, 'scripts', 'check-duplicates.js');
const WORKFLOW_PATH = path.join(ROOT, '.github', 'workflows', 'check-duplicates.yml');

function withTempFixture(files, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bookmark-bm001-'));
  try {
    const scriptsDir = path.join(dir, 'scripts');
    const dataDir = path.join(dir, 'data');
    fs.mkdirSync(scriptsDir, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const scriptCopy = path.join(scriptsDir, 'check-duplicates.js');
    fs.copyFileSync(SCRIPT_SRC, scriptCopy);

    for (const [name, content] of Object.entries(files)) {
      const value = typeof content === 'string' ? content : JSON.stringify(content);
      fs.writeFileSync(path.join(dataDir, name), value, 'utf8');
    }

    fn(scriptCopy);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('BM-001: check-duplicates.js ignores data/embeddings.json object payload', () => {
  withTempFixture(
    {
      'bookmarks.json': [{ id: 'https://example.com', url: 'https://example.com', title: 'Example' }],
      'notes.json': [{ id: '1', title: 'Note 1', body: '<p>Hi</p>' }],
      'prompts.json': [{ id: '1', title: 'Prompt 1', body: 'Hello' }],
      'slides.json': [{ id: 'deck1', title: 'Deck 1', images: ['a.jpg'] }],
      'embeddings.json': { model: 'Xenova/all-MiniLM-L6-v2', dim: 3, items: [] },
    },
    (scriptCopy) => {
      const stdout = execFileSync(process.execPath, [scriptCopy], { encoding: 'utf8' });
      assert.match(stdout, /Result: none — no duplicates found\./);
      assert.doesNotMatch(stdout, /embeddings\.json/);
    }
  );
});

test('BM-001: check-duplicates.js still ignores corrupted data/embeddings.json', () => {
  withTempFixture(
    {
      'bookmarks.json': [{ id: 'https://example.com', url: 'https://example.com', title: 'Example' }],
      'notes.json': [],
      'prompts.json': [],
      'slides.json': [],
      'embeddings.json': '{not valid json',
    },
    (scriptCopy) => {
      const stdout = execFileSync(process.execPath, [scriptCopy], { encoding: 'utf8' });
      assert.match(stdout, /Result: none — no duplicates found\./);
      assert.doesNotMatch(stdout, /embeddings\.json/);
    }
  );
});

test('BM-001: check-duplicates.yml excludes data/embeddings.json wildcard trigger', () => {
  const yml = fs.readFileSync(WORKFLOW_PATH, 'utf8');
  assert.doesNotMatch(yml, /data\/\*\.json/);
  assert.doesNotMatch(yml, /embeddings\.json/);
  for (const file of ['bookmarks.json', 'notes.json', 'prompts.json', 'slides.json']) {
    const matches = yml.match(new RegExp(`'data/${file.replace('.', '\\.')}'`, 'g')) || [];
    assert.equal(matches.length, 2, `Expected ${file} in both push and pull_request paths`);
  }
});

test('BM-001: check-duplicates.js passes on current repository data', () => {
  const stdout = execFileSync(process.execPath, [SCRIPT_SRC], { encoding: 'utf8' });
  assert.match(stdout, /Result: none — no duplicates found\./);
});
