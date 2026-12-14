const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const load = (file, deps = {}) => {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText, { exports, require: key => deps[key] });
  return exports;
};
const { isOutlineText, openSideTexts } = load('deskEntry.ts', { './editorEntity': load('editorEntity.ts') });
const entities = [
  { type: 'scene', id: 's', title: 'Scene' },
  { type: 'scene-notes', id: 's::notes', scene: 's', title: 'Scene' },
  { type: 'chapter', id: 'one', title: 'One' },
  { type: 'character', id: 'ada', title: 'Ada' },
  { type: 'location', id: 'harbour', title: 'Harbour' },
];

test('only scene texts and chapters belong to the outline', () => {
  assert.deepEqual(['s', 'one', 'ada', 'harbour', 'gone', 's::notes'].map(id => isOutlineText(entities, id)),
    [true, true, false, false, false, false]);
});

test('the sidebar lists other open texts in order and leaves out deleted entries', () => {
  const listed = openSideTexts(entities, ['harbour', 's', 'one', 'gone', 'ada']);
  assert.deepEqual(JSON.parse(JSON.stringify(listed)), [{ id: 'harbour', title: 'Harbour' }, { id: 'ada', title: 'Ada' }]);
});
