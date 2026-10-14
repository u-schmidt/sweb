const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/tags.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { tagsInUse, addTag } = exports_;
const plain = (value) => JSON.parse(JSON.stringify(value));

test('tags in use are offered most used first, then alphabetically', () => {
  const entities = [{ tags: ['Zeit', 'Fokus'] }, { tags: ['Fokus'] }, { tags: ['Ablauf'] }, {}];
  assert.deepEqual(plain(tagsInUse(entities)), ['Fokus', 'Ablauf', 'Zeit']);
});
test('adding a tag reuses the known spelling and refuses duplicates and blanks', () => {
  assert.deepEqual(plain(addTag([], 'fokus', ['Fokus'])), ['Fokus']);
  assert.deepEqual(plain(addTag(['Fokus'], ' #Zeit ', [])), ['Fokus', 'Zeit']);
  assert.equal(addTag(['Fokus'], 'FOKUS', ['Fokus']), null);
  assert.equal(addTag([], '  # ', []), null);
});
