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
const { buildFuseIndex, buildSearchRecords, searchRecords } = load('searchIndex.ts', {
  'fuse.js': require('fuse.js'),
  './textSearch': textSearch,
  './entityMeta': { ENTITY_TYPE_META: { scene: { view: 'scenes' } } },
});

test('completing a search word keeps literal prose hits even when fuzzy results fill the limit', () => {
  const prose = 'Am frühen Morgen stand ihre Mutter am Fenster und sah hinaus. Ihre Mutter winkte.';
  const scene = { id: 'river', type: 'scene', title: 'Am Fluss', body: prose, prose };
  const records = [scene, ...Array.from({ length: 30 }, (_, index) => ({
    id: `note-${index}`,
    type: 'document',
    title: 'Mtxter',
    body: '',
  }))];
  const fuse = buildFuseIndex(records);
  assert.equal(fuse.search('Mutte', { limit: 30 })[0].item, scene);
  assert.ok(fuse.search('Mutter', { limit: 30 }).every(({ item }) => item !== scene));

  for (const query of ['Mutte', 'Mutter']) {
    const results = searchRecords(records, fuse, query, 30);
    assert.equal(results[0].item, scene);
    assert.equal(results.filter(({ item }) => item === scene).length, 1);
    assert.ok(results.length <= 30);
    assert.equal(textSearch.findTextMatches(results[0].item.prose, query).length, 2);
  }
});

test('a scene is found by its text and its summary, its notes open on their own', () => {
  const entities = [
    { type: 'story', id: 'story', title: 'Story' },
    { type: 'scene', id: 'river', title: 'By the river', summary: 'They meet again' },
    { type: 'scene-notes', id: 'river::notes', title: 'By the river', scene: 'river' },
  ];
  const [scene, notes, ...rest] = buildSearchRecords(entities, { river: 'Water.', 'river::notes': 'Check the tide.' });
  assert.equal(rest.length, 0);
  assert.equal(scene.body, 'They meet again\n\nWater.');
  assert.equal(scene.prose, 'Water.');
  assert.deepEqual([scene.navMode, scene.navTarget], ['list', 'scenes']);
  assert.deepEqual([notes.id, notes.body, notes.prose, notes.navMode, notes.navTarget], ['river::notes', 'Check the tide.', undefined, 'editor', 'river::notes']);
});
