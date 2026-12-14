const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, dependencies = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText;
  vm.runInNewContext(code, { exports, require: name => {
    assert.ok(name in dependencies, `Unexpected dependency ${name}`);
    return dependencies[name];
  } });
  return exports;
}

function harness(writeOverride, reloadOverride) {
  let index = 0, storyPath = '/story';
  const slots = [], writes = [];
  let entities = [
    { type: 'chapter', id: 'one', title: 'One', order: ['a', 'b'] },
    { type: 'scene', id: 'a', title: 'A', chapter: 'one', event: 'arrival' },
    { type: 'scene', id: 'b', title: 'B', chapter: 'one' },
    { type: 'scene-notes', id: 'a::notes', scene: 'a', title: 'Text' },
  ];
  const react = {
    useState(initial) {
      const at = index++;
      if (!(at in slots)) slots[at] = initial;
      return [slots[at], value => { slots[at] = value; }];
    },
    useRef(initial) {
      const at = index++;
      if (!(at in slots)) slots[at] = { current: initial };
      return slots[at];
    },
  };
  const fields = load('lib/sceneText.ts');
  const { useSceneUnassignment } = load('hooks/useSceneUnassignment.ts', {
    react,
    'react-i18next': { useTranslation: () => ({ t: key => key }) },
    '../lib/manuscriptChapter': load('lib/manuscriptChapter.ts', { './sceneText': fields, './inlineBeats': load('lib/inlineBeats.ts', { './sceneText': fields }) }),
    '../lib/outlineMove': load('lib/outlineMove.ts', { './slugify': load('lib/slugify.ts') }),
    '../lib/metadataSave': load('lib/metadataSave.ts'),
    '../runtime/tauri': { invoke: async (command, args) => {
      assert.equal(command, 'update_entities_batch');
      writes.push(args);
      if (writeOverride) await writeOverride();
      entities = entities.map(e => args.updates.find(u => u.entity.type === e.type && u.entity.id === e.id)?.entity ?? e);
    } },
  });
  return {
    writes,
    render(nextPath = storyPath) {
      storyPath = nextPath; index = 0;
      return useSceneUnassignment(entities, storyPath, reloadOverride ?? (async () => {}));
    },
    editScene(patch) { entities = entities.map(e => e.type === 'scene' && e.id === 'a' ? { ...e, ...patch } : e); },
    scene: () => entities.find(e => e.type === 'scene' && e.id === 'a'),
  };
}

test('remove and undo write only metadata and preserve edits made after removal', async () => {
  const h = harness();
  await h.render().removeScene('a', 'one');
  assert.equal(h.scene().chapter, undefined);
  assert.equal(h.render().pendingUndo.beforeId, 'b');
  h.editScene({ title: 'Revised title' });
  await h.render().undoRemoval();
  assert.equal(h.scene().chapter, 'one');
  assert.equal(h.scene().title, 'Revised title');
  assert.equal(h.scene().event, 'arrival');
  assert.equal(h.render().pendingUndo, null);
  assert.equal(h.writes.length, 2);
  assert.ok(h.writes.every(w => w.updates.every(u => !('body' in u) && u.entity.type !== 'scene-notes')));
});

test('each batch entry carries the entity it was planned from', async () => {
  const h = harness();
  const before = h.scene();
  await h.render().removeScene('a', 'one');
  const [write] = h.writes;
  assert.ok(write.updates.every(u => u.base && u.base.type === u.entity.type && u.base.id === u.entity.id));
  assert.equal(write.updates.find(u => u.entity.id === 'a').base, before);
});

test('closing the notice drops the undo offer without writing anything', async () => {
  const h = harness();
  await h.render().removeScene('a', 'one');
  h.render().dismiss();
  assert.equal(h.render().pendingUndo, null);
  assert.equal(h.scene().chapter, undefined);
  assert.equal(h.writes.length, 1);
});

test('failed batch has no success notice and leaves assignment intact', async () => {
  const h = harness(async () => { throw Error('write failed'); });
  await h.render().removeScene('a', 'one');
  assert.equal(h.scene().chapter, 'one');
  assert.equal(h.render().pendingUndo, null);
  assert.match(h.render().error, /write failed/);
  assert.equal(h.render().busy, false);
});

test('acknowledged removal keeps undo available even if reload fails', async () => {
  const h = harness(undefined, async () => { throw Error('reload failed'); });
  await h.render().removeScene('a', 'one');
  assert.equal(h.scene().chapter, undefined);
  assert.ok(h.render().pendingUndo);
  assert.match(h.render().error, /reload failed/);
});

test('undo refuses to overwrite later assignment and never crosses story paths', async () => {
  const h = harness();
  await h.render().removeScene('a', 'one');
  assert.equal(h.render('/other-story').pendingUndo, null);
  await h.render().undoRemoval();
  assert.equal(h.writes.length, 1);
  h.editScene({ chapter: 'two' });
  await h.render('/story').undoRemoval();
  assert.equal(h.writes.length, 1);
  assert.equal(h.scene().chapter, 'two');
  assert.match(h.render().error, /writing\.undoReassigned/);
});

test('double activation sends only one pending batch', async () => {
  let finish;
  const h = harness(() => new Promise(resolve => { finish = resolve; }));
  const hook = h.render();
  const first = hook.removeScene('a', 'one');
  await hook.removeScene('a', 'one');
  assert.equal(h.writes.length, 1);
  finish(); await first;
  assert.equal(h.render().busy, false);
});
