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
