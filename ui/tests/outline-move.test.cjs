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
const slugModule = load('slugify.ts');
const exports_ = load('outlineMove.ts', { './slugify': slugModule });
const { planSceneMove, planSceneUnassignment, planChapterMove, planChapterSplit, sceneStepTarget, uniqueId, renamedSceneId } = exports_;
const plain = (value) => JSON.parse(JSON.stringify(value));
const scene = (id, chapter) => ({ type: 'scene', id, title: id, chapter });
const chapter = (id, order) => ({ chapter: { type: 'chapter', id, title: id, order }, sceneIds: order });
const scenes = [scene('a', 'one'), scene('b', 'one'), scene('c', 'two'), scene('loose')];
const chapters = () => [chapter('one', ['a', 'b']), chapter('two', ['c'])];
const orders = (updates) => Object.fromEntries(plain(updates).filter(u => u.entity.type === 'chapter').map(u => [u.entity.id, u.entity.order]));

test('reordering inside a chapter writes only that chapter', () => {
  const updates = planSceneMove(chapters(), scenes, 'b', 'one', 'a');
  assert.deepEqual(orders(updates), { one: ['b', 'a'] });
  assert.equal(updates.length, 1);
});
test('moving to another chapter updates both orders and the scene assignment', () => {
  const updates = planSceneMove(chapters(), scenes, 'a', 'two', 'c');
  assert.deepEqual(orders(updates), { one: ['b'], two: ['a', 'c'] });
  assert.deepEqual(plain(updates.find(u => u.entity.type === 'scene').entity), { type: 'scene', id: 'a', title: 'a', chapter: 'two' });
});
test('a scene without chapter is appended and assigned', () => {
  const updates = planSceneMove(chapters(), scenes, 'loose', 'two', null);
  assert.deepEqual(orders(updates), { two: ['c', 'loose'] });
  assert.equal(updates.find(u => u.entity.type === 'scene').entity.chapter, 'two');
});
test('drops that change nothing, or name unknown targets, plan no write', () => {
  assert.equal(planSceneMove(chapters(), scenes, 'a', 'one', 'b'), null);
  assert.equal(planSceneMove(chapters(), scenes, 'b', 'one', null), null);
  assert.equal(planSceneMove(chapters(), scenes, 'a', 'one', 'a'), null);
  assert.equal(planSceneMove(chapters(), scenes, 'a', 'missing', null), null);
  assert.equal(planSceneMove(chapters(), scenes, 'missing', 'one', null), null);
});
test('a scene listed only by its chapter field gets a normalized order on move', () => {
  const updates = planSceneMove([{ chapter: { type: 'chapter', id: 'one', title: 'one', order: ['a'] }, sceneIds: ['a', 'b'] }], scenes, 'b', 'one', 'a');
  assert.deepEqual(orders(updates), { one: ['b', 'a'] });
});
test('unassigning preserves scene metadata and chapter chain while clearing both membership fields', () => {
  const original = { ...scene('a', 'one'), event: 'arrival', after: 'earlier', 'timeline-after': 'event-1', 'selected-version': 'v2', tags: ['keep'] };
  const input = [{ ...chapter('one', ['a', 'b']), chapter: { ...chapter('one', ['a', 'b']).chapter, after: 'prologue' } }, chapter('two', ['c'])];
  const updates = planSceneUnassignment(input, [original], 'a');
  assert.deepEqual(orders(updates), { one: ['b'] });
  assert.equal(updates[0].entity.after, 'prologue');
  assert.deepEqual(plain(updates[1].entity), plain({ ...original, chapter: undefined }));
  assert.equal(original.chapter, 'one');
  assert.deepEqual(input[0].sceneIds, ['a', 'b']);
});
test('unassignment clears order-only, chapter-only and duplicate membership, even the last scene', () => {
  const input = [chapter('one', ['a', 'a']), chapter('two', ['c', 'a'])];
  assert.deepEqual(orders(planSceneUnassignment(input, [scene('a')], 'a')), { one: [], two: ['c'] });
  const fallback = [{ chapter: chapter('one', []).chapter, sceneIds: ['a', 'b'] }];
  assert.deepEqual(orders(planSceneUnassignment(fallback, scenes, 'a')), { one: ['b'] });
  assert.deepEqual(plain(planSceneUnassignment([], [scene('a', 'missing')], 'a')), [{ entity: { type: 'scene', id: 'a', title: 'a' } }]);
  assert.equal(planSceneUnassignment(chapters(), scenes, 'loose'), null);
  assert.equal(planSceneUnassignment(chapters(), scenes, 'missing'), null);
});
test('undo restores the former position using current metadata and scene order', () => {
  const removal = planSceneUnassignment(chapters(), scenes, 'a');
  const currentScenes = scenes.map(s => removal.find(u => u.entity.type === 'scene' && u.entity.id === s.id)?.entity ?? s);
  currentScenes[0] = { ...currentScenes[0], title: 'Edited title' };
  const updates = planSceneMove([chapter('one', ['new', 'b']), chapter('two', ['c'])], currentScenes, 'a', 'one', 'b');
  assert.deepEqual(orders(updates), { one: ['new', 'a', 'b'] });
  assert.equal(updates.find(u => u.entity.type === 'scene').entity.title, 'Edited title');
});
test('new ids avoid every existing id', () => {
  assert.equal(uniqueId('szene', ['other']), 'szene');
  assert.equal(uniqueId('szene', ['szene', 'szene-2']), 'szene-3');
});

const chain = () => [
  { type: 'chapter', id: 'a', title: 'A' },
  { type: 'chapter', id: 'b', title: 'B', after: 'a' },
  { type: 'chapter', id: 'c', title: 'C', after: 'b' },
];
const afters = (updates) => Object.fromEntries(plain(updates).map(u => [u.entity.id, u.entity.after ?? null]));

test('moving a chapter rewrites only the links that change', () => {
  assert.deepEqual(afters(planChapterMove(chain(), 'c', 'a')), { c: null, a: 'c' });
  assert.deepEqual(afters(planChapterMove(chain(), 'a', null)), { b: null, a: 'c' });
  assert.deepEqual(afters(planChapterMove(chain(), 'b', 'a')), { b: null, a: 'b', c: 'a' });
});
test('chapter drops that change nothing plan no write', () => {
  assert.equal(planChapterMove(chain(), 'b', 'c'), null);
  assert.equal(planChapterMove(chain(), 'c', null), null);
  assert.equal(planChapterMove(chain(), 'b', 'b'), null);
  assert.equal(planChapterMove(chain(), 'x', 'a'), null);
});

test('a renamed scene id follows the title and keeps the scene- prefix of older scenes', () => {
  assert.equal(renamedSceneId('scene-zeit-ohne-wind', 'Die Garage', ['scene-zeit-ohne-wind']), 'scene-die-garage');
  assert.equal(renamedSceneId('morgenrunde', 'Abendrunde', []), 'abendrunde');
  // Same slug: the id stays, only the title changes.
  assert.equal(renamedSceneId('scene-hofalltag', 'Hofalltag!', ['scene-hofalltag']), 'scene-hofalltag');
  // Taken ids get a suffix; the scene's own id never counts as taken.
  assert.equal(renamedSceneId('scene-a', 'B', ['scene-a', 'scene-b']), 'scene-b-2');
  assert.equal(renamedSceneId('scene-b-2', 'B', ['scene-b', 'scene-b-2']), 'scene-b-2');
});

test('slugs spell out umlauts instead of dropping them, also in decomposed input', () => {
  assert.equal(slugModule.slugify('Die Gruppe wird größer'), 'die-gruppe-wird-groesser');
  assert.equal(slugModule.slugify('Café Übersee'), 'cafe-uebersee');
  assert.equal(slugModule.slugify('gro\u0308\u00dfer'), 'groesser');
});

test('a step up or down stays in reading order and crosses chapter borders', () => {
  const three = () => [chapter('one', ['a', 'b', 'd']), chapter('empty', []), chapter('two', ['c'])];
  const step = (id, direction, list = three()) => {
    const target = sceneStepTarget(list, id, direction);
    return target && orders(planSceneMove(list, [...scenes, scene('d', 'one')], id, target.chapterId, target.beforeSceneId));
  };
  assert.deepEqual(step('b', 'up'), { one: ['b', 'a', 'd'] });
  assert.deepEqual(step('a', 'down'), { one: ['b', 'a', 'd'] });
  assert.deepEqual(step('b', 'down'), { one: ['a', 'd', 'b'] });
  assert.deepEqual(step('d', 'down'), { one: ['a', 'b'], empty: ['d'] });
  assert.deepEqual(step('b', 'down', chapters()), { one: ['a'], two: ['b', 'c'] });
  assert.deepEqual(step('c', 'up', chapters()), { one: ['a', 'b', 'c'], two: [] });
  assert.equal(step('a', 'up'), null);
  assert.equal(step('c', 'down'), null);
  assert.equal(step('loose', 'up'), null);
});

test('a new chapter takes the scene and everything after it', () => {
  const list = [chapter('one', ['a', 'b', 'd']), chapter('two', ['c'])];
  const updates = planChapterSplit(list, [...scenes, scene('d', 'one')], 'b', { id: 'new', title: 'New', story: 'story' });
  assert.deepEqual(orders(updates), { new: ['b', 'd'], one: ['a'] });
  assert.equal(updates[0].entity.after, 'one');
  assert.deepEqual(plain(updates).filter(u => u.entity.type === 'scene').map(u => [u.entity.id, u.entity.chapter]), [['b', 'new'], ['d', 'new']]);
  assert.equal(planChapterSplit(list, scenes, 'a', { id: 'new', title: 'New', story: 'story' }), null);
  assert.equal(planChapterSplit(list, scenes, 'loose', { id: 'new', title: 'New', story: 'story' }), null);
});
