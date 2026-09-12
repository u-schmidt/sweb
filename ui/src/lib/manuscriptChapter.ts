/** Ableitet aus einem Chapter + allen Szenen/Versionen genau die Daten, die
 *  eine Manuskript-Ansicht pro Szene braucht (effektive Version, Ausformu-
 *  lierung, Wortzahl). Ursprünglich inline in ChaptersPage — hierher
 *  ausgelagert, damit ManuscriptView (das ganze Buch als durchgehender
 *  Lesefluss, siehe docs/ux-workflow-notes.md) dieselbe Herleitung nutzt statt
 *  sie ein zweites Mal zu schreiben und beide Stellen driften zu lassen. */

import type { Entity } from "../types";
import { extractProse, wordCount } from "./sceneVersion";

export interface ManuscriptEntry {
  scene: Entity;
  sceneVersions: Entity[];
  selectedVersion: Entity | null;
  effectiveVersion: Entity | null;
  prose: string;
  words: number;
}

// Die Szenen eines Kapitels in der Reihenfolge aus `order` (Wahrheit).
// Szenen, die per scene.chapter zugeordnet sind, aber nicht in order stehen,
// werden ans Ende angehängt (Konsistenz-Fallback).
export function resolveChapterScenes(chapter: Entity, allScenes: Entity[]): Entity[] {
  const ordered = (chapter.order ?? [])
    .map((id) => allScenes.find((s) => s.id === id))
    .filter((s): s is Entity => !!s);
  const orderedIds = new Set(ordered.map((s) => s.id));
  const extra = allScenes.filter((s) => s.chapter === chapter.id && !orderedIds.has(s.id));
  return [...ordered, ...extra];
}

// Für jede Szene die effektive Version (die ausgewählte, sonst die erste
// vorhandene als Fallback — damit das Kapitel trotzdem durchgängig lesbar
// bleibt) + deren Ausformulierung + Wortzahl.
export function buildManuscript(
  scenes: Entity[],
  allVersions: Entity[],
  bodies: Record<string, string>
): ManuscriptEntry[] {
  return scenes.map((s) => {
    const sceneVersions = allVersions.filter((v) => v.scene === s.id);
    const selectedVersion = sceneVersions.find((v) => v.id === s["selected-version"]) ?? null;
    const effectiveVersion = selectedVersion ?? sceneVersions[0] ?? null;
    const prose = effectiveVersion ? extractProse(bodies[`${s.id}::${effectiveVersion.id}`] ?? "") : "";
    return { scene: s, sceneVersions, selectedVersion, effectiveVersion, prose, words: wordCount(prose) };
  });
}
