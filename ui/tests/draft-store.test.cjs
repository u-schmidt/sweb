const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
function load(name, deps = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib', name), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText;
  vm.runInNewContext(code, { exports, require: key => deps[key], setTimeout, clearTimeout });
  return exports;
}
const identity = load('editorDraft.ts');
const { EditorDraftStore } = load('draftStore.ts', { './editorDraft': identity });
const settle = async () => { for (let n = 0; n < 8; n++) await Promise.resolve(); };
function fixture(storage) {
  const timers = new Map(); let counter = 0;
  const store = new EditorDraftStore({ storage, schedule(fn) { const id = ++counter; timers.set(id, fn); return id; }, cancel(id) { timers.delete(id); } });
  return { store, timers, async tick() { const pending = [...timers.values()]; timers.clear(); return Promise.all(pending.map(fn => fn())); } };
}
function memoryStorage() {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}

test('failure retains latest text and error through reopen and explicit retry', async () => {
  const storage = memoryStorage(), f = fixture(storage), draft = f.store.open('/story', 'a', 'base');
  draft.configure(async () => { throw Error('disk full'); }); draft.edit('draft');
  assert.equal(await draft.flush(), false);
  const reopened = f.store.open('/story', 'a', 'base');
  assert.equal(reopened, draft); assert.equal(reopened.snapshot().body, 'draft');
  assert.match(reopened.snapshot().error, /disk full/);
  assert.equal(storage.values.size, 1);
  reopened.configure(async () => {});
  assert.equal(await reopened.flush(), true); assert.equal(reopened.snapshot().status, 'saved');
  assert.equal(storage.values.size, 0);
});

test('in-flight saves serialize and flush the latest edits without an older write winning', async () => {
  const f = fixture(memoryStorage()), d = f.store.open('/story', 'a', 'base');
  const writes = []; let finish;
  d.configure(body => { writes.push(body); return writes.length === 1 ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(); });
  d.edit('first'); const pending = d.flush(); await settle();
  d.edit('second'); d.edit('latest');
  const joined = d.flush(); assert.equal(joined, pending); assert.deepEqual(writes, ['first']);
  finish(); assert.equal(await pending, true);
  assert.deepEqual(writes, ['first', 'latest']); assert.equal(d.snapshot().body, 'latest');
  assert.equal(d.snapshot().status, 'saved');
});

test('failure during a queued save retains the newer draft rather than the attempted body', async () => {
  const f = fixture(memoryStorage()), d = f.store.open('/story', 'a', 'base'); let fail;
  d.configure(() => new Promise((resolve, reject) => { fail = reject; }));
  d.edit('first'); const pending = d.flush(); await settle(); d.edit('newest'); fail(Error('write failed'));
  assert.equal(await pending, false); assert.equal(d.snapshot().body, 'newest');
  assert.equal(d.snapshot().status, 'error'); assert.equal(f.timers.size, 0);
});

test('a new store recovers unsaved text and errors after restart', async () => {
  const storage = memoryStorage(), first = fixture(storage), d = first.store.open('/story', 'scene::v1', 'base');
  d.configure(async () => { throw Error('offline disk'); }); d.edit('recover me'); await d.flush();
  const second = fixture(storage), recovered = second.store.open('/story', 'scene::v1', 'base');
  assert.equal(recovered.snapshot().body, 'recover me'); assert.match(recovered.snapshot().error, /offline disk/);
  assert.equal(second.store.open('/other', 'scene::v1', 'other').snapshot().body, 'other');
});

test('recovery against changed disk content pauses writes and preserves both choices', async () => {
  const storage = memoryStorage(), f = fixture(storage), d = f.store.open('/story', 'a', 'old base');
  d.edit('local draft');
  const next = fixture(storage), recovered = next.store.open('/story', 'a', 'external edit');
  let writes = 0; recovered.configure(async () => { writes++; });
  assert.equal(recovered.snapshot().status, 'conflict'); assert.equal(await recovered.flush(), false);
  assert.equal(writes, 0); assert.equal(recovered.snapshot().body, 'local draft');
  assert.equal(recovered.snapshot().externalChange, 'external edit');
  recovered.keepLocal(); assert.equal(await recovered.flush(), true); assert.equal(writes, 1);
});

test('quota failure remains visible and does not discard the session draft', () => {
  const storage = { getItem: () => null, setItem() { throw Error('quota exceeded'); }, removeItem() {} };
  const f = fixture(storage), d = f.store.open('/story', 'a', 'base'); d.edit('keep in memory');
  assert.match(d.snapshot().recoveryError, /quota exceeded/);
  assert.equal(f.store.open('/story', 'a', 'base').snapshot().body, 'keep in memory');
});

test('reverting text while a save runs still preserves a recovery copy and writes the final text', async () => {
  const storage = memoryStorage(), f = fixture(storage), d = f.store.open('/story', 'a', 'base');
  const writes = []; let finish;
  d.configure(body => { writes.push(body); return writes.length === 1 ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(); });
  d.edit('temporary'); const pending = d.flush(); await settle(); d.edit('base');
  assert.equal(storage.values.size, 1); finish(); await pending;
  assert.deepEqual(writes, ['temporary', 'base']); assert.equal(storage.values.size, 0);
});

test('observing an external change cancels scheduled autosave and adoption clears the local copy', async () => {
  const storage = memoryStorage(), f = fixture(storage), d = f.store.open('/story', 'a', 'base');
  let writes = 0; d.configure(async () => { writes++; }); d.edit('local'); d.observe('external');
  await f.tick(); assert.equal(writes, 0); assert.equal(d.snapshot().status, 'conflict');
  d.adoptExternal(); assert.equal(d.snapshot().body, 'external'); assert.equal(storage.values.size, 0);
});

test('reopening with the old prop echo does not replace successfully saved text', async () => {
  const f = fixture(memoryStorage()), d = f.store.open('/story', 'a', 'base');
  d.configure(async () => {}); d.edit('saved draft'); await d.flush();
  d.observe('base'); assert.equal(d.snapshot().body, 'saved draft');
  d.observe('saved draft'); d.observe('external'); assert.equal(d.snapshot().body, 'external');
});


test('story reload discovers recovery copies before their editors are opened', () => {
  const storage = memoryStorage(), first = fixture(storage);
  first.store.open('/story', 'a', 'base').edit('recovered');
  const next = fixture(storage); let notices = 0;
  next.store.subscribe(() => notices++);
  next.store.restoreStory('/story', { a: 'base', b: 'other' });
  assert.equal(notices, 1);
  assert.equal(next.store.unsaved('/story').length, 1);
  assert.equal(next.store.unsaved('/story')[0].entityKey, 'a');
  assert.equal(next.store.unsaved('/story')[0].snapshot.body, 'recovered');
});

test('story reload pauses a background draft when its file changes externally', async () => {
  const f = fixture(memoryStorage()), d = f.store.open('/story', 'a', 'base');
  let writes = 0; d.configure(async () => { writes++; }); d.edit('local');
  f.store.restoreStory('/story', { a: 'external' });
  await f.tick(); assert.equal(writes, 0);
  assert.equal(f.store.unsaved('/story')[0].snapshot.status, 'conflict');
});

test('an external change observed during a write remains a conflict after acknowledgement', async () => {
  const f = fixture(memoryStorage()), d = f.store.open('/story', 'a', 'base'); let finish;
  d.configure(() => new Promise(resolve => { finish = resolve; }));
  d.edit('local'); const pending = d.flush(); await settle(); d.observe('external');
  finish(); assert.equal(await pending, false);
  assert.equal(d.snapshot().status, 'conflict');
  assert.equal(d.snapshot().body, 'local'); assert.equal(d.snapshot().externalChange, 'external');
});
