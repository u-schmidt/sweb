/** searchIndex — baut aus den bereits im Speicher gehaltenen Entitäten +
 *  Bodies (StoryData, komplett von load_story geladen) die Datensätze für die
 *  globale Suche (CommandPalette). Rein clientseitig, kein Backend-Aufruf
 *  nötig, da nichts nachgeladen werden muss. */

import Fuse, { type FuseResult } from "fuse.js";
import type { Entity } from "../types";
import { ENTITY_TYPE_META } from "./entityMeta";
import { literalTextPattern } from "./textSearch";

export interface SearchRecord {
  // Eindeutig über alle Einträge hinweg; Beats und Notizen einer Szene tragen
  // ihren Schlüssel als ID (siehe sceneText.withSceneTextIds).
  id: string;
  type: string;
  title: string;
  body: string;
  prose?: string;
  // "list": Auswahl navigiert wie ein Sidebar-Listenklick (goToEntity) zur
  // Detailseite der Entität. "editor": es gibt keine eigene Listen-/
  // Detailseite (Dokumente, Beats und Notizen) — Auswahl öffnet direkt den
  // Editor (openEditor).
  navMode: "list" | "editor";
  // Bei navMode "list": der View-Name für goToEntity. Bei "editor": die
  // entityId für openEditor (identisch zu `id`, separat benannt der Klarheit
  // halber an den Aufrufstellen).
  navTarget: string;
}

export function buildSearchRecords(entities: Entity[], bodies: Record<string, string>): SearchRecord[] {
  const records: SearchRecord[] = [];
  for (const entity of entities) {
    if (entity.type === "story") continue;
    const meta = ENTITY_TYPE_META[entity.type];
    const navMode: SearchRecord["navMode"] = meta ? "list" : "editor";
    const body = bodies[entity.id] ?? "";
    records.push({
      id: entity.id,
      type: entity.type,
      title: entity.title || entity.id,
      body: entity.summary ? `${entity.summary}\n\n${body}` : body,
      prose: entity.type === "scene" ? body : undefined,
      navMode,
      navTarget: navMode === "list" ? meta!.view : entity.id,
    });
  }
  return records;
}

export function searchRecords(records: SearchRecord[], fuse: Fuse<SearchRecord>, query: string, limit: number): FuseResult<SearchRecord>[] {
  if (!query || limit <= 0) return [];
  const pattern = literalTextPattern(query);
  const fuzzy = fuse.search(query, { limit });
  // Keep Fuse's order for literal results it ranks in the top results, then
  // fill from the prose itself before giving the remaining slots to fuzzy hits.
  const hasLiteralProse = (record: SearchRecord) => record.prose !== undefined && pattern.test(record.prose);
  const literal = fuzzy.filter(({ item }) => hasLiteralProse(item));
  const included = new Set(literal.map(({ refIndex }) => refIndex));
  for (let refIndex = 0; refIndex < records.length && literal.length < limit; refIndex++) {
    const item = records[refIndex];
    if (included.has(refIndex) || !hasLiteralProse(item)) continue;
    literal.push({ item, refIndex });
    included.add(refIndex);
  }
  return [...literal, ...fuzzy.filter(({ refIndex }) => !included.has(refIndex))].slice(0, limit);
}

export function buildFuseIndex(records: SearchRecord[]): Fuse<SearchRecord> {
  return new Fuse(records, {
    keys: [
      { name: "title", weight: 0.7 },
      { name: "body", weight: 0.3 },
    ],
    includeMatches: true,
    ignoreLocation: true,
    threshold: 0.35,
    minMatchCharLength: 2,
  });
}
