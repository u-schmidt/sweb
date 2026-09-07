/** sceneContext — liest die Beziehungen einer Scene für den Kontext-Rail
 *  (siehe SceneContextRail) NICHT aus den rohen Scene-Feldern
 *  (focus/characters/location), sondern aus `story.edges` — die Kanten, die
 *  graph.rs für GraphView ohnehin schon berechnet. Damit funktioniert die
 *  Abfrage typ-generisch (kein Sonderfall für Scene nötig) und dupliziert
 *  keine Referenz-Auflösung, die es an anderer Stelle schon gibt. */

import type { Entity, Edge } from "../types";

export interface SceneContext {
  scene: Entity | null;
  focus: Entity | null;
  location: Entity | null;
  // Anwesende Charaktere OHNE den Fokus-Charakter (der wird separat gezeigt).
  others: Entity[];
}

export function getSceneContext(sceneId: string, entities: Entity[], edges: Edge[]): SceneContext {
  const byId = (id: string): Entity | null => entities.find((e) => e.id === id) ?? null;

  const scene = byId(sceneId);
  const focusEdge = edges.find((e) => e.from === sceneId && e.kind === "focus");
  const focus = focusEdge ? byId(focusEdge.to) : null;

  const locatedEdge = edges.find((e) => e.from === sceneId && e.kind === "located");
  const location = locatedEdge ? byId(locatedEdge.to) : null;

  const others = edges
    .filter((e) => e.from === sceneId && e.kind === "present" && e.to !== focus?.id)
    .map((e) => byId(e.to))
    .filter((e): e is Entity => e !== null);

  return { scene, focus, location, others };
}
