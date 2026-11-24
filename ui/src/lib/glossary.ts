/** glossary — Parsing-/Serialisierungs-Helfer für das Glossar-Dokument
 *  (type: document, role: glossary). Bleibt bewusst nur EIN plain-Markdown-
 *  Dokument (siehe writer::create_document) — dieses Modul liest/schreibt
 *  keine neue Datenstruktur, sondern liest die vorhandene `## Kategorie`-
 *  Gliederung generisch (JEDE `##`-Überschrift ist eine Sektion, nicht nur
 *  die drei vorbelegten Personen/Begriffe/Orte) und erlaubt so, dass
 *  GlossaryPage schnelle Einträge hinzufügen kann, ohne den vollen
 *  Rohtext-Editor zu brauchen — der bleibt für alles andere (Umbenennen,
 *  Löschen, neue Kategorien, Umsortieren) weiterhin die volle Kontrolle.
 *
 *  Nicht erkannte Zeilen innerhalb einer Sektion werden als `text`-Item roh
 *  durchgereicht statt verworfen — von Hand geschriebener Inhalt, der nicht
 *  exakt ins Eintrags-Muster passt, darf nie durch einen Save aus der
 *  strukturierten Ansicht verloren gehen. */

export type GlossaryItem =
  | { kind: "entry"; name: string; description: string }
  | { kind: "text"; raw: string };

export interface GlossarySection {
  heading: string;
  items: GlossaryItem[];
}

export interface ParsedGlossary {
  preamble: string;
  sections: GlossarySection[];
}

// "- **Name** — Beschreibung" (Bindestrich, En- oder Em-Dash als Trenner
// akzeptiert — je nachdem, was beim Tippen von Hand entstanden ist).
const ENTRY_PATTERN = /^\s*[-*]\s+\*\*(.+?)\*\*\s*[—–-]\s*(.*)$/;

export function parseGlossary(body: string): ParsedGlossary {
  const lines = body.split("\n");
  const preambleLines: string[] = [];
  const sections: GlossarySection[] = [];
  let current: GlossarySection | null = null;

  for (const line of lines) {
    const heading = line.match(/^##\s+(.*)/);
    if (heading) {
      current = { heading: heading[1].trim(), items: [] };
      sections.push(current);
      continue;
    }
    if (!current) {
      preambleLines.push(line);
      continue;
    }
    if (line.trim() === "") continue; // reine Abstandszeile, wird beim Serialisieren neu erzeugt
    const m = line.match(ENTRY_PATTERN);
    current.items.push(
      m ? { kind: "entry", name: m[1].trim(), description: m[2].trim() } : { kind: "text", raw: line }
    );
  }

  return { preamble: preambleLines.join("\n").replace(/\n+$/, ""), sections };
}

function itemToLine(item: GlossaryItem): string {
  return item.kind === "entry" ? `- **${item.name}** - ${item.description}` : item.raw;
}

// Baut den Body wieder zusammen: Sektionen durch eine Leerzeile getrennt,
// Überschrift + ihre Einträge OHNE Leerzeile dazwischen — letzteres wichtig,
// damit renderMarkdown (lib/markdown.tsx) aufeinanderfolgende Einträge als
// EINE zusammenhängende Liste erkennt statt als mehrere einzelne.
export function serializeGlossary(preamble: string, sections: GlossarySection[]): string {
  const blocks: string[] = [];
  if (preamble.trim()) blocks.push(preamble.trim());
  for (const section of sections) {
    blocks.push([`## ${section.heading}`, ...section.items.map(itemToLine)].join("\n"));
  }
  return blocks.join("\n\n") + "\n";
}

// ── Fixed categories ──
// Three known categories with stable keys. The file keeps plain headings
// (new glossaries get "Personen", "Begriffe", "Orte", see writer.rs); these
// and their usual German and English names are recognised on reading, so a
// glossary written by hand or in Obsidian still fits. The page shows them
// translated, always all three, and adding to one the file lacks creates its
// heading. Other headings stay as they are: own categories, shown after them.

export type GlossaryCategory = "people" | "terms" | "places";
export const GLOSSARY_CATEGORIES: readonly GlossaryCategory[] = ["people", "terms", "places"];

// The heading a category gets when Sweb adds it to the file.
export const CATEGORY_HEADINGS: Record<GlossaryCategory, string> = {
  people: "Personen",
  terms: "Begriffe",
  places: "Orte",
};

const CATEGORY_NAMES: Record<GlossaryCategory, string[]> = {
  people: ["personen", "person", "figuren", "charaktere", "people", "persons", "characters"],
  terms: ["begriffe", "begriff", "konzepte", "konzept", "terms", "term", "concepts", "concept"],
  places: ["orte", "ort", "schauplätze", "places", "locations"],
};

export function categoryOfHeading(heading: string): GlossaryCategory | null {
  const name = heading.trim().toLowerCase();
  return GLOSSARY_CATEGORIES.find((c) => CATEGORY_NAMES[c].includes(name)) ?? null;
}

export interface ShownSection {
  // null: an own category (any other heading).
  category: GlossaryCategory | null;
  // Position in parsed.sections; null while the file has no such heading yet.
  index: number | null;
  heading: string;
  items: GlossaryItem[];
}

// The sections as the page shows them: the three categories first, in fixed
// order (the first section of each; an empty one if the file has none), then
// every other section in file order -- a second "Personen" included.
export function shownSections(parsed: ParsedGlossary): ShownSection[] {
  const first = new Map<GlossaryCategory, number>();
  parsed.sections.forEach((section, index) => {
    const category = categoryOfHeading(section.heading);
    if (category && !first.has(category)) first.set(category, index);
  });
  const fixed: ShownSection[] = GLOSSARY_CATEGORIES.map((category) => {
    const index = first.get(category);
    return index === undefined
      ? { category, index: null, heading: CATEGORY_HEADINGS[category], items: [] }
      : { category, index, heading: parsed.sections[index].heading, items: parsed.sections[index].items };
  });
  const firstIndexes = new Set(first.values());
  const others: ShownSection[] = parsed.sections
    .map((section, index) => ({ section, index }))
    .filter(({ index }) => !firstIndexes.has(index))
    .map(({ section, index }) => ({ category: null, index, heading: section.heading, items: section.items }));
  return [...fixed, ...others];
}

// Adds the heading of a category the file doesn't have yet, next to the other
// categories in their fixed order. Returns the sections and the new index.
export function withCategorySection(sections: GlossarySection[], category: GlossaryCategory): { sections: GlossarySection[]; index: number } {
  const order = GLOSSARY_CATEGORIES.indexOf(category);
  const placed = sections
    .map((section, index) => ({ rank: categoryOfHeading(section.heading), index }))
    .filter((s): s is { rank: GlossaryCategory; index: number } => s.rank !== null)
    .map(({ rank, index }) => ({ order: GLOSSARY_CATEGORIES.indexOf(rank), index }));
  const later = placed.find((p) => p.order > order);
  const earlier = placed.filter((p) => p.order < order).pop();
  const at = later ? later.index : earlier ? earlier.index + 1 : 0;
  const next = [...sections.slice(0, at), { heading: CATEGORY_HEADINGS[category], items: [] }, ...sections.slice(at)];
  return { sections: next, index: at };
}
