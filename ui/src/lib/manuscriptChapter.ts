/** Leitet aus einem Kapitel und allen Szenen die Daten ab, die eine Ansicht pro
 *  Szene braucht (Text, Wortzahl). Eine Stelle für alle Ansichten, damit die
 *  Herleitungen nicht auseinanderlaufen. */

import type { Entity } from "../types";
import { proseOf } from "./inlineBeats";
import { wordCount } from "./sceneText";

export interface ManuscriptEntry {
  scene: Entity;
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

export function buildManuscript(scenes: Entity[], bodies: Record<string, string>): ManuscriptEntry[] {
  return scenes.map((scene) => {
    const prose = proseOf(bodies[scene.id] ?? "").trim();
    return { scene, prose, words: wordCount(prose) };
  });
}
