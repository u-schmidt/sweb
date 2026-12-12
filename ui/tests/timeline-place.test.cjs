const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/timelinePlace.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_, require: () => ({}) });
const { planScenePlace, scenePlace } = exports_;

const event = (id, after) => ({ type: 'event', id, title: id, 'timeline-after': after });
const scene = (id, after, inEvent) => ({ type: 'scene', id, title: id, 'timeline-after': after, event: inEvent });
// The axis in the given order, each event with its scenes, the rest unplaced.
const timeline = (entities, axis, inEvents = {}) => [
  ...axis.map(id => entities.find(e => e.id === id && e.type !== 'chapter').type === 'event'
    ? { type: 'event', id, scenes: (inEvents[id] ?? []).map(s => ({ id: s })) }
    : { type: 'standalone_scene', id }),
  { type: 'unassigned_bucket', scenes: entities.filter(e => e.type === 'scene' && !e.event && !e['timeline-after']).map(({ id }) => ({ id })) },
];
const plan = (entities, items, id, after) => {
  const updates = planScenePlace(entities.find(e => e.id === id), entities, items, after);
  return updates && Object.fromEntries(updates.map(({ entity }) => [entity.id, entity['timeline-after'] ?? null]));
};
const place = (entities, items, id) => {
  const { options, value } = scenePlace(entities.find(e => e.id === id), entities, items);
  return [Array.from(options, o => o.id), value];
};

test('a scene without an event stands among events and placed scenes', () => {
  const entities = [{ type: 'chapter', id: 'e1', title: 'same id' }, event('e1'), event('e2', 'e1'), scene('s', 'e2'), scene('new'), scene('other')];
  const items = timeline(entities, ['e1', 'e2', 's']);
  assert.deepEqual(place(entities, items, 's'), [['e1', 'e2'], 'e2']);
  assert.deepEqual(place(entities, items, 'new'), [['e1', 'e2', 's'], '']);
  assert.deepEqual(plan(entities, items, 'new', 'e1'), { new: 'e1', e2: 'new' });
  assert.deepEqual(plan(entities, items, 's', 'e1'), { s: 'e1', e2: 's' });
  assert.equal(plan(entities, items, 's', 'e2'), null);
  assert.equal(plan(entities, items, 's', 'other'), null);
});

test('moving a scene closes the gap it leaves', () => {
  const entities = [event('e1'), scene('a', 'e1'), scene('b', 'a'), scene('c', 'b')];
  const items = timeline(entities, ['e1', 'a', 'b', 'c']);
  assert.deepEqual(plan(entities, items, 'a', 'b'), { a: 'b', b: 'e1', c: 'a' });
  assert.deepEqual(plan(entities, items, 'a', 'c'), { a: 'c', b: 'e1' });
  assert.deepEqual(plan(entities, items, 'b', ''), { b: null, c: 'a' });
});

test('after a scene of an event means after that event, without touching its scenes', () => {
  const entities = [event('e1'), scene('in1', undefined, 'e1'), scene('in2', 'in1', 'e1'), scene('next', 'in1'), scene('new')];
  const items = timeline(entities, ['e1', 'next'], { e1: ['in1', 'in2'] });
  assert.deepEqual(place(entities, items, 'next'), [['e1'], 'e1']);
  assert.deepEqual(plan(entities, items, 'new', 'e1'), { new: 'in1', next: 'new' });
});

test('a scene in an event is ordered among its scenes only', () => {
  const entities = [event('e1'), scene('a', undefined, 'e1'), scene('b', 'a', 'e1'), scene('c', 'b', 'e1'), scene('out', 'e1')];
  const items = timeline(entities, ['e1', 'out'], { e1: ['a', 'b', 'c'] });
  assert.deepEqual(place(entities, items, 'b'), [['a', 'c'], 'a']);
  assert.deepEqual(plan(entities, items, 'c', 'a'), { c: 'a', b: 'c' });
  assert.deepEqual(plan(entities, items, 'a', 'c'), { a: 'c', b: null });
  assert.deepEqual(plan(entities, items, 'c', ''), { c: null, a: 'c' });
  assert.equal(plan(entities, items, 'a', ''), null);
});

test('the first scene of an event can be picked while no order is set yet', () => {
  const entities = [event('e1'), scene('a', undefined, 'e1'), scene('b', undefined, 'e1'), scene('c', 'b', 'e1')];
  const items = timeline(entities, ['e1'], { e1: ['a', 'b', 'c'] });
  assert.deepEqual(plan(entities, items, 'b', ''), { b: null, a: 'b' });
});
