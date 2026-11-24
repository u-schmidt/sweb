const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/cullUsage.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { usageEntries } = exports_;
const plain = (v) => JSON.parse(JSON.stringify(v));

test('every use of every image becomes one labelled entry, in a stable order', () => {
  const usage = new Map([
    ['bbbbbbbbbbbb', [{ entityId: 'l1', type: 'location', title: 'Leuchtturm', cover: false }]],
    ['aaaaaaaaaaaa', [
      { entityId: 'c1', type: 'character', title: 'Ada', cover: true },
      { entityId: 's1', type: 'scene', title: 'Ankunft', cover: false },
    ]],
  ]);
  const labels = { character: 'Charakter', location: 'Ort', scene: 'Szene' };
  assert.deepEqual(plain(usageEntries(usage, (t) => labels[t])), [
    { hash: 'aaaaaaaaaaaa', label: 'Charakter Ada (Cover)' },
    { hash: 'aaaaaaaaaaaa', label: 'Szene Ankunft' },
    { hash: 'bbbbbbbbbbbb', label: 'Ort Leuchtturm' },
  ]);
  assert.deepEqual(plain(usageEntries(new Map(), (t) => t)), []);
});
