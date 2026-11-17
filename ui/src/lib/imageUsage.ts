/** imageUsage — Rückwärts-Index Bild -> Entitäten. Die Verknüpfung liegt nur
 *  an den Entitäten (`images: [hash, …]`, der erste Hash ist das Cover); hier
 *  wird sie umgedreht, damit ein Bild zeigen kann, wo es verwendet wird.
 *  Rein clientseitig aus den bereits geladenen Entitäten. */

import type { Entity } from "../types";

export interface ImageUse {
  entityId: string;
  type: string;
  title: string;
  // Erstes Bild der Entität = Cover (siehe ImagesSection makeCover).
  cover: boolean;
}

// Reihenfolge der Typen in der "Verwendet bei"-Liste: die Story zuerst, dann
// die Einträge, an denen Bilder am häufigsten hängen.
const TYPE_ORDER = ["story", "character", "location", "event", "scene", "concept", "chapter"];

function typeRank(type: string): number {
  const i = TYPE_ORDER.indexOf(type);
  return i === -1 ? TYPE_ORDER.length : i;
}

export function buildImageUsage(entities: Entity[]): Map<string, ImageUse[]> {
  const usage = new Map<string, ImageUse[]>();
  for (const entity of entities) {
    const hashes = entity.images ?? [];
    hashes.forEach((hash, index) => {
      const list = usage.get(hash) ?? [];
      // Ein Hash, der doppelt im selben Eintrag steht, zählt einmal.
      if (list.some((use) => use.entityId === entity.id && use.type === entity.type)) return;
      list.push({ entityId: entity.id, type: entity.type, title: entity.title || entity.id, cover: index === 0 });
      usage.set(hash, list);
    });
  }
  for (const list of usage.values()) {
    list.sort((a, b) => typeRank(a.type) - typeRank(b.type) || Number(b.cover) - Number(a.cover) || a.title.localeCompare(b.title, "de"));
  }
  return usage;
}
