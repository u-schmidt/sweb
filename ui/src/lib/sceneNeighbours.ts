/** The scenes directly before and after a scene in reading order, across chapter
 *  boundaries. A scene without a chapter has no place in that order. */

import type { Entity } from "../types";
import { resolveChapterScenes } from "./manuscriptChapter";

export function sceneNeighbours(entities: Entity[], sceneId: string): { before?: Entity; after?: Entity } {
  const scenes = entities.filter((e) => e.type === "scene");
  const order = entities.filter((e) => e.type === "chapter").flatMap((chapter) => resolveChapterScenes(chapter, scenes));
  const at = order.findIndex((s) => s.id === sceneId);
  return at < 0 ? {} : { before: order[at - 1], after: order[at + 1] };
}
