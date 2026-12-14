/** deskEntry — what belongs to the outline in Schreiben. Scenes and chapters
 *  have a row there, so they open as part of Schreiben itself. Every other text
 *  (a character, a place, …) has none; it is listed below "Schreiben" in the
 *  sidebar while it is open. */

import type { Entity } from "../types";
import { resolveEditorEntity } from "./editorEntity";

export function isOutlineText(entities: Entity[], entityId: string): boolean {
  const type = resolveEditorEntity(entities, entityId).entity?.type;
  return type === "scene-version" || type === "chapter";
}

/** The open texts to list in the sidebar, without entries that are gone. */
export function openSideTexts(entities: Entity[], openIds: string[]): { id: string; title: string }[] {
  return openIds.flatMap((id) => {
    const { entity, displayTitle } = resolveEditorEntity(entities, id);
    return entity && !isOutlineText(entities, id) ? [{ id, title: displayTitle || id }] : [];
  });
}

/** Whether the outline follows the timeline or the chapters. */
export type OutlineMode = "timeline" | "chapters";
const OUTLINE_MODE_KEY = "sweb.deskOutlineMode";

export function storedOutlineMode(): OutlineMode {
  return window.localStorage.getItem(OUTLINE_MODE_KEY) === "chapters" ? "chapters" : "timeline";
}

export function storeOutlineMode(mode: OutlineMode) {
  window.localStorage.setItem(OUTLINE_MODE_KEY, mode);
}
