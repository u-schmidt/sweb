/** imageAssign — Bilder von der Bild-Seite aus an Einträge hängen ("umgedrehte
 *  Verknüpfung"). Die Verknüpfung selbst bleibt am Eintrag (`images: [hash, …]`,
 *  erster Hash = Cover); hier nur die reinen Listen-Operationen und die Auswahl
 *  der Einträge, die überhaupt Bilder tragen können. Ohne UI testbar
 *  (tests/image-assign.test.cjs). */

import type { Entity } from "../types";

// Typen mit `images`-Feld im Modell (src/model.rs), in der Reihenfolge, in der
// sie in der Zuordnen-Suche erscheinen.
export const ASSIGNABLE_TYPES = ["character", "location", "event", "scene", "concept", "chapter", "story"];

// Hängt ein Bild hinten an; ohne bisherige Bilder wird es damit das Cover.
export function attachImage(images: string[], hash: string): string[] {
  return images.includes(hash) ? images : [...images, hash];
}

export function detachImage(images: string[], hash: string): string[] {
  return images.filter((h) => h !== hash);
}

export function makeCoverImage(images: string[], hash: string): string[] {
  return [hash, ...images.filter((h) => h !== hash)];
}

function normalize(text: string): string {
  return text.toLocaleLowerCase("de").normalize("NFD").replace(/[̀-ͯ]/g, "");
}

// Einträge für die Zuordnen-Suche: jedes Wort muss im Titel vorkommen.
// Sortiert nach Typ, dann Titel. Ein Titel, der mit der Suche beginnt, kommt
// innerhalb seines Typs nach vorn.
export function assignCandidates(entities: Entity[], query: string): Entity[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const first = words[0] ?? "";
  return entities
    .filter((e) => ASSIGNABLE_TYPES.includes(e.type))
    .filter((e) => {
      const title = normalize(e.title || e.id);
      return words.every((word) => title.includes(word));
    })
    .sort((a, b) => {
      const byType = ASSIGNABLE_TYPES.indexOf(a.type) - ASSIGNABLE_TYPES.indexOf(b.type);
      if (byType !== 0) return byType;
      const aStarts = normalize(a.title || a.id).startsWith(first);
      const bStarts = normalize(b.title || b.id).startsWith(first);
      if (aStarts !== bStarts) return aStarts ? -1 : 1;
      return (a.title || a.id).localeCompare(b.title || b.id, "de");
    });
}
