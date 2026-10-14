const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/outlineMove.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { planSceneMove, planChapterMove, uniqueId } = exports_;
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
