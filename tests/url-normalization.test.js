const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const LINKS_SRC = fs.readFileSync(path.join(ROOT, 'js', 'links.js'), 'utf8');
const CHECKER_SRC = fs.readFileSync(path.join(ROOT, 'scripts', 'check-duplicates.js'), 'utf8');

function extractFn(src, name) {
  const start = src.indexOf(`function ${name}(raw)`);
  assert.ok(start >= 0, `Could not find ${name}()`);
  const braceStart = src.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let i = braceStart; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  assert.ok(end > braceStart, `Could not find closing brace for ${name}()`);
  const ctx = vm.createContext({ URL });
  new vm.Script(`${src.slice(start, end)}\n;globalThis.fn = ${name};`).runInContext(ctx);
  return ctx.fn;
}

test('BM-013: links.js normalizeUrlForCompare matches check-duplicates.js normalizeUrl', () => {
  const linksNorm = extractFn(LINKS_SRC, 'normalizeUrlForCompare');
  const checkerNorm = extractFn(CHECKER_SRC, 'normalizeUrl');

  const cases = [
    '',
    '   ',
    'https://www.Example.com/',
    'http://example.com',
    'https://example.com/docs///',
    'https://www.example.com/docs?ref=1',
    'https://example.com/docs?ref=2',
    'not-a-valid-url/',
  ];

  for (const input of cases) {
    assert.equal(linksNorm(input), checkerNorm(input), `mismatch for "${input}"`);
  }

  assert.equal(linksNorm('https://www.Example.com/'), linksNorm('http://example.com'));
  assert.equal(linksNorm('https://www.example.com/docs/'), linksNorm('https://example.com/docs'));
  assert.notEqual(linksNorm('https://example.com/docs?ref=1'), linksNorm('https://example.com/docs?ref=2'));
});

test('BM-013: links.js uses normalizeUrlForCompare for all duplicate checks', () => {
  const matches = LINKS_SRC.match(/normalizeUrlForCompare\(/g) || [];
  assert.ok(matches.length >= 5, `expected helper to be reused across duplicate checks, got ${matches.length}`);
});
