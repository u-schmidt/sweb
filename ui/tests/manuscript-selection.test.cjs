const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exported = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/manuscriptSelection.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exported });
const { manuscriptSelection } = exported;
const scene = { type: 'scene', id: 'scene' };
const v1 = { type: 'scene-version', scene: 'scene', id: 'v1', label: 'First', status: 'draft' };
const v2 = { ...v1, id: 'v2', label: 'Second' };
test('manuscript selection is independent of progress and excludes versions from other scenes', () => {
  const result = manuscriptSelection({ ...scene, 'selected-version': 'v2' }, [v1, v2, { ...v2, scene: 'other' }]);
  assert.equal(result.issue, false);
  assert.equal(result.versionId, 'v2');
  assert.equal(result.label, 'Manuskript-Version: Second');
});
test('single-version fallback is explicit, while alternatives need a selection', () => {
  assert.equal(manuscriptSelection(scene, [v1]).versionId, 'v1');
  assert.match(manuscriptSelection(scene, [v1]).label, /automatisch/);
  assert.equal(manuscriptSelection(scene, [v1, v2]).issue, true);
  assert.equal(manuscriptSelection(scene, [v1, v2]).versionId, null);
});
test('missing or duplicate explicit selections never look valid, even with one fallback', () => {
  for (const versions of [[], [v1], [v2, v2]]) {
    assert.equal(manuscriptSelection({ ...scene, 'selected-version': 'v2' }, versions).issue, true);
  }
  assert.equal(manuscriptSelection(scene, []).issue, true);
});
