const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText;
  vm.runInNewContext(code, { exports, require: name => assert.fail(`Unexpected dependency ${name}`) });
  return exports;
}

const { sameEntity, withBases } = load('lib/metadataSave.ts');

test('scene versions are the same entity only within their scene', () => {
  assert.equal(sameEntity({ type: 'scene-version', id: 'v1', scene: 'a' }, { type: 'scene-version', id: 'v1', scene: 'a' }), true);
  assert.equal(sameEntity({ type: 'scene-version', id: 'v1', scene: 'a' }, { type: 'scene-version', id: 'v1', scene: 'b' }), false);
  assert.equal(sameEntity({ type: 'scene', id: 'x' }, { type: 'chapter', id: 'x' }), false);
});

test('batch entries get the known entity as base, new entities none', () => {
  const chapter = { type: 'chapter', id: 'one', order: ['a'] };
  const updates = withBases([
    { entity: { ...chapter, order: ['a', 'b'] } },
    { entity: { type: 'scene', id: 'b', title: 'New' } },
  ], [chapter, { type: 'scene', id: 'a' }]);
  assert.equal(updates[0].base, chapter);
  assert.equal(updates[1].base, undefined);
});
