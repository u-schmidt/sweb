const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/chatImageContext.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { imageContextText, imageContextSummary } = exports_;

const cull = {
  hash: 'abcdef012345', cull_id: 1, project: 'Demo 03', rating: 4, grade: 7, collections: ['Ada'],
  prompt: 'portrait of Ada', model: 'flux', critique: 'Good likeness.',
  grade_prompt: 8, grade_quality: 6, grade_coherence: null, grade_guidance: null,
};

test('an image with cull data and uses becomes a compact block', () => {
  const text = imageContextText({
    hash: 'abcdef012345', filename: 'abcdef012345.png', agentPath: '/workspace/programming/cull/data/images/abcdef012345.png',
    uses: [{ entityId: 'c1', type: 'character', title: 'Ada', cover: true }], cull,
  });
  assert.equal(text, [
    'Ausgewähltes Bild (Bilder-Seite): abcdef012345.png (Hash abcdef012345)',
    'Bilddatei für dich: /workspace/programming/cull/data/images/abcdef012345.png',
    'Verwendet bei: character "Ada" (Cover)',
    'cull: Projekt Demo 03 · Collections Ada · Sterne 4/5 · KI-Note 7/10 (Prompt 8, Qualität 6)',
    'cull-Prompt: portrait of Ada',
    'Modell: flux',
    'KI-Kritik aus cull: Good likeness.',
  ].join('\n'));
  assert.equal(imageContextSummary({ hash: 'x', filename: 'a.png', agentPath: null, uses: [], cull }), 'a.png (★4, KI 7/10)');
});

test('a path no mapping fits is passed on with a warning', () => {
  const text = imageContextText({ hash: 'abc', filename: 'a.png', agentPath: '/Users/u/pool/a.png', agentPathUnmapped: true, uses: [] });
  assert.match(text, /^Bilddatei \(Mac-Pfad, kein Pfad-Mapping passt; für dich vermutlich nicht erreichbar\): \/Users\/u\/pool\/a\.png$/m);
});

test('without cull data or a reachable path only what is known is said', () => {
  const image = { hash: 'abc', filename: 'a.png', agentPath: null, uses: [] };
  assert.equal(imageContextText(image), 'Ausgewähltes Bild (Bilder-Seite): a.png (Hash abc)\nIn der Story noch nicht verwendet.');
  assert.equal(imageContextSummary(image), 'a.png');
});
