/** characterColors — stabile Farbzuordnung pro Charakter, geteilt zwischen
 *  TimelinePage's POV-Chips und SceneContextRail's Pfad-Tab (siehe
 *  docs/ux-workflow-notes.md, Problem 4). Vorher lebte diese Logik nur lokal
 *  in TimelinePage und war an Charakter-NAMEN statt -IDs gebunden, und
 *  zählte nur Szenen-`focus` (rohes Feld), nicht `present` — ein Charakter,
 *  der nie Fokus war, bekam dadurch nie eine Farbe. Hier über `story.edges`
 *  (`focus` UND `present`), damit jeder im Pfad-Tab gezeigte Begleiter
 *  ebenfalls eine stabile Farbe bekommt.
 *
 *  Zuordnung nach ERSTAUFTRETEN (Szenen in ihrer natürlichen Reihenfolge aus
 *  `entities`), NICHT per Namens-/ID-Hash: ein Hash mod Palettengröße streut
 *  bei kurzer Besetzung schlecht (siehe ursprünglicher Kommentar in
 *  TimelinePage) — Reihenfolge-basierte Zuordnung vergibt jede Farbe genau
 *  einmal, bis die Besetzung die Palette übersteigt. */

import { useMemo } from "react";
import type { Entity, Edge } from "../types";

// Bewusst andere Farben als CATEGORY_COLORS (Events), damit "Tom ist orange"
// nicht mit "Kategorie Politik ist orange" kollidiert.
export const CHARACTER_COLORS = [
  "bg-orange-500/15 text-orange-300",
  "bg-sky-500/15 text-sky-300",
  "bg-lime-500/15 text-lime-300",
  "bg-fuchsia-500/15 text-fuchsia-300",
  "bg-teal-500/15 text-teal-300",
  "bg-rose-500/15 text-rose-300",
  "bg-indigo-500/15 text-indigo-300",
  "bg-amber-500/15 text-amber-300",
  "bg-cyan-500/15 text-cyan-300",
  "bg-violet-500/15 text-violet-300",
  "bg-yellow-500/15 text-yellow-300",
  "bg-pink-500/15 text-pink-300",
];

// Baut eine Charakter-ID -> Farbklasse-Zuordnung nach Erstauftreten als
// `focus` oder `present` auf einer Szene.
export function buildCharacterColorMap(entities: Entity[], edges: Edge[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const e of entities) {
    if (e.type !== "scene") continue;
    const presentIds = edges
      .filter((edge) => edge.from === e.id && (edge.kind === "focus" || edge.kind === "present"))
      .map((edge) => edge.to);
    for (const id of presentIds) {
      if (!map.has(id)) map.set(id, CHARACTER_COLORS[map.size % CHARACTER_COLORS.length]);
    }
  }
  return map;
}

export function useCharacterColors(entities: Entity[], edges: Edge[]): Map<string, string> {
  return useMemo(() => buildCharacterColorMap(entities, edges), [entities, edges]);
}
