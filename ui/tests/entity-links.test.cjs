const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/entityLinks.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { entityLinkGroups } = exports_;

const e = (type, id, title = id) => ({ type, id, title });
const entities = [
  e('character', 'ada', 'Ada'), e('character', 'leon', 'Leon'),
  e('scene', 's1', 'Ein Gespräch'), e('scene', 's2', 'Die Werkstatt'), e('scene', 's3', 'Am Kai'),
  e('location', 'camp', 'Werkstatt'), e('location', 'island', 'Insel'),
  e('event', 'ev', 'Fährfahrt'), e('chapter', 'ch1', 'Kapitel 1'),
];
const edges = [
  { from: 's1', to: 'ada', kind: 'focus' }, { from: 's1', to: 'ada', kind: 'present' },
  { from: 's2', to: 'ada', kind: 'present' }, { from: 's3', to: 'ada', kind: 'focus' },
  { from: 's2', to: 'camp', kind: 'located' }, { from: 's2', to: 'ev', kind: 'marks' },
  { from: 's2', to: 'ch1', kind: 'in_chapter' }, { from: 'ch1', to: 's2', kind: 'orders' },
  { from: 's2', to: 's1', kind: 'timeline_after' },
  { from: 'camp', to: 'island', kind: 'child_of' },
  { from: 'ada', to: 'leon', kind: 'relationship', label: 'Freund von', reverse_label: 'Freund von' },
  { from: 'leon', to: 'ada', kind: 'relationship', label: 'Bruder von', reverse_label: 'Schwester von' },
];
const view = (groups) => JSON.parse(JSON.stringify(groups.map((g) => [g.key, g.items.map((i) => i.note ? `${i.entity.id} (${i.note})` : i.entity.id)])));

test('a character lists relationships and its scenes in timeline order, focus scenes once', () => {
  assert.deepEqual(view(entityLinkGroups('ada', entities, edges, ['s3', 's1', 's2'])), [
    ['relationships', ['leon (Freund von)', 'leon (Schwester von)']],
    ['scenesAsFocus', ['s3', 's1']],
    ['scenesAsPresent', ['s2']],
  ]);
});

test('relationships seen from the other side use the reverse label', () => {
  assert.deepEqual(view(entityLinkGroups('leon', entities, edges)), [['relationships', ['ada (Freund von)', 'ada (Bruder von)']]]);
  const owners = JSON.parse(JSON.stringify(entityLinkGroups('leon', entities, edges)[0].items.map((i) => i.relation)));
  assert.deepEqual(owners, [{ ownerId: 'ada', target: 'leon' }, { ownerId: 'leon', target: 'ada' }]);
});

test('a scene lists its event, place, chapter, people and neighbours; groups can be skipped', () => {
  assert.deepEqual(view(entityLinkGroups('s2', entities, edges)), [
    ['event', ['ev']], ['present', ['ada']], ['location', ['camp']], ['chapter', ['ch1']], ['before', ['s1']],
  ]);
  assert.deepEqual(view(entityLinkGroups('s2', entities, edges, [], ['present', 'location'])), [
    ['event', ['ev']], ['chapter', ['ch1']], ['before', ['s1']],
  ]);
  assert.deepEqual(view(entityLinkGroups('s1', entities, edges)), [['focus', ['ada']], ['after', ['s2']]]);
});

test('places, events and chapters list what points at them, without duplicates', () => {
  assert.deepEqual(view(entityLinkGroups('camp', entities, edges)), [['scenesHere', ['s2']], ['parentLocation', ['island']]]);
  assert.deepEqual(view(entityLinkGroups('island', entities, edges)), [['childLocations', ['camp']]]);
  assert.deepEqual(view(entityLinkGroups('ev', entities, edges)), [['scenesOfEvent', ['s2']]]);
  assert.deepEqual(view(entityLinkGroups('ch1', entities, edges)), [['scenesInChapter', ['s2']]]);
});

test('derived links: a character\'s places, the people met and events, counted per shared scene', () => {
  const { derivedLinkGroups } = exports_;
  const more = [
    ...edges,
    { from: 's1', to: 'camp', kind: 'located' }, { from: 's1', to: 'leon', kind: 'present' },
    { from: 's2', to: 'leon', kind: 'present' }, { from: 's3', to: 'island', kind: 'located' },
  ];
  const counted = (groups) => JSON.parse(JSON.stringify(groups.map((g) => [g.key, g.items.map((i) => `${i.entity.id} ${i.count}`)])));
  assert.deepEqual(counted(derivedLinkGroups('ada', entities, more)), [
    ['visitedPlaces', ['camp 2', 'island 1']],
    ['met', ['leon 2']],
    ['events', ['ev 1']],
  ]);
  assert.deepEqual(counted(derivedLinkGroups('camp', entities, more)), [
    ['charactersHere', ['ada 2', 'leon 2']],
    ['eventsHere', ['ev 1']],
  ]);
  assert.deepEqual(counted(derivedLinkGroups('ev', entities, more)), [
    ['charactersInEvent', ['ada 1', 'leon 1']],
    ['placesOfEvent', ['camp 1']],
  ]);
  assert.deepEqual(counted(derivedLinkGroups('s1', entities, more)), []);
});
