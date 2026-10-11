const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/writingTarget.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { sceneWritingTarget } = exports_;
const scene = { type: 'scene', id: 'scene', title: 'Scene' };
const v1 = { type: 'scene-version', scene: 'scene', id: 'v1', label: 'Original' };
const v2 = { type: 'scene-version', scene: 'scene', id: 'v2', label: 'Revision' };
test('direct writing opens the explicitly selected alternative and preserves scene-scoped identity', () => {
  const result = sceneWritingTarget([{ ...scene, 'selected-version': 'v2' }, v1, v2, { ...v2, scene: 'other' }], 'scene');
  assert.equal(result.entityKey, 'scene::v2');
  assert.equal(result.versionLabel, 'Revision');
  assert.equal(sceneWritingTarget([scene, v1], 'scene').entityKey, 'scene::v1');
});
test('direct writing requires a choice for alternatives and refuses missing or ambiguous identities', () => {
  for (const entities of [[scene, v1, v2], [{ ...scene, 'selected-version': 'missing' }, v1], [scene], [scene, scene, v1], [{ ...scene, 'selected-version': 'v1' }, v1, v1]]) {
    assert.equal(sceneWritingTarget(entities, 'scene'), null);
  }
});
