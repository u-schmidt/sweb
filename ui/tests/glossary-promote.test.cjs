const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText, { exports, require: (name) => dependencies[name] });
  return exports;
}

const glossary = load('glossary.ts');
const calls = [];
const runtime = { invoke: async (cmd, args) => { calls.push([cmd, args]); } };
const { glossaryCandidates, glossaryWithout, glossaryDocument, promoteTypeForHeading, createFromGlossary } =
  load('glossaryPromote.ts', { './glossary': glossary, '../runtime/tauri': runtime });
const plain = (value) => JSON.parse(JSON.stringify(value));

const body = [
  '# Glossar',
  '',
  '## Personen',
  '',
  '- **Mara** — Hafenmeisterin',
  '- **Ben Lorenz** — Fischer',
  '',
  '## Orte',
  '',
  '- **Leuchtturm** — am Kap',
  '',
  '## Begriffe',
  '',
  '- **Ratsmitglied** — Titel',
  '',
].join('\n');

test('section headings decide which type an entry can become', () => {
  assert.equal(promoteTypeForHeading('Personen'), 'character');
  assert.equal(promoteTypeForHeading('Nebenpersonen'), 'character');
  assert.equal(promoteTypeForHeading('Orte'), 'location');
  assert.equal(promoteTypeForHeading('Begriffe'), 'concept');
});

test('candidates come only from the sections of the asked type', () => {
  const parsed = glossary.parseGlossary(body);
  assert.deepEqual(plain(glossaryCandidates(parsed, 'character').map((c) => c.name)), ['Mara', 'Ben Lorenz']);
  assert.deepEqual(plain(glossaryCandidates(parsed, 'location')), [{ sectionIndex: 1, itemIndex: 0, name: 'Leuchtturm', description: 'am Kap' }]);
});

test('removing an entry keeps everything else', () => {
  const parsed = glossary.parseGlossary(body);
  const ben = glossaryCandidates(parsed, 'character')[1];
  const next = glossaryWithout(body, ben.sectionIndex, ben.itemIndex);
  assert.ok(!next.includes('Ben Lorenz'));
  for (const kept of ['Mara', 'Leuchtturm', 'Ratsmitglied', '# Glossar']) assert.ok(next.includes(kept), kept);
});

test('the glossary document is the one the story points to', () => {
  const entities = [
    { type: 'story', id: 's', title: 'S', glossary: ['glossary'] },
    { type: 'document', id: 'notes', title: 'Notes' },
    { type: 'document', id: 'glossary', title: 'Glossar' },
  ];
  assert.equal(glossaryDocument(entities).id, 'glossary');
  assert.equal(glossaryDocument([{ type: 'story', id: 's', title: 'S' }]), undefined);
});

test('creating from an entry writes the description as the entity text', async () => {
  calls.length = 0;
  await createFromGlossary({ storyPath: '/p', storySlug: 'st', type: 'location', id: 'loc-leuchtturm', title: 'Leuchtturm', description: 'am Kap' });
  assert.deepEqual(calls.map(([cmd]) => cmd), ['create_entity', 'update_entity']);
  assert.equal(calls[1][1].body, '\n# Leuchtturm\n\nam Kap\n');
});
