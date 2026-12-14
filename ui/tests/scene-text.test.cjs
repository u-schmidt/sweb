const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const load = (file, deps = {}, globals = {}) => {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText, { exports, require: key => deps[key], ...globals });
  return exports;
};
const { parseScenePart, withSceneTextIds, draftTexts, needsMigration, hasBeats, hiddenLead } = load('sceneText.ts');
const { EditorDraftStore } = load('draftStore.ts', { './editorDraft': load('editorDraft.ts') }, { setTimeout: () => 0, clearTimeout: () => {} });
const plain = value => JSON.parse(JSON.stringify(value));

const story = {
  entities: [{ type: 'scene', id: 'a', title: 'Arrival', summary: 'Short' }, { type: 'scene', id: 'b', title: 'Evening' }, { type: 'scene-beats', scene: 'a' }],
  bodies: { a: 'Text', b: '', 'a::beats': '1. go' }, revisions: { a: 'ra', b: 'rb', 'a::beats': 'rbeats' },
};

test('beats and notes get their key as id and the title of their scene', () => {
  assert.deepEqual(plain(withSceneTextIds(story).entities[2]), { type: 'scene-beats', scene: 'a', id: 'a::beats', title: 'Arrival' });
});

test('only keys of a scene part are taken apart', () => {
  assert.deepEqual(plain(parseScenePart('a::notes')), { sceneId: 'a', part: 'notes' });
  assert.deepEqual(plain(parseScenePart('a::summary')), { sceneId: 'a', part: 'summary' });
  for (const key of ['a', 'a::v1', '::notes', 'notes']) assert.equal(parseScenePart(key), null);
});

test('every scene can have drafts for beats and notes without a file and for its summary', () => {
  const texts = draftTexts(story);
  assert.deepEqual([texts.bodies['a::beats'], texts.revisions['a::beats']], ['1. go', 'rbeats']);
  assert.deepEqual([texts.bodies['a::notes'], texts.revisions['a::notes']], ['', '']);
  assert.deepEqual([texts.bodies['a::summary'], texts.bodies['b::summary']], ['Short', '']);
  const old = { ...story, entities: [...story.entities, { type: 'scene-version', id: 'v1', scene: 'a' }] };
  assert.equal(needsMigration(story.entities), false);
  assert.equal(needsMigration(old.entities), true);
  assert.equal('a::notes' in draftTexts(old).bodies, false);
});

test('unsaved notes of a scene without a notes file are found again, and discarding removes them', () => {
  const saved = new Map();
  const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) };
  new EditorDraftStore({ storage }).open('/story', 'b::notes', '', '').edit('remember');
  const store = new EditorDraftStore({ storage });
  const texts = draftTexts(story);
  store.restoreStory('/story', texts.bodies, texts.revisions);
  assert.deepEqual(plain(store.unsaved('/story').map(({ entityKey, snapshot }) => [entityKey, snapshot.body])), [['b::notes', 'remember']]);
  store.discard('/story', 'b::notes');
  assert.equal(store.unsaved('/story').length, 0);
  assert.equal(saved.size, 0);
  assert.equal(store.open('/story', 'b::notes', '', '').snapshot().body, '');
});

test('an empty number is no beat, and only a leading line break is layout', () => {
  assert.equal(hasBeats('1. \n'), false);
  assert.equal(hasBeats('1. \n2. arrive'), true);
  assert.deepEqual([hiddenLead('\ntext'), hiddenLead('\r\ntext'), hiddenLead('text')], ['\n', '\r\n', '']);
});
