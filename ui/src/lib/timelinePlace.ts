/** timelinePlace — where a scene stands on the timeline, and what has to be
 *  written to put it somewhere else. A scene in an event is ordered among the
 *  scenes of that event; a scene without one stands on the axis itself, beside
 *  the events and the other scenes without one. */

import type { Entity, TimelineItem } from "../types";

// What the scene can stand after, in timeline order, and what it stands after now.
export interface ScenePlace {
  options: Entity[];
  // "" when it has no predecessor there.
  value: string;
}

function surroundings(scene: Entity, entities: Entity[], timeline: TimelineItem[]) {
  const byId = new Map<string, Entity>();
  // A chapter may share its ID with an event; only these two are on the timeline.
  for (const entity of entities) if (entity.type === "event" || entity.type === "scene") byId.set(entity.id, entity);
  const ids = scene.event
    ? timeline.flatMap((item) => (item.type === "event" && item.id === scene.event ? item.scenes.map((s) => s.id) : []))
    : timeline.flatMap((item) => (item.type === "unassigned_bucket" ? [] : [item.id]));
  const nodes = ids.filter((id) => id !== scene.id).flatMap((id) => byId.get(id) ?? []);
  const known = new Set([scene.id, ...nodes.map((node) => node.id)]);
  // "After a scene of an event" means after that event on the axis. "" when the
  // timeline ignores the reference.
  const predecessor = (entity: Entity): string => {
    const after = entity["timeline-after"] ?? "";
    const id = scene.event ? after : byId.get(after)?.event || after;
    return known.has(id) && id !== entity.id ? id : "";
  };
  return { nodes, predecessor };
}

export function scenePlace(scene: Entity, entities: Entity[], timeline: TimelineItem[]): ScenePlace {
  const { nodes, predecessor } = surroundings(scene, entities, timeline);
  return { options: nodes, value: predecessor(scene) };
}

// Plans the batch that puts the scene directly after `afterId`: what followed
// the scene closes the gap, what followed `afterId` now follows the scene.
// "" makes it the first scene of its event, or takes a scene without an event
// off the timeline. null when nothing changes.
export function planScenePlace(
  scene: Entity, entities: Entity[], timeline: TimelineItem[], afterId: string,
): { entity: Entity }[] | null {
  const { nodes, predecessor } = surroundings(scene, entities, timeline);
  const current = predecessor(scene);
  if (afterId && (afterId === current || !nodes.some((node) => node.id === afterId))) return null;

  const oldAfter = scene["timeline-after"] || undefined;
  const after = new Map<string, string | undefined>();
  // A scene that was not placed yet leaves no gap; what refers to it stays with it.
  if (afterId !== current && (scene.event || oldAfter)) {
    for (const node of nodes) if (predecessor(node) === scene.id) after.set(node.id, current || !scene.event ? oldAfter : undefined);
  }
  let newAfter: string | undefined = afterId || undefined;
  if (afterId || scene.event) {
    for (const node of nodes) {
      if (node.id === afterId || predecessor(node) !== afterId) continue;
      // Keeps the more exact "after this scene of the event".
      if (afterId && newAfter === afterId) newAfter = node["timeline-after"];
      after.set(node.id, scene.id);
    }
  }
  const updates = nodes
    .filter((node) => after.has(node.id) && (node["timeline-after"] || undefined) !== after.get(node.id))
    .map((node) => ({ entity: { ...node, "timeline-after": after.get(node.id) } }));
  if (newAfter === oldAfter && updates.length === 0) return null;
  return [{ entity: { ...scene, "timeline-after": newAfter } }, ...updates];
}
