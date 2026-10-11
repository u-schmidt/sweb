import type { Entity } from "../types";

export interface OutlineChapter {
  chapter: Entity;
  // Resolved reading order (see resolveChapterScenes), not the raw `order` field.
  sceneIds: string[];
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
