/** storyImages — welches Bild zeigt die Timeline an einer Szene oder einem
 *  Event? Nur Hashes (das Auflösen zu Dateien macht useImagePool). Das erste
 *  Bild einer Entität ist ihr Cover.
 *
 *  Vererbung, damit die Timeline auch mit wenigen eigenen Bildern lebt:
 *  - Szene ohne eigenes Bild -> Cover ihres Ortes; hat der Ort keins, das des
 *    übergeordneten Ortes ("Bibliothek" in "Hafenbar").
 *  - Event ohne eigenes Bild -> die Bilder seiner Szenen (eigenes Szenenbild,
 *    sonst Ortsbild; verschiedene, höchstens drei), als "geerbt" markiert.
 *  Ohne UI testbar (tests/story-images.test.cjs). */

import type { Entity } from "../types";

export interface TimelineImage {
  hashes: string[];
  // true = nicht das eigene Bild, sondern von Ort/Szenen übernommen.
  inherited: boolean;
}

export function coverOf(entity: Entity | undefined): string | null {
  return entity?.images?.[0] ?? null;
}

// Cover eines Ortes, sonst das nächste in der Kette der übergeordneten Orte.
export function locationCover(locationId: string | undefined, byId: Map<string, Entity>): string | null {
  const seen = new Set<string>();
  let id = locationId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const location = byId.get(id);
    if (!location || location.type !== "location") return null;
    const cover = coverOf(location);
    if (cover) return cover;
    id = location.parent;
  }
  return null;
}

export function sceneImage(scene: Entity | undefined, byId: Map<string, Entity>): TimelineImage | null {
  const own = coverOf(scene);
  if (own) return { hashes: [own], inherited: false };
  const place = locationCover(scene?.location, byId);
  return place ? { hashes: [place], inherited: true } : null;
}

export function eventImage(event: Entity | undefined, sceneIds: string[], byId: Map<string, Entity>, max = 3): TimelineImage | null {
  const own = coverOf(event);
  if (own) return { hashes: [own], inherited: false };
  const hashes: string[] = [];
  for (const id of sceneIds) {
    const image = sceneImage(byId.get(id), byId)?.hashes[0];
    if (image && !hashes.includes(image)) hashes.push(image);
    if (hashes.length >= max) break;
  }
  return hashes.length > 0 ? { hashes, inherited: true } : null;
}
