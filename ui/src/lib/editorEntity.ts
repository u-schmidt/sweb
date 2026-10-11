/** resolveEditorEntity — löst eine EditorView-`entityId` (roh oder das
 *  zusammengesetzte `${scene}::${version}`-Format für Scene-Versionen) zur
 *  Entität, ihrem Anzeige-Titel und ihrem Body-Key auf. Geteilt zwischen
 *  EditorView (Editor-Inhalt) und App (Sidebar-Eintrag "Zurück zum Editor"),
 *  damit die Scene-Version-Sonderfälle nicht zweimal gepflegt werden müssen. */

import type { Entity } from "../types";

export interface ResolvedEditorEntity {
  entity: Entity | null;
  displayTitle: string;
  bodyKey: string;
}

export function resolveEditorEntity(entities: Entity[], entityId: string): ResolvedEditorEntity {
  // Scene-Versionen werden über den zusammengesetzten Key `${scene}::${id}`
  // identifiziert (die reine Versions-ID kollidiert über Szenen hinweg, z.B.
  // "V1" bei mehreren Szenen). Parse ihn in scene + id.
  const isSceneVersionKey = entityId.includes("::");
  const sceneVersionScene = isSceneVersionKey ? entityId.split("::")[0] : null;
  const sceneVersionId = isSceneVersionKey ? entityId.split("::")[1] : null;

  const candidates = entities.filter((e) => isSceneVersionKey
    ? entityId.split("::").length === 2 && e.type === "scene-version" && e.scene === sceneVersionScene && e.id === sceneVersionId
    : e.type !== "scene-version" && e.id === entityId);
  // A plain ID never selects a scene version; ambiguous entities are unsafe to edit.
  const entity = candidates.length === 1 ? candidates[0] : null;

  // Titel: Scene-Versionen haben kein eigenes `title` — baue ihn aus der
  // zugehörigen Scene + Label auf (z.B. "Treffen — Version V1"), sobald es mehr als eine gibt.
  const displayTitle = entity
    ? entity.type === "scene-version"
      ? (() => {
          const scene = entity.scene ? entities.find((e) => e.type === "scene" && e.id === entity.scene) : null;
          const base = scene?.title ?? entity.scene ?? entity.id;
          // Die Version gehört nur zum Titel, wenn es etwas zu unterscheiden gibt.
          const alternatives = entities.filter((e) => e.type === "scene-version" && e.scene === entity.scene).length;
          return alternatives > 1 ? `${base} — Version ${entity.label || entity.id}` : base;
        })()
      : entity.title
    : "";

  // Body-Key: Scene-Versionen liegen unter `${scene}::${id}` (nicht unter
  // entity.id), alle anderen Entitäten unter entity.id.
  const bodyKey = entity && entity.type === "scene-version" && entity.scene
    ? `${entity.scene}::${entity.id}`
    : entity
      ? entity.id
      : "";

  return { entity, displayTitle, bodyKey };
}
