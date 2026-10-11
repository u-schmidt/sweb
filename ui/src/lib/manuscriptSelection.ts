import type { Entity } from "../types";

// Selection and progress are independent: a draft can be selected for the manuscript.
export function manuscriptSelection(scene: Entity, versions: Entity[]) {
  const candidates = versions.filter(v => v.type === "scene-version" && v.scene === scene.id);
  const selected = scene["selected-version"];
  const matches = selected ? candidates.filter(v => v.id === selected) : [];
  if (selected && matches.length !== 1) return { issue: true, versionId: null, label: "Manuskript-Auswahl fehlt oder ist mehrdeutig" };
  if (matches.length === 1) return { issue: false, versionId: matches[0].id, label: `Manuskript-Version: ${matches[0].label || matches[0].id}` };
  if (candidates.length === 1) return { issue: false, versionId: candidates[0].id, label: "Manuskript-Version: einzige Version (automatisch)" };
  return { issue: true, versionId: null, label: candidates.length === 0 ? "Keine Version vorhanden" : "Keine Manuskript-Version gewählt" };
}
