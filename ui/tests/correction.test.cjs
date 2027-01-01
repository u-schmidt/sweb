const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, deps = {}, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText, { exports, require: key => deps[key], ...globals });
  return exports;
}
const plain = value => JSON.parse(JSON.stringify(value));
const sceneText = load('lib/sceneText.ts');
const beats = load('lib/inlineBeats.ts', { './sceneText': sceneText });
const correction = load('lib/correction.ts', { diff: require('diff'), './inlineBeats': beats });
const { paragraphsOf, replaceParagraph, rebaseCorrection } = correction;
const rebase = (...args) => plain(rebaseCorrection(...args));

const BASE = '%% @Mara: Plan %%\nEins.\n\nZwei.\n\nDrei.';

test('paragraphs are the lines with text, without beats', () => {
  assert.deepEqual(plain(paragraphsOf(BASE)), [{ line: 1, text: 'Eins.' }, { line: 3, text: 'Zwei.' }, { line: 5, text: 'Drei.' }]);
});

test('a correction changes its line and nothing else', () => {
  assert.equal(replaceParagraph(BASE, 3, 'Zwei!\n'), BASE.replace('Zwei.', 'Zwei!'));
  assert.equal(replaceParagraph(BASE, 3, 'Zwei.\n\nUnd mehr.'), BASE.replace('Zwei.', 'Zwei.\n\nUnd mehr.'));
  assert.equal(replaceParagraph(BASE, 3, ' '), '%% @Mara: Plan %%\nEins.\n\nDrei.');
  assert.equal(replaceParagraph(BASE, 1, ''), '%% @Mara: Plan %%\n\nZwei.\n\nDrei.');
});

test('a change elsewhere leaves the way clear, also for a repeated line', () => {
  assert.deepEqual(rebase(BASE, `Neu.\n\n${BASE}`, 3, 'Zwei!'), { kind: 'clear', body: `Neu.\n\n${BASE.replace('Zwei.', 'Zwei!')}` });
  assert.deepEqual(rebase(BASE, BASE.replace('Drei.', 'Vier.'), 3, 'Zwei!'), { kind: 'clear', body: BASE.replace('Drei.', 'Vier.').replace('Zwei.', 'Zwei!') });
  assert.deepEqual(rebase('Ja.\n\nA\n\nJa.', 'Ja.\n\nB\n\nJa.', 4, 'Nein.'), { kind: 'clear', body: 'Ja.\n\nB\n\nNein.' });
});

test('a paragraph changed on both sides is shown, not overwritten', () => {
  const current = BASE.replace('Zwei.', 'Zwei vom Mac.');
  assert.deepEqual(rebase(BASE, current, 3, 'Zwei!'), { kind: 'changed', theirs: 'Zwei vom Mac.', mine: 'Zwei!', body: BASE.replace('Zwei.', 'Zwei!') });
  assert.deepEqual(rebase(BASE, current, 3, 'Zwei vom Mac.'), { kind: 'done' });
});

test('neighbouring lines changed together stay with their versions', () => {
  // As many lines as before: only the own line is at stake.
  assert.deepEqual(rebase('A\nB\nC', 'A1\nB1\nC', 0, 'A2'), { kind: 'changed', theirs: 'A1', mine: 'A2', body: 'A2\nB1\nC' });
  // Otherwise the whole place is, and both sides show it in full.
  assert.deepEqual(rebase('A\nB\nC', 'X\nC', 1, 'B2'), { kind: 'changed', theirs: 'X', mine: 'A\nB2', body: 'A\nB2\nC' });
});

test('a paragraph deleted on the Mac comes back only by choice', () => {
  const result = rebase(BASE, '%% @Mara: Plan %%\nEins.\n\nDrei.', 3, 'Zwei!');
  assert.equal(result.kind, 'changed');
  assert.equal(result.theirs.trim(), '');
  assert.match(result.body, /Eins\.\n\nZwei!\n+Drei\./);
});

test('saving goes on by itself after a change elsewhere, and stops at a conflict', async () => {
  class ApiError extends Error { constructor(code, current) { super(code); this.code = code; this.current = current; } }
  let file;
  const calls = [];
  const edit = load('tablet/edit.ts', {
    '../lib/correction': correction,
    './api': { ApiError, saveScene: async (story, scene, revision, body) => {
      calls.push(revision);
      if (revision !== file.revision) throw new ApiError('conflict', { ...file });
      file = { body, revision: `${revision}+` };
      return { revision: file.revision, checkpoint: true };
    } },
  });
  const open = { story: 's', scene: 'a', body: BASE, revision: 'r1', line: 3, text: 'Zwei!' };

  file = { body: BASE.replace('Eins.', 'Eins vom Mac.'), revision: 'r2' };
  assert.deepEqual(plain(await edit.saveEdit(open)), { saved: true, checkpoint: true, text: { body: file.body, revision: 'r2+' } });
  assert.deepEqual(calls, ['r1', 'r2']);
  assert.equal(file.body, BASE.replace('Eins.', 'Eins vom Mac.').replace('Zwei.', 'Zwei!'));

  const theirs = BASE.replace('Zwei.', 'Zwei vom Mac.');
  file = { body: theirs, revision: 'r3' };
  const { saved, conflict } = await edit.saveEdit(open);
  assert.equal(saved, false);
  assert.equal(file.body, theirs);
  assert.equal((await edit.saveEdit(open, conflict)).saved, true);
  assert.equal(file.body, BASE.replace('Zwei.', 'Zwei!'));
});

test('the focus is the scene\'s own until a beat hands it on', () => {
  const { focusByLine, othersIn } = load('tablet/focus.ts', { '../lib/inlineBeats': beats, '../lib/characterColors': { buildCharacterColorMap: () => new Map() } });
  const names = [{ id: 'mara', title: 'Mara Lind', aliases: [] }, { id: 'nils', title: 'Nils Berg', aliases: ['Der Wart'] }];
  const body = 'Eins.\n%% Plan %%\nZwei.\n%% @Der Wart: Licht %%\nDrei.\n%% @Ida: Ruf %%\nVier.';
  assert.deepEqual(plain(focusByLine(body, 'mara', names)), ['Mara Lind', 'Mara Lind', 'Mara Lind', 'Nils Berg', 'Nils Berg', 'Ida', 'Ida']);
  assert.deepEqual(plain(focusByLine('Eins.', null, names)), ['']);
  assert.deepEqual(plain(othersIn({ focus: 'mara', characters: ['nils', 'mara', 'x'] }, names, 'Nils Berg')), ['Mara Lind', 'x']);
});

const { parseRemarks, remarkOn, changeRemark, placeOf, writtenOffsets } = load('lib/remarks.ts', { './correction': correction });

test('remarks are kept in a file that can be read, added to and emptied', () => {
  const part = remarkOn('Das Wasser lag so still am Steg.', 14, 23, 'holprig');
  const whole = remarkOn('Zwei.', 0, 5, '> kein Zitat\n\nzweite Zeile');
  let file = changeRemark('', null, part);
  assert.equal(file, '> Das Wasser lag ==so still== am Steg.\n\nholprig\n');
  file = changeRemark(`Von Hand.\n\n${file}`, null, whole);
  assert.equal(file, 'Von Hand.\n\n> Das Wasser lag ==so still== am Steg.\n\nholprig\n\n> Zwei.\n\n\\> kein Zitat\n\nzweite Zeile\n');
  assert.deepEqual(plain(parseRemarks(file)), plain([part, whole]));
  assert.deepEqual(plain(parseRemarks(file.replace(/\n/g, '\r\n'))), plain([part, whole]));
  file = changeRemark(file, part, { ...part, note: '' });
  assert.equal(parseRemarks(file)[0].note, '');
  // Gone by now: removing it again changes nothing.
  assert.equal(changeRemark(file, part, null), file);
  file = changeRemark(changeRemark(file, { ...part, note: '' }, null), whole, null);
  assert.equal(file, 'Von Hand.\n');
  assert.equal(changeRemark('> Zwei.\n', remarkOn('Zwei.'), null), '');
});

test('a remark finds its paragraph again after changes', () => {
  const text = '%% Plan %%\nDer Steg war leer.\n\nDas Wasser lag so still am Steg, dass man es hörte.\n';
  const remark = remarkOn('Das Wasser lag so still am Steg, dass man es hörte.', 15, 23);
  const marked = (body, r = remark) => { const p = placeOf(r, body); return p && [p.line, body.split('\n')[p.line].slice(p.from, p.to)]; };
  assert.deepEqual(plain(marked(text)), [3, 'so still']);
  assert.deepEqual(plain(marked(`Neu.\n\n${text}`)), [5, 'so still']);
  assert.deepEqual(plain(marked(text.replace('hörte', 'hören konnte'))), [3, 'so still']);
  assert.deepEqual(plain(marked(text.replace('so still', 'ruhig'))), [3, 'Das Wasser lag ruhig am Steg, dass man es hörte.']);
  assert.equal(marked('Etwas ganz anderes stand hier.\n\nUnd noch mehr.'), null);
});

test('a place in the shown text is found in the written one', () => {
  const written = 'Er sagte *nie* **mehr** etwas.';
  const shown = 'Er sagte nie mehr etwas.';
  const at = writtenOffsets(written, shown);
  assert.equal(written.slice(at[9], at[11] + 1), 'nie');
  assert.equal(written.slice(at[13], at[16] + 1), 'mehr');
  assert.equal(at[shown.length - 1], written.length - 1);
});
