const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const NOTES_SRC = fs.readFileSync(path.join(ROOT, 'js', 'notes.js'), 'utf8');
const SLIDES_SRC = fs.readFileSync(path.join(ROOT, 'js', 'slides.js'), 'utf8');

test('BM-014: notes.js validates note.color before interpolating into style attribute', () => {
  const match = NOTES_SRC.match(/function safeColor\(value\) \{[\s\S]*?\n  \}/);
  assert.ok(match, 'expected safeColor() helper in notes.js');
  const ctx = vm.createContext({ String });
  new vm.Script(`${match[0]}\n;globalThis.safeColor = safeColor;`).runInContext(ctx);

  assert.equal(ctx.safeColor('#5865f2'), '#5865f2');
  assert.equal(ctx.safeColor('#fff'), '#fff');
  assert.equal(ctx.safeColor('#5865f2cc'), '#5865f2cc');
  assert.equal(ctx.safeColor('red" onclick="alert(1)'), '');
  assert.equal(ctx.safeColor('javascript:alert(1)'), '');
  assert.equal(ctx.safeColor('url(x)'), '');
  assert.equal(ctx.safeColor(''), '');

  assert.doesNotMatch(NOTES_SRC, /style="background:\$\{n\.color\}"/);
  assert.match(NOTES_SRC, /safeColor\(n\.color\)/);
});

test('BM-014: slides.js uses escAttr for option value in buildFilterOptions()', () => {
  assert.doesNotMatch(SLIDES_SRC, /<option value="\$\{escHtml\(c\)\}">/);
  assert.match(SLIDES_SRC, /<option value="\$\{escAttr\(c\)\}">\$\{escHtml\(c\)\}<\/option>/);
});
