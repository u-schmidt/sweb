/** characterPath — baut die geordnete "Pfad"-Sequenz eines Charakters durch
 *  seine Szenen (siehe CharacterPathTab.tsx, docs/ux-workflow-notes.md Problem 3).
 *
 *  Reihenfolge kommt bewusst NICHT aus einer zweiten, selbstgebauten
 *  timeline-after-Verkettung, sondern aus demselben `full_timeline`-Ergebnis,
 *  das TimelinePage schon anzeigt (Events + verschachtelte Szenen bereits
 *  chronologisch sortiert, inkl. Themen wie Zyklen/fehlende Daten, die
 *  graph.rs::full_timeline schon löst) — sonst könnte diese Ansicht eine
 *  andere Reihenfolge zeigen als die Timeline selbst. Hier nur noch flach
 *  ziehen + auf den gewählten Charakter filtern.
 *
 *  Restliche Daten (Ort/Event/Mitanwesende pro Szene) kommen aus `story.edges`
 *  (wie bei sceneContext.ts für Problem 1) statt aus rohen Scene-Feldern. */

import type { Entity, Edge, TimelineItem } from "../types";

export interface PathStop {
  scene: Entity;
  location: Entity | null;
  event: Entity | null;
  companions: Entity[];
}

// Zieht aus dem verschachtelten Timeline-Ergebnis eine flache, chronologisch
// geordnete Liste von Szenen-IDs (Events -> ihre Szenen-Stubs, dann
// Standalone-Szenen, dann der Unassigned-Bucket ganz am Ende — dieselbe
// Reihenfolge, in der TimelinePage sie rendert).
export function flattenTimeline(items: TimelineItem[]): string[] {
  const ids: string[] = [];
  for (const item of items) {
    if (item.type === "event") {
      for (const s of item.scenes) ids.push(s.id);
    } else if (item.type === "standalone_scene") {
      ids.push(item.id);
    } else if (item.type === "unassigned_bucket") {
      for (const s of item.scenes) ids.push(s.id);
    }
  }
  return ids;
}

export function buildCharacterPath(
  characterId: string,
  timeline: TimelineItem[],
  entities: Entity[],
  edges: Edge[]
): PathStop[] {
  const byId = (id: string): Entity | null => entities.find((e) => e.id === id) ?? null;

  const involvesCharacter = (sceneId: string) =>
    edges.some(
      (e) => e.from === sceneId && e.to === characterId && (e.kind === "focus" || e.kind === "present")
    );

  return flattenTimeline(timeline)
    .filter(involvesCharacter)
    .map((sceneId) => {
      const scene = byId(sceneId)!;
      const locatedEdge = edges.find((e) => e.from === sceneId && e.kind === "located");
      const marksEdge = edges.find((e) => e.from === sceneId && e.kind === "marks");
      const companions = edges
        .filter((e) => e.from === sceneId && e.kind === "present" && e.to !== characterId)
        .map((e) => byId(e.to))
        .filter((e): e is Entity => e !== null);

      return {
        scene,
        location: locatedEdge ? byId(locatedEdge.to) : null,
        event: marksEdge ? byId(marksEdge.to) : null,
        companions,
      };
    });
}
