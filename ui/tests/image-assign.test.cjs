const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/imageAssign.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { attachImage, detachImage, makeCoverImage, assignCandidates } = exports_;
const plain = (value) => JSON.parse(JSON.stringify(value));

test('attaching appends once, so the first image of an empty entry becomes its cover', () => {
  assert.deepEqual(plain(attachImage([], 'a')), ['a']);
  assert.deepEqual(plain(attachImage(['a'], 'b')), ['a', 'b']);
  assert.deepEqual(plain(attachImage(['a', 'b'], 'a')), ['a', 'b']);
});

test('detaching removes the image, and making a cover moves it to the front', () => {
  assert.deepEqual(plain(detachImage(['a', 'b', 'c'], 'b')), ['a', 'c']);
  assert.deepEqual(plain(makeCoverImage(['a', 'b', 'c'], 'c')), ['c', 'a', 'b']);
});

test('candidates are entries that can carry images, matched on every word of the title', () => {
  const entities = [
    { type: 'scene', id: 's1', title: 'Ben am Dock' },
    { type: 'character', id: 'lea', title: 'Lea Ben-Freundin' },
    { type: 'character', id: 'ben', title: 'Ben Lorenz' },
    { type: 'location', id: 'dock', title: 'Hafen Dock' },
    { type: 'scene-version', id: 'v1', title: 'Ben am Dock (v2)', scene: 's1' },
    { type: 'document', id: 'notes', title: 'Ben Notizen' },
  ];
  assert.deepEqual(plain(assignCandidates(entities, 'ben').map((e) => e.id)), ['ben', 'lea', 's1']);
  assert.deepEqual(plain(assignCandidates(entities, 'dock').map((e) => e.id)), ['dock', 's1']);
  assert.deepEqual(plain(assignCandidates(entities, 'ben dock').map((e) => e.id)), ['s1']);
  assert.equal(assignCandidates(entities, '').length, 4);
});
