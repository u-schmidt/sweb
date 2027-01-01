const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const source = path.join(__dirname, '../src');

function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  const compiled = ts.transpileModule(fs.readFileSync(path.join(source, file), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText;
  vm.runInNewContext(compiled, {
    exports, require: name => {
      if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    }, ...globals,
  });
  return exports;
}
const identity = load('lib/editorDraft.ts');
const resolution = load('lib/editorEntity.ts');
const sceneText = load('lib/sceneText.ts');
const inlineBeats = load('lib/inlineBeats.ts', { './sceneText': sceneText });
const beatDependencies = {
  './ReadAloud': { ReadAloudButton: 'ReadAloudButton' }, './Pronunciation': { PronunciationForm: 'PronunciationForm' }, '../lib/readAloud': { useReadAloudEnabled: () => true }, '../lib/pronunciation': { wordAt: () => '' }, './ReadingProse': { default: 'ReadingProse' }, '../lib/speech': load('lib/speech.ts', { './inlineBeats': inlineBeats }),
  '../lib/inlineBeats': inlineBeats, '../lib/beatLines': { PLAIN_BEATS: {} }, '../lib/characterColors': { useCharacterColors: () => new Map() },
  '../lib/sceneNeighbours': { sceneNeighbours: () => ({}) }, '../lib/sceneSplit': load('lib/sceneSplit.ts', { './sceneText': sceneText, './inlineBeats': inlineBeats }),
  './RemarksTab': { default: 'RemarksTab', useRemarks: () => [] },
  './SceneFlowTab': { default: 'SceneFlowTab', createCursorPlace: () => ({ get: () => 0, set: () => {}, subscribe: () => () => {} }) },
  '@codemirror/state': require('@codemirror/state'),
  '../hooks/usePassageMoves': { usePassageMoves: () => ({ busy: false, notice: null, marked: null, move() {}, tell() {}, dismiss() {} }) },
};
const browser = { window: { localStorage: { getItem: () => null, setItem: () => {} } }, requestAnimationFrame: () => 0 };
const draftModule = load('lib/draftStore.ts', { './editorDraft': identity }, { setTimeout, clearTimeout });

// Controlled hook/timer harness executes the actual EditorView and its keyed child.
// Save requests are recorded at the IPC boundary; no real story is touched.
function editorHarness(invokeOverride) {
  let active, index, effects, component, props, tree;
  const timers = new Map(), writes = [], saved = [], tabRequests = [];
  let nextTimer = 0;
  const equal = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    useCallback(fn, deps) { return react.useMemo(() => fn, deps); },
    useState(initial) {
      const owner = active, i = index++;
      if (!owner.slots[i]) owner.slots[i] = { value: typeof initial === 'function' ? initial() : initial };
      return [owner.slots[i].value, value => {
        owner.slots[i].value = typeof value === 'function' ? value(owner.slots[i].value) : value;
      }];
    },
    useRef(initial) {
      const i = index++;
      if (!active.slots[i]) active.slots[i] = { value: { current: initial } };
      return active.slots[i].value;
    },
    useMemo(fn, deps) {
      const i = index++;
      if (!active.slots[i] || !equal(active.slots[i].deps, deps)) active.slots[i] = { deps, value: fn() };
      return active.slots[i].value;
    },
    useEffect(fn, deps) {
      const owner = active, i = index++;
      if (!owner.slots[i] || !equal(owner.slots[i].deps, deps)) effects.push(() => {
        owner.slots[i]?.cleanup?.(); owner.slots[i] = { deps, cleanup: fn() };
      });
    },
  };
  const jsx = (type, props, key) => ({ type, props, key });
  const store = new draftModule.EditorDraftStore({
    schedule(fn) { const id = ++nextTimer; timers.set(id, fn); return id; },
    cancel(id) { timers.delete(id); },
  });
  const ipc = { invoke: (command, args) => {
      assert.equal(command, 'update_entity_body');
      writes.push(args); return Promise.resolve(invokeOverride ? invokeOverride(args) : '123').then(result => typeof result === 'string' ? { modified_at: result, revision: 'saved:' + args.body } : result);
    } };
  const entityDraft = load('hooks/useEntityDraft.ts', { react, '../runtime/tauri': ipc, '../lib/draftStore': { editorDraftStore: store } });
  const dependencies = {
    ...beatDependencies,
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-i18next': { useTranslation: () => ({ t: key => key, i18n: { resolvedLanguage: 'de' } }) },
    '../runtime/tauri': ipc,
    '../hooks/useSceneTexts': load('hooks/useSceneTexts.ts', { '../runtime/tauri': ipc, '../lib/sceneText': sceneText, './useEntityDraft': entityDraft }),
    '../lib/draftStore': { ...draftModule, editorDraftStore: store },
    '../lib/editorDraft': identity, '../lib/commandError': load('lib/commandError.ts'), '../lib/editorEntity': resolution,
    '../lib/sceneText': sceneText, '../lib/markdown': { renderMarkdown: body => body },
    './SceneContextRail': { useSceneContextRailTabs: () => [] },
    '../lib/sidePanel': { usePublishSidePanelTabs: () => {}, requestSidePanelTab: id => tabRequests.push(id) }, './SceneFieldTab': { default: 'SceneFieldTab' }, './EntityOverview': { default: 'EntityOverview' }, './ChapterReading': { default: 'ChapterReading' }, '../lib/editorMode': { storedEditorMode: () => 'edit', storeEditorMode: () => {} }, '../lib/outlineMove': { splitSceneId: () => 'scene-new' },
    '@codemirror/search': require('@codemirror/search'),
    './ReadingSearch': { default: 'ReadingSearch' },
    './CodeMirrorEditor': { default: 'CodeMirrorEditor' }, './SceneTextEditor': { default: 'SceneTextEditor' },
    'lucide-react': Object.fromEntries(['AlertCircle', 'Check', 'Eye', 'Loader2', 'Pencil', 'RefreshCw', 'Search', 'StickyNote', 'ListOrdered', 'RotateCcw', 'Rows3', 'Plus', 'EyeOff', 'Scissors'].map(name => [name, name])),
  };
  component = load('components/EditorView.tsx', dependencies, {
    ...browser,
    setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
  }).default;
  function unmount() {
    if (active) for (const slot of active.slots) slot?.cleanup?.();
    active = null;
  }
  function render(nextProps = props) {
    props = nextProps;
    const child = component(props);
    if (active && active.key !== child.key) unmount();
    if (!active) active = { key: child.key, slots: [] };
    index = 0; effects = []; tree = child.type(child.props);
    for (const effect of effects) effect();
    return tree;
  }
  function find(node, predicate) {
    if (!node || typeof node !== 'object') return null;
    if (predicate(node)) return node;
    for (const child of [node.props?.children].flat()) { const result = find(child, predicate); if (result) return result; }
    return null;
  }
  return {
    writes, saved, render, unmount,
    change(body, rerender = true) {
      find(tree, node => node.type === 'CodeMirrorEditor' || node.type === 'SceneTextEditor').props.onChange(body);
      if (rerender) render();
    },
    async tick() { const pending = [...timers.values()]; timers.clear(); await Promise.all(pending.map(fn => fn())); },
    body() { return find(tree, node => node.type === 'CodeMirrorEditor' || node.type === 'SceneTextEditor')?.props.value; },
    props(overrides = {}) {
      const bodies = overrides.bodies ?? { a: 'Body A', b: 'Body B' };
      return { revisions: Object.fromEntries(Object.keys(bodies).map(key => [key, 'base:' + key])), entities: [{ type: 'character', id: 'a', title: 'A' }, { type: 'character', id: 'b', title: 'B' }],
        edges: [], bodies: { a: 'Body A', b: 'Body B' }, frontmatterLines: {}, storyPath: '/story-one', entityId: 'a',
        onReload: async () => {}, onContentSaved: (...args) => saved.push(args), ...overrides };
    },
  };
}

const settle = async () => { await Promise.resolve(); await Promise.resolve(); };

test('switching A to B then leaving never saves B text into A', async () => {
  const h = editorHarness(); const props = h.props();
  h.render(props); h.change('A saved'); await h.tick(); h.render();
  h.render({ ...props, entityId: 'b' }); h.change('B draft'); h.unmount(); await settle();
  assert.deepEqual(h.writes.map(w => [w.path, w.entity.id, w.body]), [
    ['/story-one', 'a', 'A saved'], ['/story-one', 'b', 'B draft'],
  ]);
});

test('switching before debounce flushes the departing draft to its own target', async () => {
  const h = editorHarness(); const props = h.props();
  h.render(props); h.change('A pending', false);
  h.render({ ...props, entityId: 'b' });
  assert.equal(h.body(), 'Body B'); h.change('B pending'); await h.tick();
  assert.deepEqual(h.writes.map(w => [w.entity.id, w.body]), [['a', 'A pending'], ['b', 'B pending']]);
});

test('the same entity ID in two stories owns distinct draft/timer state', async () => {
  const h = editorHarness(); const props = h.props();
  h.render(props); h.change('First story draft');
  h.render({ ...props, storyPath: '/story-two', bodies: { a: 'Other story A' } });
  assert.equal(h.body(), 'Other story A'); h.change('Second story draft'); await h.tick();
  assert.deepEqual(h.writes.map(w => [w.path, w.entity.id, w.body]), [
    ['/story-one', 'a', 'First story draft'], ['/story-two', 'a', 'Second story draft'],
  ]);
});

test('a scene hides the blank line after the frontmatter and writes it back', async () => {
  const h = editorHarness(); const props = h.props({ entities: [
    { type: 'scene', id: 'scene-a', title: 'A' }, { type: 'scene-notes', id: 'scene-a::notes', scene: 'scene-a', title: 'A' },
  ], entityId: 'scene-a', bodies: { 'scene-a': '\nA text', 'scene-a::notes': 'A notes' } });
  h.render(props); assert.equal(h.body(), 'A text');
  h.change('A prose'); await h.tick();
  assert.deepEqual(h.writes.map(w => [w.entity.type, w.entity.id, w.body]), [['scene', 'scene-a', '\nA prose']]);
  assert.deepEqual(h.saved.map(s => [s[0], s[1]]), [['/story-one', 'scene-a']]);
});

test('a late save completion stays with its originating story and cannot change B draft', async () => {
  let finish;
  const h = editorHarness(args => args.path === '/story-one' ? new Promise(resolve => { finish = resolve; }) : Promise.resolve('new'));
  const props = h.props(); h.render(props); h.change('Old draft');
  const pending = h.tick(); await settle();
  h.render({ ...props, storyPath: '/story-two', bodies: { a: 'New initial' } }); h.change('New draft');
  finish('old'); await pending; h.render();
  assert.equal(h.body(), 'New draft');
  assert.deepEqual([...h.saved[0]], ['/story-one', 'a', 'Old draft', 'old', 'saved:Old draft']);
});

test('late acknowledgements do not patch another story with the same body key', () => {
  const current = { path: '/story-two', data: { bodies: { 'scene::v1': 'new' }, modified_at: {} } };
  assert.equal(identity.patchDraftSave(current, '/story-one', 'scene::v1', 'old', '1'), current);
  const updated = identity.patchDraftSave(current, '/story-two', 'scene::v1', 'saved', '2');
  assert.equal(updated.data.bodies['scene::v1'], 'saved'); assert.equal(current.data.bodies['scene::v1'], 'new');
});

test('version files of the earlier format and ambiguous ids are never opened to edit', () => {
  const entities = [{ type: 'scene-version', scene: 'scene', id: 'v1' }, { type: 'character', id: 'v1', title: 'Character' }];
  assert.equal(resolution.resolveEditorEntity(entities, 'v1').entity.type, 'character');
  assert.equal(resolution.resolveEditorEntity(entities.slice(0, 1), 'v1').entity, null);
  assert.equal(resolution.resolveEditorEntity([...entities, { type: 'chapter', id: 'v1' }], 'v1').entity, null);
});

test('late loads and stale watcher reloads cannot swap the selected story', () => {
  const scope = new identity.StoryLoadScope(); scope.select('/one'); const old = scope.begin('/one');
  scope.select('/two'); const current = scope.begin('/two');
  assert.equal(scope.begin('/one'), null); assert.equal(scope.isCurrent('/one', old), false);
  assert.equal(scope.isCurrent('/two', current), true);
  const newer = scope.begin('/two'); assert.equal(scope.isCurrent('/two', current), false);
  assert.equal(scope.isCurrent('/two', newer), true);
});

test('draft keys separate story/entity tuples without concatenation collisions', () => {
  assert.notEqual(identity.editorDraftKey('/one', 'scene::v1'), identity.editorDraftKey('/two', 'scene::v1'));
  assert.notEqual(identity.editorDraftKey('/one::scene', 'v1'), identity.editorDraftKey('/one', 'scene::v1'));
});


test('failed saves survive navigation and reopen with their draft and retry state', async () => {
  let fail = true;
  const h = editorHarness(() => fail ? Promise.reject(new Error('disk full')) : Promise.resolve('saved'));
  const props = h.props(); h.render(props); h.change('Recover me'); await h.tick();
  h.unmount(); await settle(); h.render(props);
  assert.equal(h.body(), 'Recover me');
  fail = false; h.change('Recover me'); await h.tick(); h.unmount(); await settle(); h.render(props);
  assert.equal(h.body(), 'Recover me');
});


test('the editor sends the loaded file revision and advances it after a save', async () => {
  const h = editorHarness(); const props = h.props(); h.render(props);
  h.change('first'); await h.tick(); h.render(); h.change('second'); await h.tick();
  assert.equal(h.writes[0].expectedRevision, 'base:a');
  assert.equal(h.writes[1].expectedRevision, 'saved:first');
});

test('a backend conflict keeps the editor draft and sends no blind retry on navigation', async () => {
  const h = editorHarness(() => Promise.reject({ kind: 'conflict', current: { body: 'external', revision: 'external revision' } }));
  const props = h.props(); h.render(props); h.change('local'); await h.tick(); h.render();
  assert.equal(h.body(), 'local'); h.unmount(); await settle(); assert.equal(h.writes.length, 1);
  h.render(props); assert.equal(h.body(), 'local');
});

test('save acknowledgements patch the revision alongside body and display timestamp', () => {
  const current = { path: '/story', data: { bodies: { a: 'old' }, revisions: { a: 'r0', b: 'b0' }, modified_at: {} } };
  const patched = identity.patchDraftSave(current, '/story', 'a', 'new', '123', 'r1');
  assert.equal(patched.data.revisions.a, 'r1'); assert.equal(patched.data.revisions.b, 'b0');
  assert.equal(patched.data.bodies.a, 'new'); assert.equal(patched.data.modified_at.a, '123');
});


test('browser mock exposes guarded revisions and preserves current metadata in text saves', async () => {
  const { mockInvoke } = load('mock/mockBackend.ts', {}, { setTimeout(fn) { fn(); return 0; } });
  const initial = await mockInvoke('load_story', {}), tom = initial.entities.find(e => e.id === 'tom');
  await mockInvoke('update_entity', { entity: { ...tom, title: 'New metadata' } });
  await assert.rejects(mockInvoke('update_entity_body', { entity: tom, body: 'local', expectedRevision: initial.revisions.tom }), error => error.kind === 'conflict');
  const fresh = await mockInvoke('load_story', {});
  const receipt = await mockInvoke('update_entity_body', { entity: tom, body: 'local', expectedRevision: fresh.revisions.tom });
  const result = await mockInvoke('load_story', {});
  assert.equal(result.entities.find(e => e.id === 'tom').title, 'New metadata');
  assert.equal(result.bodies.tom, 'local'); assert.equal(result.revisions.tom, receipt.revision);
});

test('metadata saves never send or replace text', async () => {
  const { mockInvoke } = load('mock/mockBackend.ts', {}, { setTimeout(fn) { fn(); return 0; } });
  const initial = await mockInvoke('load_story', {}), tom = initial.entities.find(e => e.id === 'tom');
  await mockInvoke('update_entity', { entity: { ...tom, title: 'Renamed' } });
  await mockInvoke('update_entities_batch', { updates: [{ entity: { ...tom, title: 'Renamed again' } }] });
  const result = await mockInvoke('load_story', {});
  assert.equal(result.entities.find(e => e.id === 'tom').title, 'Renamed again');
  assert.equal(result.bodies.tom, initial.bodies.tom);
  // Only the initialization of a newly promoted glossary entity supplies text.
  const sources = fs.readdirSync(path.join(__dirname, '../src/components')).filter(f => f.endsWith('.tsx'))
    .map(f => [f, fs.readFileSync(path.join(__dirname, '../src/components', f), 'utf8')])
    .concat([['useEntityCrud.ts', fs.readFileSync(path.join(__dirname, '../src/hooks/useEntityCrud.ts'), 'utf8')]]);
  for (const [file, source] of sources) {
    const calls = source.split(/invoke\("update_entit(?:y|ies_batch)",/).slice(1).map(part => part.slice(0, 600).split('});')[0]);
    for (const call of calls) if (file !== 'GlossaryPage.tsx') assert.doesNotMatch(call, /\bbody:/, file);
  }
});

const mock = () => load('mock/mockBackend.ts', {}, { setTimeout(fn) { fn(); return 0; } }).mockInvoke;
const oldMock = () => load('mock/mockBackend.ts', {}, { setTimeout(fn) { fn(); return 0; }, window: { location: { search: '?scenes=old' } }, URLSearchParams }).mockInvoke;

test('browser mock keeps a file for notes only while they hold text', async () => {
  const invoke = mock();
  const notes = { type: 'scene-notes', scene: 'scene-104' }, key = 'scene-104::notes';
  assert.equal((await invoke('load_story', {})).revisions[key], undefined);
  const created = await invoke('update_entity_body', { entity: notes, body: 'kept', expectedRevision: '' });
  const story = await invoke('load_story', {});
  assert.equal(story.bodies[key], 'kept'); assert.equal(story.revisions[key], created.revision);
  assert.deepEqual(Object.keys(story.entities.find(e => e.type === 'scene-notes' && e.scene === 'scene-104')).sort(), ['scene', 'type']);
  await assert.rejects(invoke('update_entity_body', { entity: notes, body: 'second', expectedRevision: '' }), e => e.kind === 'conflict' && e.current.body === 'kept');
  assert.equal((await invoke('update_entity_body', { entity: notes, body: ' \n', expectedRevision: created.revision })).revision, '');
  assert.equal((await invoke('load_story', {})).bodies[key], undefined);
  await assert.rejects(invoke('update_entity_body', { entity: notes, body: 'late', expectedRevision: created.revision }), e => e.kind === 'conflict' && e.current.revision === '');
});

test('browser mock refuses every change until old scenes are converted', async () => {
  const invoke = oldMock();
  const story = await invoke('load_story', {});
  assert.equal(sceneText.needsMigration(story.entities), true);
  const tom = story.entities.find(e => e.id === 'tom');
  await assert.rejects(invoke('update_entity', { entity: { ...tom, title: 'X' } }), e => e.code === 'story_needs_migration');
  assert.equal((await invoke('preview_scene_migration', {})).scenes, 3);
  await invoke('migrate_scenes', {});
  const after = await invoke('load_story', {});
  assert.equal(sceneText.needsMigration(after.entities), false);
  await invoke('update_entity', { entity: { ...tom, title: 'X' } });
});
