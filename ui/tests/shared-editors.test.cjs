const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const source = path.join(__dirname, '../src');
function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(source, file), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    if (!(name in dependencies)) throw Error(`Unexpected dependency ${name}`);
    return dependencies[name];
  }, ...globals });
  return exports;
}
const identity = load('lib/editorDraft.ts');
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
const { EditorDraftStore } = load('lib/draftStore.ts', { './editorDraft': identity }, { setTimeout, clearTimeout });
const base = 'base prose';
const scene = { type: 'scene', id: 'scene', title: 'Scene', summary: 'Short' };
const settle = async () => { for (let n = 0; n < 16; n++) await Promise.resolve(); };

function harness(writeOverride) {
  let active, index, effects;
  const timers = new Map(), writes = [], recovery = new Map(), tabRequests = []; let nextTimer = 0, revision = 0;
  const splitCommands = [], fieldWrites = [];
  const store = new EditorDraftStore({
    storage: { getItem: key => recovery.get(key) ?? null, setItem: (key, value) => recovery.set(key, value), removeItem: key => recovery.delete(key) },
    schedule(fn) { const id = ++nextTimer; timers.set(id, fn); return id; }, cancel(id) { timers.delete(id); },
  });
  const equal = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    useCallback(fn, deps) { return react.useMemo(() => fn, deps); },
    useState(initial) { const owner = active, i = index++;
      if (!owner.slots[i]) owner.slots[i] = { value: typeof initial === 'function' ? initial() : initial };
      return [owner.slots[i].value, value => { owner.slots[i].value = typeof value === 'function' ? value(owner.slots[i].value) : value; }];
    },
    useRef(initial) { const i = index++; if (!active.slots[i]) active.slots[i] = { value: { current: initial } }; return active.slots[i].value; },
    useMemo(fn, deps) { const i = index++; if (!active.slots[i] || !equal(active.slots[i].deps, deps)) active.slots[i] = { deps, value: fn() }; return active.slots[i].value; },
    useEffect(fn, deps) { const owner = active, i = index++;
      if (!owner.slots[i] || !equal(owner.slots[i].deps, deps)) effects.push(() => { owner.slots[i]?.cleanup?.(); owner.slots[i] = { deps, cleanup: fn() }; });
    },
  };
  react.useLayoutEffect = react.useEffect;
  const jsx = (type, props, key) => ({ type, props, key });
  const ipc = { invoke: async (command, args) => {
    if (command === 'git_checkpoint' || command === 'split_scene') {
      splitCommands.push({ command, args });
      return null;
    }
    if (command === 'update_entity') { fieldWrites.push(args); return '123'; }
    assert.equal(command, 'update_entity_body'); writes.push(args);
    if (writeOverride) return writeOverride(args);
    return { revision: `r${++revision}`, modified_at: '123' };
  } };
  const hooks = load('hooks/useEntityDraft.ts', { react, '../runtime/tauri': ipc, '../lib/draftStore': { editorDraftStore: store } });
  const sceneTexts = load('hooks/useSceneTexts.ts', { '../runtime/tauri': ipc, '../lib/sceneText': sceneText, './useEntityDraft': hooks });
  const common = { ...beatDependencies, react, 'react-i18next': { useTranslation: () => ({ t: key => key, i18n: { resolvedLanguage: 'de' } }) }, '../runtime/tauri': ipc, '../lib/draftStore': { editorDraftStore: store }, 'react/jsx-runtime': { jsx, jsxs: jsx }, '../hooks/useEntityDraft': hooks, '../../hooks/useEntityDraft': hooks,
    '../hooks/useSceneTexts': sceneTexts, '../lib/sceneText': sceneText, '../../lib/sceneText': sceneText, '../lib/editorDraft': identity, '../lib/commandError': load('lib/commandError.ts'),
    '../lib/markdown': { renderMarkdown: value => value }, '../../lib/markdown': { renderMarkdown: value => value },
    '../lib/editorEntity': load('lib/editorEntity.ts'), './SceneContextRail': { useSceneContextRailTabs: () => [] },
    '../lib/sidePanel': { usePublishSidePanelTabs: () => {}, requestSidePanelTab: id => tabRequests.push(id) }, './SceneFieldTab': { default: 'SceneFieldTab' }, './EntityOverview': { default: 'EntityOverview' }, './ChapterReading': { default: 'ChapterReading' }, '../lib/editorMode': { storedEditorMode: () => 'edit', storeEditorMode: () => {} }, '../lib/outlineMove': { splitSceneId: () => 'scene-new' }, './SceneTextEditor': { default: 'SceneTextEditor' },
    '@codemirror/search': require('@codemirror/search'),
    './EntityProfile': { PanelMarkdown: 'PanelMarkdown' },
    './ReadingSearch': { default: 'ReadingSearch' },
    './shared/DraftFeedback': { default: 'DraftFeedback' }, './DraftFeedback': { default: 'DraftFeedback' },
    './CodeMirrorEditor': { default: 'CodeMirrorEditor' }, '../CodeMirrorEditor': { default: 'CodeMirrorEditor' },
    '../lib/statusMeta': { statusStage: () => ({ key: '' }) }, '../hooks/useEscapeKey': { useEscapeKey: () => {} },
    'lucide-react': Object.fromEntries(['AlertCircle','Check','Loader2','Eye','Pencil','X','Search','BookOpen','ChevronDown','ChevronRight','Star','Edit3','MoreHorizontal','Scissors','ArrowRight','ArrowLeft','Plus', 'StickyNote', 'ListOrdered', 'RotateCcw', 'Rows3', 'Plus', 'EyeOff', 'Scissors'].map(name => [name, name])) };
  const prose = load('components/ManuscriptSceneCard.tsx', common).default;
  const notes = load('components/SceneFieldTab.tsx', common).default;
  const modal = load('components/MarkdownEditor.tsx', common).default;
  const fullEditor = load('components/EditorView.tsx', common, browser).default;
  const structured = load('components/SceneTextEditor.tsx', common).default;
  function find(node, predicate) {
    if (!node || typeof node !== 'object') return null;
    if (predicate(node)) return node;
    for (const child of [node.props?.children].flat()) { const found = find(child, predicate); if (found) return found; }
    return null;
  }
  function mount(component, initialProps) {
    let owner = { slots: [], key: null }, props = initialProps, tree;
    function unmount() { for (const slot of owner.slots) slot?.cleanup?.(); owner = { slots: [], key: null }; }
    function render(next = props) {
      props = next; active = owner; index = 0; effects = [];
      tree = component(props);
      // Execute the identity wrapper's keyed child; components otherwise stay opaque.
      if (typeof tree?.type === 'function' && tree.key !== undefined) {
        if (owner.key !== null && owner.key !== tree.key) { unmount(); active = owner; }
        owner.key = tree.key; index = 0; effects = []; tree = tree.type(tree.props);
      }
      for (const effect of effects) effect();
      return tree;
    }
    render();
    return { render, unmount, find: predicate => find(tree, predicate),
      input() { return find(tree, node => node.type === 'CodeMirrorEditor'); },
      change(value) { this.input().props.onChange(value); render(); },
      feedback() { return find(tree, node => node.type === 'DraftFeedback')?.props; },
      edit() {
        const toggle = find(tree, node => node.type === 'button' && (node.props.title === 'markdownEditor.edit' || node.props['aria-label'] === 'manuscriptCard.editProse'));
        assert.ok(toggle); toggle.props.onClick(); render();
      } };
  }
  const proseProps = (overrides = {}) => ({ scene,
    isCollapsed: false, onToggleCollapsed: () => {}, focusName: null, body: base, revision: 'r0', storyPath: '/story', onReload: async () => {}, ...overrides });
  const editorProps = (overrides = {}) => ({ entities: [scene], edges: [], bodies: { scene: base, 'scene::notes': 'base notes' }, revisions: { scene: 'r0', 'scene::notes': 'n0' },
    frontmatterLines: {}, storyPath: '/story', entityId: 'scene', onReload: async () => {}, onContentSaved: () => {}, ...overrides });
  const notesProps = () => ({ field: 'notes', draft: store.open('/story', 'scene::notes', 'base notes', 'n0'), frontmatterLines: 0 });
  return { store, writes, fieldWrites, sceneTexts, editorProps, recovery, tabRequests, splitCommands, mount, prose, notes, modal, structured, fullEditor, proseProps, notesProps,
    async tick() { const pending = [...timers.values()]; timers.clear(); await Promise.all(pending.map(fn => fn())); await settle(); } };
}

test('text and notes have drafts of their own and save to their own files', async () => {
  const h = harness(), editor = h.mount(h.fullEditor, h.editorProps()), notes = h.mount(h.notes, h.notesProps());
  notes.edit(); notes.change('new notes');
  editor.find(node => node.type === 'SceneTextEditor').props.onChange('new prose ');
  await h.tick();
  assert.deepEqual(h.writes.map(w => [w.entity.type, w.entity.id ?? w.entity.scene, w.body, w.expectedRevision]).sort(), [
    ['scene', 'scene', 'new prose ', 'r0'], ['scene-notes', 'scene', 'new notes', 'n0'] ]);
  assert.deepEqual(Object.keys(h.writes.find(w => w.entity.type === 'scene-notes').entity).sort(), ['scene', 'type']);
});

test('the first notes create their file and removing them reloads the story', async () => {
  let reloads = 0;
  const h = harness(args => ({ revision: args.body.trim() ? 'n1' : '', modified_at: '' }));
  const patched = [];
  const props = h.editorProps({ bodies: { scene: base }, revisions: { scene: 'r0' }, onReload: async () => { reloads++; }, onContentSaved: (...args) => patched.push(args) });
  h.mount(h.fullEditor, props);
  const draft = h.store.open('/story', 'scene::notes', '', '');
  draft.edit('first'); await h.tick();
  assert.equal(h.writes[0].expectedRevision, ''); assert.equal(reloads, 1);
  draft.edit('more'); await h.tick();
  assert.equal(h.writes[1].expectedRevision, 'n1'); assert.equal(reloads, 1); assert.equal(patched.length, 1);
  draft.edit(' \n'); await h.tick();
  assert.equal(reloads, 2); assert.equal(draft.snapshot().status, 'saved');
  draft.observe('', ''); assert.equal(draft.snapshot().status, 'saved');
});

test('the summary is saved as a field against the summary it was edited from', async () => {
  const h = harness();
  const view = h.mount(props => { const { draft } = h.sceneTexts.useSummaryDraft(props); return { type: 'x', props: { draft } }; }, { storyPath: '/story', scene, onReload: async () => {} });
  const { draft } = view.find(node => node.type === 'x').props;
  assert.equal(draft.snapshot().body, 'Short');
  draft.edit('Longer'); await h.tick(); draft.edit('  '); await h.tick();
  assert.equal(h.writes.length, 0);
  assert.deepEqual(h.fieldWrites.map(w => [w.base.summary, w.entity.summary]), [['Short', 'Longer'], ['Longer', undefined]]);
});

test('failed inline save retains text and feedback after leaving edit mode, collapse and reopen', async () => {
  const h = harness(async () => { throw { kind: 'io', message: 'disk full' }; });
  const props = h.proseProps(); const card = h.mount(h.prose, props); card.edit(); card.change('retain prose'); await h.tick();
  card.render({ ...props, isCollapsed: true }); assert.match(card.feedback().snapshot.error, /disk full/);
  card.unmount(); await settle();
  const reopened = h.mount(h.prose, props); reopened.edit(); assert.equal(reopened.input().props.value, 'retain prose'); assert.equal(reopened.feedback().snapshot.status, 'error');
});

test('scene/story changes flush the departing inline draft to its original target', async () => {
  const h = harness(), card = h.mount(h.prose, h.proseProps()); card.edit(); card.change('old scene');
  card.render(h.proseProps({ scene: { type: 'scene', id: 'other-scene', title: 'Other' }, storyPath: '/other-story' }));
  await settle(); card.edit(); card.change('other draft'); card.unmount(); await settle();
  assert.deepEqual(h.writes.map(write => [write.path, write.entity.id, write.body]), [
    ['/story', 'scene', 'old scene'], ['/other-story', 'other-scene', 'other draft'] ]);
});

test('a clean inline text follows external updates; a dirty one pauses on foreign text, not on metadata', async () => {
  const h = harness(), props = h.proseProps(), card = h.mount(h.prose, props);
  const external = 'external prose';
  card.render({ ...props, body: external, revision: 'external' }); card.render(); card.edit(); assert.equal(card.input().props.value, 'external prose');
  card.change('local prose'); card.render({ ...props, body: external, revision: 'metadata changed' }); card.render();
  assert.equal(card.feedback().snapshot.status, 'pending'); assert.equal(card.input().props.value, 'local prose');
  const foreign = 'foreign prose';
  card.render({ ...props, body: foreign, revision: 'foreign' }); card.render();
  assert.equal(card.feedback().snapshot.status, 'conflict'); await h.tick(); assert.equal(h.writes.length, 0);
  card.feedback().draft.adoptExternal(); card.render(); assert.equal(card.input().props.value, 'foreign prose');
});

test('closing a failed Markdown modal keeps its draft available to the full editor identity', async () => {
  const h = harness(async () => { throw { kind: 'io', message: 'offline' }; }); let closed = false;
  const props = { entity: { type: 'document', id: 'doc', title: 'Doc' }, entityKey: 'doc', storyPath: '/story', title: 'Doc', initialBody: 'base', revision: 'r0', onReload: async () => {}, onClose: () => { closed = true; } };
  const modal = h.mount(h.modal, props); modal.change('retain modal');
  modal.find(node => node.type === 'button' && node.props.children?.type === 'X').props.onClick(); await settle();
  assert.equal(closed, true); modal.unmount(); await settle();
  const same = h.store.open('/story', 'doc', 'base', 'r0'); assert.equal(same.snapshot().body, 'retain modal'); assert.equal(same.snapshot().status, 'error');
  const reopened = h.mount(h.modal, props); assert.equal(reopened.input().props.value, 'retain modal'); assert.match(reopened.feedback().snapshot.error, /offline/);
});

test('a failed post-save reload does not repeat an acknowledged text write', async () => {
  const h = harness(); const card = h.mount(h.prose, h.proseProps({ onReload: async () => { throw Error('reload failed'); } }));
  card.edit(); card.change('saved prose'); await h.tick(); card.render();
  assert.equal(card.feedback().snapshot.status, 'saved'); card.unmount(); await settle(); assert.equal(h.writes.length, 1);
});

test('the scene editor shows the given text and reports edits to it', () => {
  const h = harness(), changes = [];
  const full = h.mount(h.structured, { value: 'shared prose', onChange: value => changes.push(value) });
  assert.equal(full.input().props.value, 'shared prose');
  full.input().props.onChange('typed'); assert.deepEqual(changes, ['typed']);
});

test('app-wide save is story scoped and leaves unconfigured recovery drafts untouched', async () => {
  const h = harness(), a = h.store.open('/story', 'a', 'base', 'r0'), b = h.store.open('/other', 'a', 'base', 'r0'), recovery = h.store.open('/story', 'recovery', 'base', 'r0');
  const saved = []; a.configure(async () => { saved.push('a'); return 'r1'; }); b.configure(async () => { saved.push('b'); return 'r1'; });
  a.edit('a'); b.edit('b'); recovery.edit('recovery');
  assert.equal(await h.store.flushStory('/story'), true); assert.deepEqual(saved, ['a']); assert.equal(recovery.snapshot().status, 'pending'); assert.equal(b.snapshot().status, 'pending');
});


test('rewrite keeps the text, puts an unchanged copy on top of the notes and shows the notes tab', () => {
  const h = harness();
  const full = h.mount(h.fullEditor, h.editorProps());
  full.find(node => node.type === 'SceneTextEditor').props.onRewrite();
  assert.equal(h.store.open('/story', 'scene', base, 'r0').snapshot().body, 'base prose');
  assert.match(h.store.open('/story', 'scene::notes', 'base notes', 'n0').snapshot().body, /^### Alte Fassung \(.+\)\n\nbase prose\n\nbase notes$/);
  assert.deepEqual(h.tabRequests, ['notes']);
});

const splitEditor = (h, source) => h.mount(h.fullEditor, h.editorProps({ bodies: { scene: source } }));

async function confirmSceneSplit(editor) {
  editor.find(node => node.props['aria-label'] === 'writing.newSceneTitle')
    .props.onChange({ target: { value: 'New scene' } });
  editor.render();
  editor.find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
  await settle();
  editor.render();
}

test('splitting a dirty scene pins the revision returned by saving the selected prose', async () => {
  const h = harness(), editor = splitEditor(h, base);
  const newProse = 'First part\n\n---\n\nSecond part';
  const proseField = () => editor.find(node => node.type === 'SceneTextEditor').props;
  proseField().onChange(newProse);
  editor.render();
  proseField().onSplitMarker(0, 2, newProse);
  editor.render();

  await confirmSceneSplit(editor);

  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].expectedRevision, 'r0');
  assert.equal(h.splitCommands.map(({ command }) => command).join(','), 'git_checkpoint,split_scene');
  assert.equal(h.splitCommands[1].args.expectedRevision, 'r1');
});

test('changing the prose while the split form is open invalidates the chosen divider', async () => {
  const h = harness();
  const original = 'First part\n\n---\n\nSecond part\n\n---\n\nThird part';
  const editor = splitEditor(h, original);
  const proseField = () => editor.find(node => node.type === 'SceneTextEditor').props;
  proseField().onSplitMarker(0, 2, original);
  editor.render();
  proseField().onChange(original.replace('---\n\n', ''));
  editor.render();

  await confirmSceneSplit(editor);

  assert.equal(h.writes.length, 0);
  assert.equal(h.splitCommands.length, 0);
  assert.equal(editor.find(node => node.props?.role === 'alert').props.children, 'editor.splitSourceChanged');
});

test('scene-row keyboard shortcuts leave child controls usable', () => {
  const h = harness(); let toggles = 0;
  const card = h.mount(h.prose, h.proseProps({ onToggleCollapsed: () => toggles++ }));
  const row = card.find(node => node.props?.role === 'button');
  const currentTarget = {}, child = {};
  let prevented = false;
  row.props.onKeyDown({ key: 'Enter', target: child, currentTarget, preventDefault() { prevented = true; } });
  assert.equal(toggles, 0);
  assert.equal(prevented, false);
  row.props.onKeyDown({ key: 'Enter', target: currentTarget, currentTarget, preventDefault() { prevented = true; } });
  assert.equal(toggles, 1);
  assert.equal(prevented, true);
});
