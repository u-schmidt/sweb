const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/navHistory.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { EMPTY_HISTORY, MAX_STATIONS, pushStation, stepBack, stepForward } = exports_;
const plain = (v) => JSON.parse(JSON.stringify(v));
const at = (view, entityId = null) => ({ view, entityId });

test('jumps add stations; going back and forward walks them like a browser', () => {
  let h = EMPTY_HISTORY;
  h = pushStation(h, at('story'), at('characters', 'c1'));
  h = pushStation(h, at('characters', 'c1'), at('locations', 'l1'));
  h = pushStation(h, at('locations', 'l1'), at('timeline'));
  assert.deepEqual(plain(h.back), [at('story'), at('characters', 'c1'), at('locations', 'l1')]);

  // Two back from the timeline: the characters page; forward holds what was passed.
  const back2 = stepBack(h, at('timeline'), 2);
  assert.deepEqual(plain(back2.target), at('characters', 'c1'));
  assert.deepEqual(plain(back2.history), { back: [at('story')], forward: [at('timeline'), at('locations', 'l1')] });

  // One forward: the places again, then the timeline is the next forward.
  const fwd = stepForward(back2.history, at('characters', 'c2'));
  assert.deepEqual(plain(fwd.target), at('locations', 'l1'));
  assert.deepEqual(plain(fwd.history), { back: [at('story'), at('characters', 'c2')], forward: [at('timeline')] });

  // A new jump drops the forward part.
  const jumped = pushStation(fwd.history, at('locations', 'l1'), at('images'));
  assert.deepEqual(plain(jumped.forward), []);
  assert.equal(stepBack(EMPTY_HISTORY, at('story')), null);
  assert.equal(stepForward(h, at('timeline')), null);
});

test('staying put adds nothing, repeats are not stacked and the list is capped', () => {
  let h = pushStation(EMPTY_HISTORY, at('story'), at('story'));
  assert.deepEqual(plain(h), { back: [], forward: [] });
  h = pushStation(h, at('editor', 's1'), at('characters'));
  h = pushStation(h, at('editor', 's1'), at('locations'));
  assert.deepEqual(plain(h.back), [at('editor', 's1')]);
  for (let i = 0; i < MAX_STATIONS + 10; i++) h = pushStation(h, at('v', String(i)), at('v', String(i + 1)));
  assert.equal(h.back.length, MAX_STATIONS);
});
