import type { Entity } from "../types";

// Metadata saves send the entity as the UI read it (`base`) next to the one it wants. The
// backend then writes only the fields that differ between the two and keeps every other field
// as the file holds it now; a changed field that someone else changed differently since is
// refused as `fields_changed` (see writer::merge_changes).

/** Same file: ordinary ids are global, scene versions are scoped to their scene. */
export function sameEntity(a: Entity, b: Entity): boolean {
  if (a.type !== b.type || a.id !== b.id) return false;
  return a.type !== "scene-version" || a.scene === b.scene;
}

/** Batch entries with the entity each was planned from, where the UI knows it. */
export function withBases(updates: { entity: Entity }[], known: Entity[]): { entity: Entity; base?: Entity }[] {
  return updates.map(({ entity }) => ({ entity, base: known.find((candidate) => sameEntity(candidate, entity)) }));
}
