const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/cullFilter.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { applyCullFilter, cullFilterActive, sortByCull, countCull, splitCullArchive, NO_CULL_FILTER } = exports_;

const img = (hash, created_at = 0) => ({ hash, path: hash, thumb_path: hash, filename: hash, created_at });
const images = [img('a', 1), img('b', 2), img('c', 3), img('d', 4), img('local', 5)];
const info = (hash, project, rating, grade, collections = []) => ({ hash, cull_id: 1, project, rating, grade, collections, prompt: null, model: null });
const cull = new Map([
  ['a', info('a', 'Demo 01', 4, 6, ['sweb'])],
  ['b', info('b', 'Demo 01', null, 9)],
  ['c', info('c', 'Comic', 3, 5, ['alien'])],
  ['d', info('d', 'Comic', 2, 8, ['sweb', 'alien'])],
]);
const plain = (value) => JSON.parse(JSON.stringify(value));
const hashes = (list) => plain(list.map((i) => i.hash));
const filter = (patch) => ({ ...NO_CULL_FILTER, ...patch });

test('without a cull filter every image stays, including ones cull does not know', () => {
  assert.equal(cullFilterActive(NO_CULL_FILTER), false);
  assert.deepEqual(hashes(applyCullFilter(images, cull, NO_CULL_FILTER)), ['a', 'b', 'c', 'd', 'local']);
});

test('separates archived pool candidates by hash and keeps unknown images active', () => {
  const withArchive = new Map(cull);
  withArchive.set('b', { ...withArchive.get('b'), archived: true });
  const { active, archived } = splitCullArchive(images, withArchive);
  assert.deepEqual(hashes(active), ['a', 'c', 'd', 'local']);
  assert.deepEqual(hashes(archived), ['b']);
  assert.equal(images.length, 5);
  assert.equal(splitCullArchive(images, cull).active, images);
});

test('projects and collections combine with "or" inside a group and "and" across groups', () => {
  assert.deepEqual(hashes(applyCullFilter(images, cull, filter({ projects: ['Comic'] }))), ['c', 'd']);
  assert.deepEqual(hashes(applyCullFilter(images, cull, filter({ projects: ['Comic', 'Demo 01'] }))), ['a', 'b', 'c', 'd']);
  assert.deepEqual(hashes(applyCullFilter(images, cull, filter({ collections: ['sweb'] }))), ['a', 'd']);
  assert.deepEqual(hashes(applyCullFilter(images, cull, filter({ projects: ['Comic'], collections: ['sweb'] }))), ['d']);
});

test('minimum stars keeps only rated images; the AI grade is a separate minimum', () => {
  assert.deepEqual(hashes(applyCullFilter(images, cull, filter({ minStars: 3 }))), ['a', 'c']);
  assert.deepEqual(hashes(applyCullFilter(images, cull, filter({ minGrade: 8 }))), ['b', 'd']);
  assert.deepEqual(hashes(applyCullFilter(images, cull, filter({ projects: ['Comic'], minStars: 3 }))), ['c']);
});

test('"best first" orders by stars, then by AI grade; unknown values go last', () => {
  assert.deepEqual(hashes(sortByCull(images, cull, 'best')), ['a', 'c', 'd', 'b', 'local']);
  assert.deepEqual(hashes(sortByCull(images, cull, 'grade')), ['b', 'd', 'a', 'c', 'local']);
});

test('counts per project and collection only include images cull knows', () => {
  const { projects, collections } = countCull(images, cull);
  assert.deepEqual(plain([...projects]), [['Demo 01', 2], ['Comic', 2]]);
  assert.deepEqual(plain([...collections]), [['sweb', 2], ['alien', 2]]);
});
