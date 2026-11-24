const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/cullHandoff.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { parseCullBlock } = exports_;
const plain = (v) => JSON.parse(JSON.stringify(v));

test('a cull block becomes a handoff with trimmed fields', () => {
  const block = '{"prompt": " portrait of Ada ", "negative_prompt": "blurry", "preset": "Comic 01", "origin": "Sweb: Ada", "goal": " ", "tags": ["sweb", 3, ""]}';
  assert.deepEqual(plain(parseCullBlock(block)), {
    prompt: 'portrait of Ada', neg_prompt: 'blurry', preset: 'Comic 01', origin: 'Sweb: Ada', tags: ['sweb'],
  });
});

test('blocks without a prompt or with broken JSON are refused', () => {
  assert.equal(parseCullBlock('{"prompt": "  "}'), null);
  assert.equal(parseCullBlock('["prompt"]'), null);
  assert.equal(parseCullBlock('{"prompt": "a", }'), null);
});

test('tags start with sweb and are cleaned up like in cull', () => {
  const { parseTags, initialTags } = exports_;
  assert.deepEqual(plain(parseTags(' Sweb, portrait ,, sweb, Close-Up ')), ['sweb', 'portrait', 'close-up']);
  assert.equal(initialTags({ prompt: 'x' }), 'sweb');
  assert.equal(initialTags({ prompt: 'x', tags: ['Portrait', 'sweb'] }), 'sweb, portrait');
});

test('a project named in the block is kept', () => {
  assert.equal(parseCullBlock('{"prompt": "x", "project": " Demo 03 "}').project, 'Demo 03');
});
