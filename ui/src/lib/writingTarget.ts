import type { Entity } from "../types";

// Direct writing must not choose an arbitrary version when a scene has alternatives.
export function sceneWritingTarget(entities: Entity[], sceneId: string): { entityKey: string; versionLabel: string } | null {
  const scenes = entities.filter(e => e.type === "scene" && e.id === sceneId);
  if (scenes.length !== 1) return null;
  const versions = entities.filter(e => e.type === "scene-version" && e.scene === sceneId);
  const selected = scenes[0]["selected-version"];
  const candidates = selected ? versions.filter(v => v.id === selected) : versions.length === 1 ? versions : [];
  if (candidates.length !== 1) return null;
  const version = candidates[0];
  return { entityKey: `${sceneId}::${version.id}`, versionLabel: version.label || version.id };
}
