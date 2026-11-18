const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/storyImages.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { locationCover, sceneImage, eventImage } = exports_;
const plain = (value) => JSON.parse(JSON.stringify(value));

const entities = [
  { type: 'location', id: 'bar', title: 'Bar', images: ['bar-img'] },
  { type: 'location', id: 'lager', title: 'Lager', parent: 'bar', images: [] },
  { type: 'location', id: 'dock', title: 'Dock', images: ['dock-img', 'dock-2'] },
  { type: 'location', id: 'leer', title: 'Leer' },
  { type: 'location', id: 'a', title: 'A', parent: 'b' },
  { type: 'location', id: 'b', title: 'B', parent: 'a' },
  { type: 'scene', id: 's1', title: 'S1', location: 'lager' },
  { type: 'scene', id: 's2', title: 'S2', location: 'dock', images: ['s2-img'] },
  { type: 'scene', id: 's3', title: 'S3', location: 'dock' },
  { type: 'scene', id: 's4', title: 'S4', location: 'leer' },
  { type: 'event', id: 'e1', title: 'E1' },
  { type: 'event', id: 'e2', title: 'E2', images: ['e2-img'] },
];
const byId = new Map(entities.map((e) => [e.id, e]));

test('a place without its own image uses the parent place, and loops end', () => {
  assert.equal(locationCover('lager', byId), 'bar-img');
  assert.equal(locationCover('leer', byId), null);
  assert.equal(locationCover('a', byId), null);
  assert.equal(locationCover('missing', byId), null);
});

test('a scene shows its own cover, otherwise its place as inherited', () => {
  assert.deepEqual(plain(sceneImage(byId.get('s2'), byId)), { hashes: ['s2-img'], inherited: false });
  assert.deepEqual(plain(sceneImage(byId.get('s1'), byId)), { hashes: ['bar-img'], inherited: true });
  assert.equal(sceneImage(byId.get('s4'), byId), null);
});

test('an event shows its own cover, otherwise the distinct images of its scenes', () => {
  assert.deepEqual(plain(eventImage(byId.get('e2'), ['s1'], byId)), { hashes: ['e2-img'], inherited: false });
  assert.deepEqual(plain(eventImage(byId.get('e1'), ['s1', 's2', 's3', 's4'], byId)), { hashes: ['bar-img', 's2-img', 'dock-img'], inherited: true });
  assert.deepEqual(plain(eventImage(byId.get('e1'), ['s1', 's1', 's3'], byId)), { hashes: ['bar-img', 'dock-img'], inherited: true });
  assert.equal(eventImage(byId.get('e1'), ['s4'], byId), null);
  assert.deepEqual(plain(eventImage(byId.get('e1'), ['s1', 's3'], byId, 1)), { hashes: ['bar-img'], inherited: true });
});
