const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, dependencies = {}) {
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, '../src/lib', file), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  });
  vm.runInNewContext(outputText, { exports, require: (id) => dependencies[id] });
  return exports;
}

const textSearch = load('textSearch.ts');
const { buildFuseIndex, searchRecords } = load('searchIndex.ts', {
  'fuse.js': require('fuse.js'),
  './textSearch': textSearch,
});

test('completing a search word keeps literal prose hits even when fuzzy results fill the limit', () => {
  const prose = 'Am frühen Morgen stand ihre Mutter am Fenster und sah hinaus. Ihre Mutter winkte.';
  const sceneVersion = { id: 'river::v1', type: 'scene-version', title: 'Am Fluss', body: prose, prose };
  const records = [sceneVersion, ...Array.from({ length: 30 }, (_, index) => ({
    id: `note-${index}`,
    type: 'document',
    title: 'Mtxter',
    body: '',
  }))];
  const fuse = buildFuseIndex(records);
  assert.equal(fuse.search('Mutte', { limit: 30 })[0].item, sceneVersion);
  assert.ok(fuse.search('Mutter', { limit: 30 }).every(({ item }) => item !== sceneVersion));

  for (const query of ['Mutte', 'Mutter']) {
    const results = searchRecords(records, fuse, query, 30);
    assert.equal(results[0].item, sceneVersion);
    assert.equal(results.filter(({ item }) => item === sceneVersion).length, 1);
    assert.ok(results.length <= 30);
    assert.equal(textSearch.findTextMatches(results[0].item.prose, query).length, 2);
  }
});
