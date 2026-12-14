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
  const storage = memoryStorage(), first = fixture(storage), d = first.store.open('/story', 'scene::beats', 'base');
  d.configure(async () => { throw Error('offline disk'); }); d.edit('recover me'); await d.flush();
  const second = fixture(storage), recovered = second.store.open('/story', 'scene::beats', 'base');
  assert.equal(recovered.snapshot().body, 'recover me'); assert.match(recovered.snapshot().error, /offline disk/);
  assert.equal(second.store.open('/other', 'scene::beats', 'other').snapshot().body, 'other');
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


test('revision acknowledgements become the base of subsequent serialized writes', async () => {
  const f = fixture(memoryStorage()), d = f.store.open('/story', 'a', 'base', 'r0'); const writes = []; let finish;
  d.configure((body, revision) => { writes.push([body, revision]); return writes.length === 1 ? new Promise(resolve => { finish = resolve; }) : Promise.resolve('r2'); });
  d.edit('first'); const pending = d.flush(); await settle(); d.edit('latest'); finish('r1'); await pending;
  assert.deepEqual(writes, [['first', 'r0'], ['latest', 'r1']]);
  d.edit('third'); await d.flush(); assert.deepEqual(writes[2], ['third', 'r2']);
});

test('backend conflicts retain the latest draft, pause writes, and retry against the chosen revision', async () => {
  const storage = memoryStorage(), f = fixture(storage), d = f.store.open('/story', 'a', 'base', 'r0'); let calls = 0;
  d.configure(async () => { calls++; throw { kind: 'conflict', message: 'changed', current: { body: 'external', revision: 'r1' } }; });
  d.edit('local'); assert.equal(await d.flush(), false);
  assert.equal(d.snapshot().status, 'conflict'); assert.equal(d.snapshot().body, 'local');
  assert.equal(d.snapshot().externalChange, 'external'); assert.equal(d.snapshot().externalRevision, 'r1');
  await f.tick(); assert.equal(await d.flush(), false); assert.equal(calls, 1);
  d.keepLocal(); d.configure(async (body, revision) => { assert.equal(body, 'local'); assert.equal(revision, 'r1'); return 'r2'; });
  assert.equal(await d.flush(), true); assert.equal(storage.values.size, 0);
});

test('a second external change during explicit retry produces another conflict', async () => {
  const f = fixture(memoryStorage()), d = f.store.open('/story', 'a', 'base', 'r0');
  d.edit('local'); d.observe('external', 'r1'); d.keepLocal();
  d.configure(async (body, revision) => { assert.equal(revision, 'r1'); throw { kind: 'conflict', current: { body: 'external again', revision: 'r2' } }; });
  assert.equal(await d.flush(), false); assert.equal(d.snapshot().body, 'local');
  assert.equal(d.snapshot().externalRevision, 'r2');
});

test('metadata-only revisions become the new base of dirty and clean drafts', async () => {
  const f = fixture(memoryStorage()), d = f.store.open('/story', 'a', 'base', 'r0');
  d.edit('local'); f.store.restoreStory('/story', { a: 'base' }, { a: 'metadata changed' });
  assert.equal(d.snapshot().status, 'pending'); assert.equal(d.snapshot().body, 'local');
  const writes = []; d.configure(async (body, revision) => { writes.push([body, revision]); return 'r2'; });
  await f.tick(); assert.deepEqual(writes, [['local', 'metadata changed']]);
  const { resetVersion } = d.snapshot();
  d.observe('local', 'metadata changed again');
  assert.equal(d.snapshot().resetVersion, resetVersion, 'an open editor keeps its cursor');
  d.edit('newer'); await d.flush(); assert.deepEqual(writes[1], ['newer', 'metadata changed again']);
});

test('a save refused for a metadata change alone is repeated against the new revision', async () => {
  const storage = memoryStorage(), f = fixture(storage), d = f.store.open('/story', 'a', 'base', 'r0'); const writes = [];
  d.configure(async (body, revision) => {
    writes.push([body, revision]);
    if (revision !== 'r1') throw { kind: 'conflict', current: { body: 'base', revision: 'r1' } };
    return 'r2';
  });
  d.edit('local'); assert.equal(await d.flush(), true);
  assert.deepEqual(writes, [['local', 'r0'], ['local', 'r1']]);
  assert.equal(d.snapshot().status, 'saved'); assert.equal(storage.values.size, 0);
});

test('a metadata change after a text with a final newline was saved is no text change', async () => {
  const f = fixture(memoryStorage()), d = f.store.open('/story', 'a', 'base', 'r0');
  d.configure(async () => 'r1'); d.edit('local\n'); await d.flush();
  d.observe('local', 'r2'); assert.equal(d.snapshot().body, 'local\n'); assert.equal(d.snapshot().status, 'saved');
  d.edit('local\nmore'); d.observe('local', 'r3'); assert.equal(d.snapshot().status, 'pending');
  d.observe('foreign', 'r4'); assert.equal(d.snapshot().status, 'conflict');
});

test('restart recovery continues after a metadata change when the disk text is unchanged', async () => {
  const storage = memoryStorage(), f = fixture(storage), d = f.store.open('/story', 'a', 'base', 'r0'); d.edit('local');
  const next = fixture(storage), recovered = next.store.open('/story', 'a', 'base', 'r1');
  assert.equal(recovered.snapshot().status, 'pending'); assert.equal(recovered.snapshot().body, 'local');
  recovered.configure(async (body, revision) => { assert.equal(revision, 'r1'); return 'r2'; });
  assert.equal(await recovered.flush(), true);
});

test('the watcher may report a save, or a later metadata change, before the write receipt', async () => {
  for (const watcherRevision of ['r1', 'external metadata']) {
    const f = fixture(memoryStorage()), d = f.store.open('/story', 'a', 'base', 'r0'); let finish;
    d.configure(() => new Promise(resolve => { finish = resolve; }));
    d.edit('local'); const pending = d.flush(); await settle(); d.observe('local', watcherRevision); finish('r1');
    assert.equal(await pending, true); assert.equal(d.snapshot().status, 'saved');
    d.configure(async (body, revision) => { assert.equal(revision, watcherRevision); return 'r2'; });
    d.edit('more'); assert.equal(await d.flush(), true);
  }
});

test('structured IO errors remain readable and retain the local draft', async () => {
  const f = fixture(memoryStorage()), d = f.store.open('/story', 'a', 'base', 'r0');
  d.configure(async () => { throw { kind: 'io', message: 'file deleted', current: null }; });
  d.edit('local'); assert.equal(await d.flush(), false);
  assert.equal(d.snapshot().error, 'file deleted'); assert.equal(d.snapshot().body, 'local');
});

test('a rejected write keeps its code and parameters when recovering a draft', async () => {
  const storage = memoryStorage();
  const draft = fixture(storage).store.open('/story', 'a', 'base', 'r0');
  const failure = { code: 'permission_denied', path: '/story/a.md', kind: 'io', current: null };
  draft.configure(async () => { throw Object.assign(new Error('translated'), { failure }); });
  draft.edit('local');
  assert.equal(await draft.flush(), false);

  const recovered = fixture(storage).store.open('/story', 'a', 'base', 'r0').snapshot();
  assert.equal(recovered.body, 'local');
  assert.equal(recovered.status, 'error');
  assert.equal(recovered.error.code, 'permission_denied');
  assert.equal(recovered.error.path, '/story/a.md');
});


test('watcher body normalization before acknowledgement does not create a false conflict', async () => {
  const f = fixture(memoryStorage()), d = f.store.open('/story', 'a', 'base', 'r0'); let finish;
  d.configure(() => new Promise(resolve => { finish = resolve; }));
  d.edit('local\n'); const pending = d.flush(); await settle(); d.observe('local', 'r1'); finish('r1');
  assert.equal(await pending, true); assert.equal(d.snapshot().status, 'saved'); assert.equal(d.snapshot().body, 'local\n');
});

test('an external revision during a write stops queued newer edits after acknowledgement', async () => {
  const f = fixture(memoryStorage()), d = f.store.open('/story', 'a', 'base', 'r0'); let finish; let writes = 0;
  d.configure(() => { writes++; return new Promise(resolve => { finish = resolve; }); });
  d.edit('first'); const pending = d.flush(); await settle(); d.edit('latest'); d.observe('external', 'external revision');
  finish('r1'); assert.equal(await pending, false); assert.equal(writes, 1);
  assert.equal(d.snapshot().body, 'latest'); assert.equal(d.snapshot().externalChange, 'external');
});
