const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/imageFilter.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { filterImages, sortImages, countByType, buildSearchText } = exports_;

const img = (hash, filename, created_at) => ({ hash, filename, created_at, path: hash, thumb_path: hash });
const images = [img('a', 'ben-1.png', 30), img('b', 'dock.png', 10), img('c', 'skizze-10.png', 20), img('d', 'skizze-2.png', 40)];
const usage = new Map([
  ['a', [{ entityId: 'ben', type: 'character', title: 'Ben Lorenz', cover: true }, { entityId: 'landing', type: 'scene', title: 'Die Landung', cover: true }]],
  ['b', [{ entityId: 'dock', type: 'location', title: 'Hafen Dock', cover: true }, { entityId: 'ben', type: 'character', title: 'Ben Lorenz', cover: false }]],
]);
const plain = (value) => JSON.parse(JSON.stringify(value));
const hashes = (list) => plain(list.map((i) => i.hash));

test('scope splits used, unused and all images', () => {
  assert.deepEqual(hashes(filterImages(images, usage, { scope: 'story', types: [], query: '' })), ['a', 'b']);
  assert.deepEqual(hashes(filterImages(images, usage, { scope: 'unused', types: [], query: '' })), ['c', 'd']);
  assert.equal(filterImages(images, usage, { scope: 'pool', types: [], query: '' }).length, 4);
});

test('types keep images hanging on at least one entry of a chosen type', () => {
  assert.deepEqual(hashes(filterImages(images, usage, { scope: 'story', types: ['location'], query: '' })), ['b']);
  assert.deepEqual(hashes(filterImages(images, usage, { scope: 'story', types: ['location', 'scene'], query: '' })), ['a', 'b']);
});

test('the query matches entry titles and file names, every word, ignoring case and accents', () => {
  assert.deepEqual(hashes(filterImages(images, usage, { scope: 'pool', types: [], query: 'ben' })), ['a', 'b']);
  assert.deepEqual(hashes(filterImages(images, usage, { scope: 'pool', types: [], query: 'ben dock' })), ['b']);
  assert.deepEqual(hashes(filterImages(images, usage, { scope: 'pool', types: [], query: 'SKIZZE' })), ['c', 'd']);
  assert.deepEqual(hashes(filterImages(images, usage, { scope: 'pool', types: [], query: 'landúng' })), ['a']);
});

test('sorting by date, natural file name and number of uses', () => {
  assert.deepEqual(hashes(sortImages(images, usage, 'newest')), ['d', 'a', 'c', 'b']);
  assert.deepEqual(hashes(sortImages(images, usage, 'oldest')), ['b', 'c', 'a', 'd']);
  assert.deepEqual(hashes(sortImages(images, usage, 'name')), ['a', 'b', 'd', 'c']);
  assert.deepEqual(hashes(sortImages(images, usage, 'uses')), ['a', 'b', 'd', 'c']);
});

test('a name sorts before the same name with a suffix', () => {
  const list = [img('x', 'tom-portrait-2.png', 1), img('y', 'tom-portrait.png', 2)];
  assert.deepEqual(hashes(sortImages(list, new Map(), 'name')), ['y', 'x']);
});

test('type counts count each image once per type', () => {
  assert.deepEqual(plain([...countByType(images, usage)].sort()), [['character', 2], ['location', 1], ['scene', 1]]);
});

test('extra text such as a cull prompt is searched too, combined with the other words', () => {
  const prompts = { b: 'Comic style harbour at night', c: 'blue coat, brick workshop' };
  const promptOf = (image) => prompts[image.hash];
  assert.deepEqual(hashes(filterImages(images, usage, { scope: 'pool', types: [], query: 'harbour' }, promptOf)), ['b']);
  assert.deepEqual(hashes(filterImages(images, usage, { scope: 'pool', types: [], query: 'skizze coat' }, promptOf)), ['c']);
  // Without the extra text the prompt is not searched.
  assert.deepEqual(hashes(filterImages(images, usage, { scope: 'pool', types: [], query: 'harbour' })), []);
});

test('prepared search text gives the same result as searching on the fly', () => {
  const prompts = { b: 'Comic style harbour at night' };
  const promptOf = (image) => prompts[image.hash];
  const prepared = buildSearchText(images, usage, promptOf);
  for (const query of ['harbour', 'ben dock', 'skizze', 'landúng', '']) {
    const filter = { scope: 'pool', types: [], query };
    assert.deepEqual(hashes(filterImages(images, usage, filter, promptOf, prepared)), hashes(filterImages(images, usage, filter, promptOf)));
  }
});
