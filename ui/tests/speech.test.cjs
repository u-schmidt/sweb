const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// Every sound the reader plays; a test ends one with `finish`.
const played = [];
class FakeAudio {
  constructor() { this.currentTime = 0; this.listeners = {}; played.push(this); }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  play() { this.on = true; this.listeners.loadedmetadata?.(); return Promise.resolve(); }
  pause() { this.on = false; }
  finish() { this.onended?.(); }
}
let urls = 0;
const globals = { Audio: FakeAudio, Blob, URL: { createObjectURL: () => { urls++; return 'blob:x'; }, revokeObjectURL: () => { urls--; } } };

function load(file, deps = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText, { exports, require: key => deps[key], ArrayBuffer, DataView, Uint8Array, ...globals });
  return exports;
}
const beats = load('inlineBeats.ts', { './sceneText': load('sceneText.ts') });
const { plain, pieces, rangeToRead, placeLine, shapeWav, clock, Reader } = load('speech.ts', { './inlineBeats': beats });
const read = text => [...pieces([{ label: 'A', text }])];
const texts = text => read(text).map(piece => piece.text);
const settle = () => new Promise(done => setTimeout(done, 5));

/** A WAV at 1 kHz: `loud` seconds of sound, then `quiet` of silence. */
function wav(loud, quiet = 0, streamed = false) {
  const bytes = (loud + quiet) * 2000;
  const view = new DataView(new ArrayBuffer(44 + bytes));
  const tag = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  tag(0, 'RIFF'); view.setUint32(4, streamed ? 0xffffffff : 36 + bytes, true); tag(8, 'WAVE');
  tag(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 1000, true); view.setUint32(28, 2000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, 'data'); view.setUint32(40, streamed ? 0xffffffff : bytes, true);
  for (let i = 0; i < loud * 1000; i++) view.setInt16(44 + i * 2, 5000, true);
  return view.buffer;
}

test('marks are left out, words kept', () => {
  assert.equal(plain('**Mara** ging, _leise_ und *schnell*, zum [Turm](https://example.org).'), 'Mara ging, leise und schnell, zum Turm.');
  assert.equal(plain('## Am Morgen'), 'Am Morgen');
  assert.equal(plain('[[mara|Mara]] und [[nils]] %% prüfen %% kamen.'), 'Mara und nils kamen.');
  assert.equal(plain('3. Oktober. Datei a_b_c.'), '3. Oktober. Datei a_b_c.');
});

test('every paragraph is a piece, beats and dividers are not', () => {
  const found = read('%% @Mara: Das Fernrohr klemmt %%\nEins.\nZwei.\n\n---\n\n…\n\nDrei.');
  assert.deepEqual(found.map(p => p.text), ['Eins.', 'Zwei.', 'Drei.']);
  assert.ok(found[1].pause > found[0].pause);
});

test('a scene ends with a longer pause and keeps its name', () => {
  const found = pieces([{ label: 'A', text: 'Eins.' }, { label: 'B', text: '' }, { label: 'C', text: 'Zwei.\nDrei.' }]);
  assert.deepEqual([...found].map(p => p.label), ['A', 'C', 'C']);
  assert.ok(found[0].pause > found[1].pause);
});

test('a long paragraph is cut after sentences, the first part short, nothing lost', () => {
  const text = 'Um 3.50 Uhr, z.B. im Winter, war es still. »Noch einmal«, sagte sie. '.repeat(30).trim();
  const found = texts(text);
  assert.ok(found[0].length <= 220 && found.every(p => p.length <= 700));
  assert.equal(found.join(' '), text);
  const long = 'wort '.repeat(400).trim();
  assert.equal(texts(long).join(' '), long);
  assert.equal(texts('a'.repeat(1500)).join(''), 'a'.repeat(1500));
});

test('reads the selection, else from the sentence at the cursor, else all', () => {
  const text = '%% Plan %%\nEins kam. Zwei ging.\nDrei blieb.';
  const at = (anchor, head = anchor) => [...pieces([{ label: 'A', text, ...rangeToRead(text, { anchor, head }) }])].map(p => p.text).join('\n');
  assert.equal(at(text.indexOf('ging')), 'Zwei ging.\nDrei blieb.');
  assert.equal(at(text.indexOf('blieb')), 'Drei blieb.');
  assert.equal(at(text.length), 'Eins kam. Zwei ging.\nDrei blieb.');
  assert.equal(at(5, text.indexOf(' Zwei')), 'Eins kam.');
  assert.equal(at(3, 6), '');
  assert.equal(rangeToRead(text, undefined).to, text.length);
});

test('a paragraph is found again with or without beats, and after edits elsewhere', () => {
  const text = '%% @Mara: Plan %%\nJa.\n\nNein, *nie*.\nJa.\r\n%% Mehr %%\nEnde.';
  const found = [...pieces([{ label: 'A', scene: 's', text }])];
  assert.deepEqual(found.map(p => placeLine(text, p.place)), [1, 3, 4, 6]);
  const prose = beats.proseOf(text);
  assert.deepEqual(found.map(p => placeLine(prose, p.place)), [0, 2, 3, 4]);
  assert.equal(placeLine(`Neu davor.\n${prose}`, found[2].place), 4);
  assert.equal(placeLine(prose.replace('Ende', 'Schluss'), found[3].place), -1);
  // Read from the middle of a paragraph on, it is still that paragraph.
  const from = text.lastIndexOf('Ja.') + 1;
  assert.equal(placeLine(text, pieces([{ label: 'A', scene: 's', text, from }])[0].place), 4);
  const long = [...pieces([{ label: 'A', scene: 's', text: 'Ein Satz. '.repeat(100) }])];
  assert.ok(long.length > 1 && long.every(p => p.place === long[0].place));
  assert.equal(pieces([{ label: 'A', text: 'Eins.' }])[0].place, null);
});

test('silence at the end is set to the pause, and sizes are written in', () => {
  for (const streamed of [false, true]) {
    const shorter = shapeWav(wav(2, 1, streamed), 0.5);
    assert.equal(shorter.seconds, 2.5);
    assert.equal(new DataView(shorter.wav).getUint32(40, true), 5000);
    assert.equal(new DataView(shorter.wav).getUint32(4, true), 5036);
  }
  assert.equal(shapeWav(wav(2, 0), 0.5).seconds, 2.5);
  assert.equal(shapeWav(new ArrayBuffer(8), 1), null);
  assert.equal(shapeWav(new TextEncoder().encode('kein Klang, nur Text hier').buffer, 1), null);
});

test('seconds read as a clock', () => {
  assert.deepEqual([0, 7.4, 187, 3729].map(clock), ['0:00', '0:07', '3:07', '1:02:09']);
});

test('reads to the end, preparing only a stretch ahead', async () => {
  const asked = [];
  const reader = new Reader(async text => { asked.push(text); return wav(20); });
  const text = Array.from({ length: 12 }, (_, i) => `Satz ${i}.`).join('\n');
  reader.start('x', [{ label: 'A', text }]);
  assert.equal(reader.snapshot().waiting, true);
  await settle();
  assert.ok(asked.length >= 3 && asked.length <= 5, String(asked.length));
  assert.equal(reader.snapshot().waiting, false);
  for (let i = 0; i < 12; i++) { played.at(-1).finish(); await settle(); }
  assert.equal(asked.length, 12);
  assert.equal(reader.snapshot().what, null);
  assert.equal(urls, 0);
});

test('jumps, pauses and stops', async () => {
  const asked = [];
  const reader = new Reader(async text => { asked.push(text); return wav(10); });
  const text = Array.from({ length: 40 }, (_, i) => `Satz ${10 + i}.`).join('\n');
  reader.start('x', [{ label: 'A', text }]);
  await settle();
  reader.pause();
  assert.deepEqual([reader.snapshot().paused, played.at(-1).on], [true, false]);
  reader.seek(reader.snapshot().total * 0.9);
  await settle();
  assert.equal(reader.snapshot().paused, false);
  assert.ok(asked.includes('Satz 46.') && !asked.includes('Satz 30.'));
  assert.ok(played.at(-1).on);
  reader.stop();
  assert.equal(played.at(-1).on, false);
  assert.equal(reader.snapshot().what, null);
  assert.equal(urls, 0);
});

test('starting another drops what is still being spoken', async () => {
  let answer;
  const reader = new Reader(text => text === 'Alt.' ? new Promise(done => { answer = done; }) : Promise.resolve(wav(1)));
  reader.start('alt', [{ label: 'Alt', text: 'Alt.' }]);
  reader.start('neu', [{ label: 'Neu', text: 'Neu.' }]);
  answer(wav(9));
  await settle();
  assert.equal(reader.snapshot().what, 'neu');
  assert.ok(reader.snapshot().total < 2);
  reader.stop();
});

test('a failure ends the reading when its piece is due, not before', async () => {
  const reader = new Reader(text => text === 'Zwei.' ? Promise.reject('weg') : Promise.resolve(wav(1)));
  reader.start('x', [{ label: 'A', text: 'Eins.\nZwei.' }]);
  await settle();
  assert.equal(reader.snapshot().problem, null);
  played.at(-1).finish();
  await settle();
  assert.equal(reader.snapshot().problem.message, 'weg');
  assert.equal(reader.snapshot().what, null);
  reader.start('x', [{ label: 'A', text: '…' }]);
  assert.equal(reader.snapshot().problem.kind, 'empty');
  reader.stop();
  assert.equal(reader.snapshot().problem, null);
});
