/** resolveEditorEntity — löst eine EditorView-`entityId` zur Entität und ihrem
 *  Anzeige-Titel auf. Geteilt zwischen EditorView (Editor-Inhalt) und App
 *  (Sidebar-Einträge, Verlauf, Chat-Kontext). */

import type { Entity } from "../types";

export interface ResolvedEditorEntity {
  entity: Entity | null;
  displayTitle: string;
}

export function resolveEditorEntity(entities: Entity[], entityId: string): ResolvedEditorEntity {
  // Version files of the earlier scene format are never edited here, and an id
  // that names more than one entry is unsafe to write to.
  const candidates = entities.filter((e) => e.type !== "scene-version" && e.id === entityId);
  const entity = candidates.length === 1 ? candidates[0] : null;
  return { entity, displayTitle: entity?.title ?? "" };
}
