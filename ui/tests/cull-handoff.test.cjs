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
