const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/imageFrames.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { normalizeFrame, isDefaultFrame, focusFromClick, frameStyle } = exports_;
const plain = (v) => JSON.parse(JSON.stringify(v));

test('frames are clamped and rounded', () => {
  assert.deepEqual(plain(normalizeFrame({ focus: [120.4, -3], zoom: 2.26 })), { focus: [100, 0], zoom: 2.3 });
  assert.deepEqual(plain(normalizeFrame({ focus: [NaN, 40], zoom: 9 })), { focus: [50, 40], zoom: 4 });
  assert.equal(isDefaultFrame({ focus: [50, 50], zoom: 1 }), true);
  assert.equal(isDefaultFrame({ focus: [50, 50], zoom: 1.5 }), false);
});

test('a click becomes a focus point in percent of the image', () => {
  assert.deepEqual(plain(focusFromClick(50, 30, 200, 300)), [25, 10]);
  assert.deepEqual(plain(focusFromClick(10, 10, 0, 0)), [50, 50]);
});

test('style: no change for the middle, focus everywhere, zoom only where asked', () => {
  assert.equal(frameStyle(undefined), undefined);
  assert.equal(frameStyle({ focus: [50, 50], zoom: 1 }), undefined);
  assert.deepEqual(plain(frameStyle({ focus: [52, 18], zoom: 2 })), { objectPosition: '52% 18%' });
  assert.deepEqual(plain(frameStyle({ focus: [52, 18], zoom: 2 }, true)), { objectPosition: '52% 18%', transform: 'scale(2)', transformOrigin: '52% 18%' });
});
