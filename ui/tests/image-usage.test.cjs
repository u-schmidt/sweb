const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/imageUsage.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { buildImageUsage } = exports_;
const plain = (value) => JSON.parse(JSON.stringify(value));

test('an image lists every entry that uses it, cover first within a type', () => {
  const usage = buildImageUsage([
    { type: 'scene', id: 'landing', title: 'Die Landung', images: ['a'] },
    { type: 'character', id: 'lea', title: 'Lea', images: ['b', 'a'] },
    { type: 'character', id: 'ben', title: 'Ben', images: ['a'] },
    { type: 'location', id: 'dock', title: 'Dock', images: [] },
    { type: 'event', id: 'raid', title: 'Marktfest' },
  ]);
  assert.deepEqual(plain(usage.get('a')), [
    { entityId: 'ben', type: 'character', title: 'Ben', cover: true },
    { entityId: 'lea', type: 'character', title: 'Lea', cover: false },
    { entityId: 'landing', type: 'scene', title: 'Die Landung', cover: true },
  ]);
  assert.deepEqual(plain(usage.get('b')), [{ entityId: 'lea', type: 'character', title: 'Lea', cover: true }]);
  assert.equal(usage.has('c'), false);
});

test('a hash listed twice on the same entry counts once', () => {
  const usage = buildImageUsage([{ type: 'character', id: 'lea', title: 'Lea', images: ['a', 'a'] }]);
  assert.equal(usage.get('a').length, 1);
});
