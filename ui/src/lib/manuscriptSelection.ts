import type { Entity } from "../types";

// Selection and progress are independent: a draft can be selected for the manuscript.
export function manuscriptSelection(scene: Entity, versions: Entity[]) {
  const candidates = versions.filter(v => v.type === "scene-version" && v.scene === scene.id);
  const selected = scene["selected-version"];
  const matches = selected ? candidates.filter(v => v.id === selected) : [];
  if (selected && matches.length !== 1) return { issue: true, versionId: null, reason: "missingOrAmbiguous" };
  if (matches.length === 1) return { issue: false, versionId: matches[0].id, reason: "explicit" };
  if (candidates.length === 1) return { issue: false, versionId: candidates[0].id, reason: "automatic" };
  return { issue: true, versionId: null, reason: candidates.length === 0 ? "noVersions" : "noSelection" };
}
