const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/pronunciation.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { pronounce, wordAt } = exports_;

test('whole words are replaced, also several in a row', () => {
  const words = { Ria: 'Riah', Siobhan: 'Schiwoon' };
  assert.equal(pronounce('Ria, Maria und Siobhan. »Ria!«', words), 'Riah, Maria und Schiwoon. »Riah!«');
  assert.equal(pronounce('Ria Ria Ria-Fan', words), 'Riah Riah Riah-Fan');
  assert.equal(pronounce('Übria Riaß', words), 'Übria Riaß');
});

test('a name keeps its genitive s, a short word does not become another', () => {
  assert.equal(pronounce('Siobhans Hut, Siobhan’s Hut', { Siobhan: 'Schiwoon' }), 'Schiwoons Hut, Schiwoons Hut');
  assert.equal(pronounce('Das da', { Da: 'Dah', da: 'dah' }), 'Das dah');
  assert.equal(pronounce('Siobhans', { Siobhan: 'Schiwoon', Siobhans: 'Schiwohns' }), 'Schiwohns');
});

test('case tells words apart, except at the start of a sentence', () => {
  assert.equal(pronounce('Weg ist weg.', { Weg: 'Wehg' }), 'Wehg ist weg.');
  assert.equal(pronounce('Modern, modern', { modern: 'modärn' }), 'modärn, modärn');
});

test('the longest entry wins, signs are taken as they are, results are not replaced again', () => {
  assert.equal(pronounce('Anna Lena und Anna', { Anna: 'Lena', 'Anna Lena': 'Annaleena', Lena: 'X' }), 'Annaleena und Lena');
  assert.equal(pronounce('Dr. K. (alt)', { 'K.': 'Ka' }), 'Dr. Ka (alt)');
  assert.equal(pronounce('Preis', { Preis: '$1 $&' }), '$1 $&');
  assert.equal(pronounce('Text', { ' ': 'x', Text: ' ' }), 'Text');
  assert.equal(pronounce('Zoe\u0308', { 'Zo\u00eb': 'Zo-e' }), 'Zo-e');
});

test('finds the word meant by the selection or the cursor', () => {
  const text = 'Da kam »Siobhan«, leise.\nEnde';
  const at = (a, b = a) => wordAt(text, { anchor: a, head: b });
  assert.equal(at(11), 'Siobhan');
  assert.equal(at(8), 'Siobhan');
  assert.equal(at(7, 16), 'Siobhan');
  assert.equal(at(3, text.length), '');
  assert.equal(at(17), '');
  assert.equal(wordAt(text, undefined), '');
});
