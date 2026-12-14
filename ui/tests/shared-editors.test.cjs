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
const fields = load('lib/sceneVersion.ts');
const { EditorDraftStore } = load('lib/draftStore.ts', { './editorDraft': identity }, { setTimeout, clearTimeout });
const base = '# Version\n\n## Beats\n\n1. keep  \n\n## Ausformulierung\n\nbase prose\n\n## Notizen\n\nbase notes';
const version = { type: 'scene-version', id: 'v1', scene: 'scene', title: 'Version' };
const settle = async () => { for (let n = 0; n < 16; n++) await Promise.resolve(); };

function harness(writeOverride) {
  let active, index, effects;
  const timers = new Map(), writes = [], recovery = new Map(), tabRequests = []; let nextTimer = 0, revision = 0;
  const splitCommands = [];
  const store = new EditorDraftStore({
    storage: { getItem: key => recovery.get(key) ?? null, setItem: (key, value) => recovery.set(key, value), removeItem: key => recovery.delete(key) },
    schedule(fn) { const id = ++nextTimer; timers.set(id, fn); return id; }, cancel(id) { timers.delete(id); },
  });
  const equal = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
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
  const jsx = (type, props, key) => ({ type, props, key });
  const ipc = { invoke: async (command, args) => {
    if (command === 'git_checkpoint' || command === 'split_scene') {
      splitCommands.push({ command, args });
      return null;
    }
    assert.equal(command, 'update_entity_body'); writes.push(args);
    if (writeOverride) return writeOverride(args);
    return { revision: `r${++revision}`, modified_at: '123' };
  } };
  const hooks = load('hooks/useEntityDraft.ts', { react, '../runtime/tauri': ipc, '../lib/draftStore': { editorDraftStore: store }, '../lib/sceneVersion': fields });
  const common = { react, 'react-i18next': { useTranslation: () => ({ t: key => key, i18n: { resolvedLanguage: 'de' } }) }, '../runtime/tauri': ipc, '../lib/draftStore': { editorDraftStore: store }, 'react/jsx-runtime': { jsx, jsxs: jsx }, '../hooks/useEntityDraft': hooks, '../../hooks/useEntityDraft': hooks,
    '../lib/sceneVersion': fields, '../../lib/sceneVersion': fields, '../lib/editorDraft': identity, '../lib/commandError': load('lib/commandError.ts'),
    '../lib/markdown': { renderMarkdown: value => value }, '../../lib/markdown': { renderMarkdown: value => value },
    '../lib/editorEntity': load('lib/editorEntity.ts'), './SceneContextRail': { useSceneContextRailTabs: () => [] },
    '../lib/sidePanel': { usePublishSidePanelTabs: () => {}, requestSidePanelTab: id => tabRequests.push(id) }, './SceneFieldTab': { default: 'SceneFieldTab' }, './EntityOverview': { default: 'EntityOverview' }, './ChapterReading': { default: 'ChapterReading' }, '../lib/editorMode': { storedEditorMode: () => 'edit', storeEditorMode: () => {} }, '../lib/outlineMove': { splitSceneId: () => 'scene-new' }, './SceneVersionFields': { default: 'SceneVersionFields' },
    '@codemirror/search': require('@codemirror/search'),
    './ReadingSearch': { default: 'ReadingSearch' },
    './shared/DraftFeedback': { default: 'DraftFeedback' }, './DraftFeedback': { default: 'DraftFeedback' },
    './CodeMirrorEditor': { default: 'CodeMirrorEditor' }, '../CodeMirrorEditor': { default: 'CodeMirrorEditor' },
    '../lib/statusMeta': { statusStage: () => ({ key: '' }) }, '../hooks/useEscapeKey': { useEscapeKey: () => {} },
    'lucide-react': Object.fromEntries(['AlertCircle','Check','Loader2','Eye','Pencil','X','Search','BookOpen','ChevronDown','ChevronRight','Star','Edit3','MoreHorizontal','Scissors','ArrowRight','ArrowLeft','Plus', 'StickyNote', 'ListOrdered', 'RotateCcw', 'Scissors'].map(name => [name, name])) };
  const prose = load('components/ManuscriptSceneCard.tsx', common).default;
  const notes = load('components/shared/InlineNotesCard.tsx', common).default;
  const modal = load('components/MarkdownEditor.tsx', common).default;
  const fullEditor = load('components/EditorView.tsx', common).default;
  const structured = load('components/SceneVersionFields.tsx', common).default;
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
  const proseProps = (overrides = {}) => ({ index: 0, scene: { type: 'scene', id: 'scene', title: 'Scene' }, sceneVersions: [version], selectedVersion: version, effectiveVersion: version,
    isCollapsed: false, onToggleCollapsed: () => {}, focusName: null, rawBody: base, revision: 'r0', storyPath: '/story', onReload: async () => {}, ...overrides });
  const notesProps = (overrides = {}) => ({ entity: version, entityKey: 'scene::v1', body: base, revision: 'r0', storyPath: '/story', onReload: async () => {}, sceneVersion: true, ...overrides });
  return { store, writes, recovery, tabRequests, splitCommands, mount, prose, notes, modal, structured, fullEditor, proseProps, notesProps,
    async tick() { const pending = [...timers.values()]; timers.clear(); await Promise.all(pending.map(fn => fn())); await settle(); } };
}

test('simultaneous prose and notes edits share one draft and preserve untouched sections', async () => {
  const h = harness(), prose = h.mount(h.prose, h.proseProps()), notes = h.mount(h.notes, h.notesProps());
  prose.edit(); notes.edit(); prose.change('new prose '); notes.change('new notes');
  const body = h.store.open('/story', 'scene::v1', base, 'r0').snapshot().body;
  assert.ok(body.startsWith('# Version\n\n## Beats\n\n1. keep  \n\n## Ausformulierung'));
  assert.equal(fields.editableSceneVersionParts(body).prose, 'new prose ');
  assert.equal(fields.editableSceneVersionParts(body).notes, 'new notes');
  prose.render(); assert.equal(prose.input().props.value, 'new prose ');
  await h.tick(); assert.equal(h.writes.length, 1); assert.equal(h.writes[0].expectedRevision, 'r0'); assert.equal(h.writes[0].body, body);
});

test('failed inline save retains text and feedback after leaving edit mode, collapse and reopen', async () => {
  const h = harness(async () => { throw { kind: 'io', message: 'disk full' }; });
  const props = h.proseProps(); const card = h.mount(h.prose, props); card.edit(); card.change('retain prose'); await h.tick();
  card.render({ ...props, isCollapsed: true }); assert.match(card.feedback().snapshot.error, /disk full/);
  card.unmount(); await settle();
  const reopened = h.mount(h.prose, props); reopened.edit(); assert.equal(reopened.input().props.value, 'retain prose'); assert.equal(reopened.feedback().snapshot.status, 'error');
});

test('scene/story/version changes flush the departing inline draft to its original target', async () => {
  const h = harness(), card = h.mount(h.prose, h.proseProps()); card.edit(); card.change('old scene');
  const other = { ...version, scene: 'other-scene' };
  card.render(h.proseProps({ scene: { type: 'scene', id: 'other-scene', title: 'Other' }, effectiveVersion: other, storyPath: '/other-story' }));
  await settle(); card.edit(); card.change('other draft'); card.unmount(); await settle();
  assert.deepEqual(h.writes.map(write => [write.path, write.entity.scene, fields.editableSceneVersionParts(write.body).prose]), [
    ['/story', 'scene', 'old scene'], ['/other-story', 'other-scene', 'other draft'] ]);
});

test('clean inline notes follow external updates; dirty notes pause on foreign text, not on metadata', async () => {
  const h = harness(), props = h.notesProps(), card = h.mount(h.notes, props);
  const external = fields.replaceSceneVersionField(base, 'notes', 'external notes');
  card.render({ ...props, body: external, revision: 'external' }); card.render(); card.edit(); assert.equal(card.input().props.value, 'external notes');
  card.change('local notes'); card.render({ ...props, body: external, revision: 'metadata changed' }); card.render();
  assert.equal(card.feedback().snapshot.status, 'pending'); assert.equal(card.input().props.value, 'local notes');
  const foreign = fields.replaceSceneVersionField(base, 'notes', 'foreign notes');
  card.render({ ...props, body: foreign, revision: 'foreign' }); card.render();
  assert.equal(card.feedback().snapshot.status, 'conflict'); await h.tick(); assert.equal(h.writes.length, 0);
  card.feedback().draft.adoptExternal(); card.render(); assert.equal(card.input().props.value, 'foreign notes');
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
  const h = harness(); const card = h.mount(h.notes, h.notesProps({ onReload: async () => { throw Error('reload failed'); } }));
  card.edit(); card.change('saved notes'); await h.tick(); card.render();
  assert.equal(card.feedback().snapshot.status, 'saved'); card.unmount(); await settle(); assert.equal(h.writes.length, 1);
});

test('field replacement preserves unrelated bytes and typed whitespace, and rejects unknown formats', () => {
  for (const field of ['beats', 'prose', 'notes']) {
    const value = ' typed  \n\n'; const next = fields.replaceSceneVersionField(base, field, value);
    assert.equal(fields.editableSceneVersionParts(next)[field], value);
    for (const other of ['beats', 'prose', 'notes'].filter(other => other !== field)) assert.equal(fields.editableSceneVersionParts(next)[other], fields.editableSceneVersionParts(base)[other]);
  }
  assert.equal(fields.replaceSceneVersionField('raw body', 'prose', 'replacement'), null);
  const missing = '# Prefix\n## Beats\n\nbeat\n\n## Ausformulierung\n\nprose';
  const next = fields.replaceSceneVersionField(missing, 'notes', 'note'); assert.ok(next.startsWith(missing)); assert.equal(fields.editableSceneVersionParts(next).notes, 'note');
});

test('the scene editor shows only the prose and reports edits to it', () => {
  const h = harness(), changes = [];
  const props = { initialParts: fields.editableSceneVersionParts(base), resetKey: 0, onFieldChange: (...args) => changes.push(args) };
  const full = h.mount(h.structured, props);
  full.render({ ...props, initialParts: { ...props.initialParts, prose: 'shared prose' } });
  assert.equal(full.input().props.value, 'shared prose');
  assert.equal(full.find(node => node.type === 'CodeMirrorEditor' && node.props.value !== 'shared prose'), null);
  full.input().props.onChange('typed'); assert.deepEqual(changes, [['prose', 'typed']]);
});

const scattered = '# Version\n\n## Beats\n\n1. \n\n## Notizen (Ablauf)\n\n- early\n\n## Ausformulierung\n\nprose\n\n## Notizen (intern)\n\nlate\n';

test('notes are found before and after the prose, and never count as beats or prose', () => {
  const parts = fields.editableSceneVersionParts(scattered);
  assert.equal(parts.prose, 'prose');
  assert.equal(parts.notes, '### Ablauf\n\n- early\n\nlate\n');
  assert.equal(fields.hasBeats(parts.beats), false);
  assert.equal(fields.extractBeats(scattered).join('|'), '');
  assert.equal(fields.extractProse(scattered), 'prose');
  assert.equal(fields.hasBeats('1. \n2. arrive'), true);
});

test('editing scattered notes gathers them after the prose without losing text', () => {
  const value = `${fields.editableSceneVersionParts(scattered).notes}typed `;
  const next = fields.replaceSceneVersionField(scattered, 'notes', value);
  assert.equal(next, `# Version\n\n## Beats\n\n1. \n\n## Ausformulierung\n\nprose\n\n## Notizen (intern)\n\n${value}`);
  assert.equal(fields.editableSceneVersionParts(next).notes, value);

  // Without a section at the end, one is added there.
  const onlyEarly = '## Beats\n\n1. go\n\n## Notizen\n\nearly\n\n## Ausformulierung\n\nprose';
  assert.equal(fields.editableSceneVersionParts(onlyEarly).notes, 'early');
  assert.equal(fields.replaceSceneVersionField(onlyEarly, 'notes', 'early!'), '## Beats\n\n1. go\n\n## Ausformulierung\n\nprose\n\n## Notizen\n\nearly!');
});

test('editing beats or prose leaves scattered notes where they are', () => {
  assert.equal(fields.replaceSceneVersionField(scattered, 'prose', 'new'), scattered.replace('\n\nprose\n', '\n\nnew\n'));
  assert.equal(fields.replaceSceneVersionField(scattered, 'beats', '1. go'), scattered.replace('1. \n', '1. go\n'));
});

test('app-wide save is story scoped and leaves unconfigured recovery drafts untouched', async () => {
  const h = harness(), a = h.store.open('/story', 'a', 'base', 'r0'), b = h.store.open('/other', 'a', 'base', 'r0'), recovery = h.store.open('/story', 'recovery', 'base', 'r0');
  const saved = []; a.configure(async () => { saved.push('a'); return 'r1'; }); b.configure(async () => { saved.push('b'); return 'r1'; });
  a.edit('a'); b.edit('b'); recovery.edit('recovery');
  assert.equal(await h.store.flushStory('/story'), true); assert.deepEqual(saved, ['a']); assert.equal(recovery.snapshot().status, 'pending'); assert.equal(b.snapshot().status, 'pending');
});


test('full editor field events compose against the latest inline notes draft, even before rerender', async () => {
  const h = harness();
  const props = { entities: [version], edges: [], bodies: { 'scene::v1': base }, revisions: { 'scene::v1': 'r0' }, frontmatterLines: {}, storyPath: '/story', entityId: 'scene::v1', onReload: async () => {}, onContentSaved: () => {} };
  const full = h.mount(h.fullEditor, props), notes = h.mount(h.notes, h.notesProps());
  const fieldInput = full.find(node => node.type === 'SceneVersionFields');
  notes.edit(); notes.change('notes from side panel');
  // Deliberately invoke the older full-editor render's callback.
  fieldInput.props.onFieldChange('prose', 'prose from full editor');
  const body = h.store.open('/story', 'scene::v1', base, 'r0').snapshot().body;
  assert.equal(fields.editableSceneVersionParts(body).notes, 'notes from side panel');
  assert.equal(fields.editableSceneVersionParts(body).prose, 'prose from full editor');
  full.render(); assert.equal(full.find(node => node.type === 'SceneVersionFields').props.initialParts.notes, 'notes from side panel');
  await h.tick(); assert.equal(h.writes.length, 1);
});

test('rewrite keeps the prose, puts an unchanged copy on top of the notes and shows the notes tab', () => {
  const h = harness();
  const props = { entities: [version], edges: [], bodies: { 'scene::v1': base }, revisions: { 'scene::v1': 'r0' }, frontmatterLines: {}, storyPath: '/story', entityId: 'scene::v1', onReload: async () => {}, onContentSaved: () => {} };
  const full = h.mount(h.fullEditor, props);
  full.find(node => node.type === 'SceneVersionFields').props.onRewrite();
  const parts = fields.editableSceneVersionParts(h.store.open('/story', 'scene::v1', base, 'r0').snapshot().body);
  assert.equal(parts.prose, 'base prose');
  assert.match(parts.notes, /^### Alte Fassung \(.+\)\n\nbase prose\n\nbase notes$/);
  assert.equal(parts.beats, '1. keep  ');
  assert.deepEqual(h.tabRequests, ['notes']);
});

function splitEditor(h, source) {
  return h.mount(h.fullEditor, {
    entities: [version, { type: 'scene', id: 'scene', title: 'Scene' }],
    edges: [], bodies: { 'scene::v1': source }, revisions: { 'scene::v1': 'r0' },
    frontmatterLines: {}, storyPath: '/story', entityId: 'scene::v1',
    onReload: async () => {}, onContentSaved: () => {},
  });
}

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
  const proseField = () => editor.find(node => node.type === 'SceneVersionFields').props;
  proseField().onFieldChange('prose', newProse);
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
  const editor = splitEditor(h, base.replace('base prose', original));
  const proseField = () => editor.find(node => node.type === 'SceneVersionFields').props;
  proseField().onSplitMarker(0, 2, original);
  editor.render();
  proseField().onFieldChange('prose', original.replace('---\n\n', ''));
  editor.render();

  await confirmSceneSplit(editor);

  assert.equal(h.writes.length, 0);
  assert.equal(h.splitCommands.length, 0);
  assert.equal(editor.find(node => node.props?.role === 'alert').props.children, 'editor.splitSourceChanged');
});

test('partial edits retain actual field line offsets for legacy separator layouts', () => {
  const body = '# Prefix\n## Beats\n1. beat\n\n## Ausformulierung\nprose\n\n## Notizen\nnote';
  assert.equal(fields.editableSceneVersionLineOffsets(body).beats, 2);
  assert.equal(fields.editableSceneVersionLineOffsets(body).prose, 5);
  assert.equal(fields.editableSceneVersionLineOffsets(body).notes, 8);
  const next = fields.replaceSceneVersionField(body, 'notes', 'new note');
  assert.equal(fields.editableSceneVersionLineOffsets(next).prose, 5);
});

for (const readingMode of [true, false]) {
  test(`scene-row keyboard shortcuts leave child controls usable (${readingMode ? 'manuscript' : 'chapter'})`, () => {
    const h = harness(); let toggles = 0;
    const card = h.mount(h.prose, h.proseProps({ readingMode, onToggleCollapsed: () => toggles++ }));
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
}
