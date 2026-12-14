const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const state = require('@codemirror/state');
function load(file, deps = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText, { exports, require: key => deps[key] });
  return exports;
}
const plain = value => JSON.parse(JSON.stringify(value));
const sceneText = load('sceneText.ts');
const beats = load('inlineBeats.ts', { './sceneText': sceneText });
const { beatLines } = load('beatLines.ts', { '@codemirror/state': state, '@codemirror/view': require('@codemirror/view'), './inlineBeats': beats });
const manuscript = load('manuscriptChapter.ts', { './sceneText': sceneText, './inlineBeats': beats });
const { sceneNeighbours } = load('sceneNeighbours.ts', { './manuscriptChapter': manuscript });
const characters = [
  { type: 'character', id: 'mara', title: 'Mara Lind' },
  { type: 'character', id: 'nils', title: 'Nils Lind', aliases: ['Der Wart'] },
];

test('a beat is a whole line, with an optional name', () => {
  assert.deepEqual(plain(beats.parseBeat('%% @Mara: Das Fernrohr klemmt %%')), { name: 'Mara', text: 'Das Fernrohr klemmt', from: 10, to: 29 });
  assert.equal(beats.parseBeat('%% Um 14:02 klingelt es %%').name, null);
  assert.deepEqual(plain(beats.parseBeat('%%  %%')), { name: null, text: '', from: 3, to: 3 });
  assert.equal(beats.parseBeat('%%Kurz%%\r').text, 'Kurz');
  assert.equal(beats.parseBeat('Text %% Kommentar %%'), null);
  assert.equal(beats.parseBeat('%% offen'), null);
});

test('a space typed at the end of a beat belongs to its text', () => {
  assert.equal(beats.parseBeat('%% Das  %%').text, 'Das ');
});

test('beats are no part of the story text or its word count', () => {
  const text = '%% Plan %%\nEins zwei.\n\n%% @Mara: Weiter %%\nDrei.';
  assert.equal(beats.proseOf(text), 'Eins zwei.\n\nDrei.');
  assert.equal(manuscript.buildManuscript([{ id: 'a' }], { a: text })[0].words, 3);
});

test('names are found by title, alias, id or a unique word', () => {
  const id = name => beats.characterNamed(characters, name)?.id;
  assert.deepEqual([id('mara lind'), id('Der Wart'), id('nils'), id('Mara'), id('Lind'), id('Ida')], ['mara', 'nils', 'nils', 'mara', undefined, undefined]);
  assert.equal(beats.beatName(characters, { id: 'x', title: 'Dr: X' }), 'x');
});

test('the flow lists beats and passages without one, and carries the focus on', () => {
  const text = 'Die Kuppel steht offen.\n\n---\n\n%% @Nils: Nils sucht die Linse %%\nEr kramt.\nLange.\n\n%% Nichts zu finden %%\n\n---\n\nAm Morgen.';
  assert.deepEqual(plain(beats.sceneFlow(text, 'mara', characters)), [
    { line: 0, isBeat: false, text: 'Die Kuppel steht offen.', focus: 'mara', words: 4, afterBreak: false },
    { line: 4, isBeat: true, text: 'Nils sucht die Linse', focus: 'nils', words: 3, afterBreak: true },
    { line: 8, isBeat: true, text: 'Nichts zu finden', focus: 'nils', words: 0, afterBreak: false },
    { line: 12, isBeat: false, text: 'Am Morgen.', focus: 'nils', words: 2, afterBreak: true },
  ]);
});

test('search hits are numbered with and without beats', () => {
  const text = 'Licht\n%% Licht aus %%\nLicht';
  const hits = [0, 9, 22];
  assert.deepEqual([0, 1, 2].map(n => beats.hitWithoutBeats(text, hits, n)), [0, undefined, 1]);
  assert.deepEqual([0, 1, 2].map(n => beats.hitWithBeats(text, hits, n)), [0, 2, undefined]);
});

test('neighbours follow the reading order across chapters', () => {
  const entities = [{ type: 'chapter', id: 'k1', order: ['a', 'b'] }, { type: 'chapter', id: 'k2', order: ['c'] },
    ...['c', 'a', 'b', 'lose'].map(id => ({ type: 'scene', id }))];
  const ids = id => { const { before, after } = sceneNeighbours(entities, id); return [before?.id, after?.id]; };
  assert.deepEqual([ids('a'), ids('b'), ids('lose')], [[undefined, 'b'], ['a', 'c'], [undefined, undefined]]);
});

const config = { characters: [], resolve: () => undefined, labels: { placeholder: '', focus: '', sameFocus: '' } };
const open = (doc, hidden) => state.EditorState.create({ doc, extensions: [beatLines({ ...config, hidden })] });
const doc = 'Davor\n%% Plan %%\nDanach';
const afterDelete = (from, to, text = doc) => open(text).update({ changes: { from, to }, userEvent: 'delete' }).newDoc.toString();

test('deleting leaves the markup of a beat alone', () => {
  assert.equal(afterDelete(16, 17), doc, 'the line break after a beat');
  assert.equal(afterDelete(5, 6), doc, 'the line break before a beat');
  assert.equal(afterDelete(6, 9), doc, 'the markup itself');
  assert.equal(afterDelete(2, 11), 'Da\n%% an %%\nDanach', 'a selection that ends in a beat');
  assert.equal(afterDelete(6, 17), 'Davor\nDanach', 'the whole beat');
  assert.equal(afterDelete(2, 19), 'Danach', 'text on both sides and the beat');
  assert.equal(afterDelete(11, 12, '%% Plan %%\n\nText'), '%% Plan %%\nText', 'an empty line below');
});

test('the cursor stays in the text of a beat', () => {
  const cursor = (hidden, from, to) => { const s = open(doc, hidden).update({ selection: { anchor: from } }).state; return s.update({ selection: { anchor: to } }).state.selection.main.head; };
  assert.equal(cursor(false, 0, 6), 9);
  assert.equal(cursor(false, 0, 16), 13);
  assert.equal(cursor(true, 5, 6), 17);
  assert.equal(cursor(true, 17, 16), 5);
});

test('a refused deletion does not carry the cursor into the beat', () => {
  const s = open(doc).update({ selection: { anchor: 17 } }).state;
  assert.equal(s.update({ changes: { from: 16, to: 17 }, selection: { anchor: 16 }, userEvent: 'delete.backward' }).state.selection.main.head, 17);
});
