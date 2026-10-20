import { slugify } from "./slugify";
import type { Entity } from "../types";

export interface OutlineChapter {
  chapter: Entity;
  // Resolved reading order (see resolveChapterScenes), not the raw `order` field.
  sceneIds: string[];
}

// Clear both representations of membership, including stale/duplicate order
// entries. Scene text lives in separate version files and is never written here.
export function planSceneUnassignment(
  chapters: OutlineChapter[], scenes: Entity[], sceneId: string,
): { entity: Entity }[] | null {
  const scene = scenes.find((s) => s.id === sceneId);
  if (!scene) return null;
  const updates: { entity: Entity }[] = chapters
    .filter(({ sceneIds }) => sceneIds.includes(sceneId))
    .map(({ chapter, sceneIds }) => ({ entity: { ...chapter, order: sceneIds.filter((id) => id !== sceneId) } }));
  if (scene.chapter) updates.push({ entity: { ...scene, chapter: undefined } });
  return updates.length ? updates : null;
}

// Plans the metadata batch for dragging a scene in the writing outline: before
// `beforeSceneId` in the target chapter, or to its end when null. Only chapters
// that lose or gain the scene are written. Returns null when nothing changes.
export function planSceneMove(
  chapters: OutlineChapter[],
  scenes: Entity[],
  sceneId: string,
  toChapterId: string,
  beforeSceneId: string | null,
): { entity: Entity }[] | null {
  const scene = scenes.find((s) => s.id === sceneId);
  if (!scene || beforeSceneId === sceneId || !chapters.some((c) => c.chapter.id === toChapterId)) return null;

  const updates: { entity: Entity }[] = [];
  for (const { chapter, sceneIds } of chapters) {
    const isTarget = chapter.id === toChapterId;
    if (!isTarget && !sceneIds.includes(sceneId)) continue;
    const without = sceneIds.filter((id) => id !== sceneId);
    let next = without;
    if (isTarget) {
      const at = beforeSceneId ? without.indexOf(beforeSceneId) : -1;
      next = at === -1 ? [...without, sceneId] : [...without.slice(0, at), sceneId, ...without.slice(at)];
    }
    if (next.length === sceneIds.length && next.every((id, i) => id === sceneIds[i])) continue;
    updates.push({ entity: { ...chapter, order: next } });
  }
  if (scene.chapter !== toChapterId) updates.push({ entity: { ...scene, chapter: toChapterId } });
  return updates.length > 0 ? updates : null;
}

// First free ID for a new entity; IDs must be unique across entity types.
export function uniqueId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

// Plans the batch for dragging a chapter before `beforeChapterId` (or to the
// end when null). Chapters form an `after` chain, so each chapter whose
// predecessor changes is rewritten; the first one gets no `after`.
export function planChapterMove(chapters: Entity[], chapterId: string, beforeChapterId: string | null): { entity: Entity }[] | null {
  const moving = chapters.find((c) => c.id === chapterId);
  if (!moving || beforeChapterId === chapterId) return null;
  const rest = chapters.filter((c) => c.id !== chapterId);
  const at = beforeChapterId ? rest.findIndex((c) => c.id === beforeChapterId) : rest.length;
  if (at === -1) return null;
  const next = [...rest.slice(0, at), moving, ...rest.slice(at)];
  const updates = next.flatMap((chapter, i) => {
    const after = i === 0 ? undefined : next[i - 1].id;
    return (chapter.after || undefined) === after ? [] : [{ entity: { ...chapter, after } }];
  });
  return updates.length > 0 ? updates : null;
}

// A renamed scene's id follows its new title, so title, id and filename do not
// drift apart. Older scenes keep their "scene-" prefix; an id that would not
// change stays as it is, and a taken one gets a numbered suffix.
export function renamedSceneId(sceneId: string, title: string, taken: Iterable<string>): string {
  const base = sceneIdBase(sceneId, title);
  if (base === sceneId) return sceneId;
  return uniqueId(base, [...taken].filter((id) => id !== sceneId));
}

// Id for a new scene split off `sceneId`: same naming as a rename.
export function splitSceneId(sceneId: string, title: string, taken: Iterable<string>): string {
  return uniqueId(sceneIdBase(sceneId, title), taken);
}

function sceneIdBase(sceneId: string, title: string): string {
  return (sceneId.startsWith("scene-") ? "scene-" : "") + (slugify(title) || "szene");
}
