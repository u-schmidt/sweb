const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, deps = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText, { exports, require: key => deps[key] });
  return exports;
}
const sceneVersion = load('sceneVersion.ts');
const { splitMarkers, isSplitMarker } = load('sceneSplit.ts', { './sceneVersion': sceneVersion });
const { splitSceneId } = load('outlineMove.ts', { './slugify': load('slugify.ts') });

test('dash-only lines are split markers, with or without spaces', () => {
  assert.ok(isSplitMarker('---'));
  assert.ok(isSplitMarker('--- '));
  assert.ok(isSplitMarker('  -----'));
  assert.ok(!isSplitMarker('--'));
  assert.ok(!isSplitMarker('--- Ende'));
  assert.ok(!isSplitMarker('* * *'));
});

test('markers report their line and the words of the following section, up to the first ## heading', () => {
  const prose = 'Eins zwei drei.\n\n--- \n\nVier fünf.\n\n---\n\nSechs.\n\n## Rejected Part\n\n---\n\nweg';
  const markers = JSON.parse(JSON.stringify(splitMarkers(prose)));
  assert.deepEqual(markers, [
    { index: 0, line: 2, wordsAfter: 2 },
    { index: 1, line: 6, wordsAfter: 1 },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(splitMarkers('Kein Marker hier.'))), []);
});

test('a split-off scene is named like a renamed one and never reuses an id', () => {
  assert.equal(splitSceneId('scene-zeit-ohne-wind', 'Die Garage', ['scene-zeit-ohne-wind']), 'scene-die-garage');
  assert.equal(splitSceneId('scene-a', 'A', ['scene-a']), 'scene-a-2');
  assert.equal(splitSceneId('abend', 'Nacht', []), 'nacht');
});
