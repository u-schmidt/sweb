/** entityLinks — the direct connections of one entity, grouped for the
 *  Kontext panel ("Szenen als Fokus", "Beziehungen", "Ort" …). Built from the
 *  same edges as the old graph (see graph.rs), in both directions, so it
 *  works for every entity type. Scenes are listed in timeline order. */

import type { Edge, Entity } from "../types";

// Group keys; their labels live in i18n under "contextLinks".
export type LinkGroupKey =
  | "relationships"
  | "focus" | "present" | "location" | "event" | "chapter" | "before" | "after"
  | "scenesAsFocus" | "scenesAsPresent" | "scenesHere" | "scenesOfEvent" | "scenesInChapter"
  | "parentLocation" | "childLocations";

export interface LinkItem {
  entity: Entity;
  note?: string; // e.g. the relationship label
}

export interface LinkGroup {
  key: LinkGroupKey;
  items: LinkItem[];
}

const GROUP_ORDER: LinkGroupKey[] = [
  "relationships", "event", "focus", "present", "location", "chapter", "before", "after",
  "scenesAsFocus", "scenesAsPresent", "scenesHere", "scenesOfEvent", "scenesInChapter",
  "parentLocation", "childLocations",
];

// Which group an edge lands in, seen from `from` (out) or from `to` (in).
function groupFor(edge: Edge, outgoing: boolean): LinkGroupKey | null {
  switch (edge.kind) {
    case "relationship": return "relationships";
    case "focus": return outgoing ? "focus" : "scenesAsFocus";
    case "present": return outgoing ? "present" : "scenesAsPresent";
    case "located": return outgoing ? "location" : "scenesHere";
    case "marks": return outgoing ? "event" : "scenesOfEvent";
    // A scene names its chapter, and the chapter lists its scenes: both
    // directions land in the same two groups, without duplicates.
    case "in_chapter": return outgoing ? "chapter" : "scenesInChapter";
    case "orders": return outgoing ? "scenesInChapter" : "chapter";
    case "child_of": return outgoing ? "parentLocation" : "childLocations";
    // "A after B": seen from A, B comes before; seen from B, A comes after.
    case "timeline_after": return outgoing ? "before" : "after";
    default: return null; // version_of and anything unknown
  }
}

export function entityLinkGroups(
  entityId: string,
  entities: Entity[],
  edges: Edge[],
  sceneOrder: string[] = [],
  skip: LinkGroupKey[] = [],
): LinkGroup[] {
  const byId = new Map(entities.map((e) => [e.id, e]));
  const groups = new Map<LinkGroupKey, LinkItem[]>();
  for (const edge of edges) {
    const outgoing = edge.from === entityId;
    if (!outgoing && edge.to !== entityId) continue;
    const key = groupFor(edge, outgoing);
    if (!key || skip.includes(key)) continue;
    const other = byId.get(outgoing ? edge.to : edge.from);
    if (!other || other.id === entityId) continue;
    const list = groups.get(key) ?? [];
    if (list.some((item) => item.entity.id === other.id)) continue;
    const note = key === "relationships" ? (outgoing ? edge.label : edge.reverse_label ?? edge.label) : undefined;
    list.push(note ? { entity: other, note } : { entity: other });
    groups.set(key, list);
  }
  // The focus character is usually also listed as present; show it once, as
  // focus (on a scene), and such scenes once, as focus (on a character).
  const dropDuplicates = (keep: LinkGroupKey, from: LinkGroupKey) => {
    const kept = new Set((groups.get(keep) ?? []).map((i) => i.entity.id));
    if (groups.has(from)) groups.set(from, groups.get(from)!.filter((i) => !kept.has(i.entity.id)));
  };
  dropDuplicates("focus", "present");
  dropDuplicates("scenesAsFocus", "scenesAsPresent");

  const position = new Map(sceneOrder.map((id, i) => [id, i]));
  const order = (item: LinkItem) => position.get(item.entity.id) ?? Number.MAX_SAFE_INTEGER;
  return GROUP_ORDER.filter((key) => (groups.get(key)?.length ?? 0) > 0).map((key) => ({
    key,
    items: [...groups.get(key)!].sort((a, b) => order(a) - order(b) || a.entity.title.localeCompare(b.entity.title, "de")),
  }));
}
