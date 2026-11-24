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
const { categoryOfHeading, shownSections, withCategorySection, parseGlossary, serializeGlossary } = glossary;
const { promoteTypeForSection } = load('glossaryPromote.ts', { './glossary': glossary, '../runtime/tauri': { invoke: async () => {} } });
const plain = (v) => JSON.parse(JSON.stringify(v));

test('known headings in German and English map to the fixed categories', () => {
  assert.equal(categoryOfHeading(' Personen '), 'people');
  assert.equal(categoryOfHeading('Characters'), 'people');
  assert.equal(categoryOfHeading('Konzepte'), 'terms');
  assert.equal(categoryOfHeading('Places'), 'places');
  assert.equal(categoryOfHeading('Raumschiffe'), null);
  assert.equal(categoryOfHeading('Nebenpersonen'), null);
  assert.equal(promoteTypeForSection('Begriffe'), 'concept');
  assert.equal(promoteTypeForSection('Orte'), 'location');
  // Own categories keep the guess from their wording.
  assert.equal(promoteTypeForSection('Nebenpersonen'), 'character');
  assert.equal(promoteTypeForSection('Raumschiffe'), 'concept');
});

test('the page shows all three categories first, then own ones', () => {
  const parsed = parseGlossary('# Glossar\n\n## Raumschiffe\n- **Nomad** - Frachter\n\n## Orte\n- **Hafen** - Kai\n\n## Personen\n- **Mara** - Wirtin\n\n## People\n- **Ben** - Fischer\n');
  const shown = shownSections(parsed).map((s) => [s.category, s.index, s.heading, s.items.length]);
  assert.deepEqual(plain(shown), [
    ['people', 2, 'Personen', 1],
    ['terms', null, 'Begriffe', 0],
    ['places', 1, 'Orte', 1],
    [null, 0, 'Raumschiffe', 1],
    [null, 3, 'People', 1],
  ]);
});

test('a missing category heading is added in its place and nothing else moves', () => {
  const parsed = parseGlossary('# Glossar\n\n## Personen\n- **Mara** - Wirtin\n\n## Orte\n\n## Raumschiffe\n');
  const { sections, index } = withCategorySection(parsed.sections, 'terms');
  assert.equal(index, 1);
  sections[index].items.push({ kind: 'entry', name: 'Kern', description: 'Antrieb' });
  assert.equal(
    serializeGlossary(parsed.preamble, sections),
    '# Glossar\n\n## Personen\n- **Mara** - Wirtin\n\n## Begriffe\n- **Kern** - Antrieb\n\n## Orte\n\n## Raumschiffe\n',
  );
  assert.equal(withCategorySection([], 'places').index, 0);
  assert.equal(withCategorySection(parseGlossary('## Raumschiffe\n').sections, 'people').index, 0);
});
