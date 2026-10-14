import type { Entity } from "../types";

// Tags already in use, most used first, so the same spelling gets picked again.
export function tagsInUse(entities: Entity[]): string[] {
  const counts = new Map<string, number>();
  for (const entity of entities) for (const tag of entity.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de")).map(([tag]) => tag);
}

// Adds a typed tag. An existing tag that differs only in case is reused, so
// "fokus" and "Fokus" never become two tags. Returns null when nothing changes.
export function addTag(current: string[], typed: string, known: string[]): string[] | null {
  const cleaned = typed.trim().replace(/^#+/, "").trim();
  if (!cleaned) return null;
  const same = (tag: string) => tag.toLocaleLowerCase("de") === cleaned.toLocaleLowerCase("de");
  if (current.some(same)) return null;
  return [...current, known.find(same) ?? cleaned];
}
