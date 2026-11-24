const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function harness() {
  let index = 0, effects = [], props = { active: false, onOpen() {}, storyPath: 'story-a', refreshKey: 0 };
  const slots = [], timers = new Map(), events = new Map(), calls = [];
  let timerId = 0;
  const equal = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    useState(initial) {
      const i = index++;
      if (!slots[i]) slots[i] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }];
    },
    useRef(initial) {
      const i = index++;
      if (!slots[i]) slots[i] = { value: { current: initial } };
      return slots[i].value;
    },
    useCallback(fn, deps) {
      const i = index++;
      if (!slots[i] || !equal(slots[i].deps, deps)) slots[i] = { deps, value: fn };
      return slots[i].value;
    },
    useEffect(fn, deps) {
      const i = index++;
      if (!slots[i] || !equal(slots[i].deps, deps)) effects.push(() => {
        slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: fn() };
      });
    },
  };
  const jsx = (type, props) => ({ type, props });
  const dependencies = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-i18next': { useTranslation: () => ({ t: key => key }) },
    'lucide-react': { History: 'icon' },
    '../lib/draftStore': { editorDraftStore: {} },
    '../runtime/tauri': { invoke(command, args) {
      assert.equal(command, 'git_has_changes');
      return new Promise((resolve, reject) => calls.push({ args, resolve, reject }));
    } },
  };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(`${__dirname}/../src/components/HistoryNavItem.tsx`, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2021 },
  }).outputText, { exports, require: name => dependencies[name], window: {
    setTimeout(fn) { const id = ++timerId; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener(name, fn) { events.set(name, fn); },
    removeEventListener(name, fn) { if (events.get(name) === fn) events.delete(name); },
  } });
  function render(next = props) {
    props = next; index = 0; effects = [];
    const tree = exports.default(props);
    for (const effect of effects) effect();
    return tree;
  }
  render();
  return { calls, render, focus: () => events.get('focus')(),
    runTimer() { const [id, fn] = timers.entries().next().value; timers.delete(id); return fn(); } };
}

test('slow Git status checks coalesce refreshes and recheck changes received in flight', async () => {
  const h = harness();
  const first = h.runTimer();
  await h.focus(); await h.focus();
  h.render({ active: false, onOpen() {}, storyPath: 'story-a', refreshKey: 1 }); await h.runTimer();
  assert.equal(h.calls.length, 1);
  h.calls[0].resolve(false); await first;
  h.render();
  const trailing = h.runTimer();
  assert.equal(h.calls.length, 2);
  h.calls[1].resolve(true); await trailing;
  assert.ok(h.render());
});

test('a Git result from the previous story cannot set the current story status', async () => {
  const h = harness();
  const first = h.runTimer();
  h.render({ active: false, onOpen() {}, storyPath: 'story-b', refreshKey: 1 }); await h.runTimer();
  h.calls[0].resolve(true); await first;
  assert.equal(h.render(), null);
  const trailing = h.runTimer();
  assert.equal(h.calls[1].args.path, 'story-b');
  h.calls[1].resolve(false); await trailing;
  assert.ok(h.render());
});

test('a failed check releases the next requested refresh', async () => {
  const h = harness();
  const first = h.runTimer(); await h.focus();
  h.calls[0].reject(new Error('read failed')); await first;
  assert.equal(h.render(), null);
  const trailing = h.runTimer();
  assert.equal(h.calls.length, 2);
  h.calls[1].resolve(false); await trailing;
  assert.ok(h.render());
});

test('switching stories hides the previous story status until the new check finishes', async () => {
  const h = harness();
  const first = h.runTimer();
  h.calls[0].resolve(true); await first;
  assert.ok(h.render(), 'story a shows its status');
  h.render({ active: false, onOpen() {}, storyPath: 'story-b', refreshKey: 1 });
  assert.equal(h.render({ active: false, onOpen() {}, storyPath: 'story-b', refreshKey: 1 }), null, 'no stale status from story a');
  const check = h.runTimer();
  assert.equal(h.calls[1].args.path, 'story-b');
  h.calls[1].resolve(false); await check;
  assert.ok(h.render({ active: false, onOpen() {}, storyPath: 'story-b', refreshKey: 1 }));
});
