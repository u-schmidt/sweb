/** sceneText — the texts that belong to a scene and how they are addressed.
 *
 *  A scene's file holds its metadata, its summary (a field) and, as its body,
 *  the scene text. Beats, notes and remarks are working material in files of their own,
 *  which exist only while they hold something. Every text has a key, the same
 *  one in `bodies`, `revisions` and the draft store: `<scene>` for the scene
 *  text, `<scene>::beats`, `<scene>::notes` and `<scene>::remarks` for the others. The summary
 *  has no file, so only its draft has a key: `<scene>::summary`. */

import type { Entity, StoryData } from "../types";

export type SideText = "beats" | "notes" | "remarks";
export type ScenePart = SideText | "summary";

const PARTS: readonly ScenePart[] = ["beats", "notes", "remarks", "summary"];
const SIDE_TEXTS = ["beats", "notes", "remarks"] as const;

/** What an entry holds of its scene besides the text, or null. */
export function sideTextOf(type: string): SideText | null {
  return SIDE_TEXTS.find((part) => type === `scene-${part}`) ?? null;
}

export function scenePartKey(sceneId: string, part: ScenePart): string {
  return `${sceneId}::${part}`;
}

/** Scene and part of a key that names something other than a scene's own text. */
export function parseScenePart(key: string): { sceneId: string; part: ScenePart } | null {
  const at = key.lastIndexOf("::");
  const part = PARTS.find((name) => name === key.slice(at + 2));
  return at > 0 && part ? { sceneId: key.slice(0, at), part } : null;
}

/** Beats and notes come without id and title. They get their key as id and the
 *  scene's title, so that every entry of a story has an id of its own. */
export function withSceneTextIds(story: StoryData): StoryData {
  const titles = new Map(story.entities.filter((e) => e.type === "scene").map((e) => [e.id, e.title]));
  return {
    ...story,
    entities: story.entities.map((entity) => {
      const part = sideTextOf(entity.type);
      if (!part || !entity.scene) return entity;
      return { ...entity, id: scenePartKey(entity.scene, part), title: titles.get(entity.scene) ?? entity.scene };
    }),
  };
}

/** Whether the scenes still have the earlier format, with version files. */
export function needsMigration(entities: Entity[]): boolean {
  return entities.some((e) => e.type === "scene-version");
}

/** Everything a draft can exist for: the files' texts and, for every scene, beats
 *  and notes that may not have a file yet (revision "") and the summary, whose
 *  revision is the summary itself. */
export function draftTexts({ entities, bodies, revisions }: StoryData): { bodies: Record<string, string>; revisions: Record<string, string> } {
  if (needsMigration(entities)) return { bodies, revisions };
  const texts = { bodies: { ...bodies }, revisions: { ...revisions } };
  for (const scene of entities) {
    if (scene.type !== "scene") continue;
    for (const part of SIDE_TEXTS) {
      const key = scenePartKey(scene.id, part);
      texts.bodies[key] ??= "";
      texts.revisions[key] ??= "";
    }
    texts.bodies[scenePartKey(scene.id, "summary")] = scene.summary ?? "";
    texts.revisions[scenePartKey(scene.id, "summary")] = scene.summary ?? "";
  }
  return texts;
}

// The blank line that conventionally follows the frontmatter is file layout, not
// text: editors hide it and put it back on every change, so a text does not open
// with an empty first line and the file stays as it was.
export function hiddenLead(body: string): string {
  return body.startsWith("\r\n") ? "\r\n" : body.startsWith("\n") ? "\n" : "";
}

// An empty "1. " is a prompt and not a beat.
export function hasBeats(beats: string): boolean {
  return beats.split("\n").some((line) => line.replace(/^\s*(?:\d+\.|[-*])(?=\s|$)/, "").trim());
}

// A line of dashes only (three or more): a divider, and a place to split a scene.
export function isSplitMarker(line: string): boolean {
  return /^-{3,}$/.test(line.trim());
}

// Grobe Wortzahl (auf Whitespace gesplittet) — reicht für eine Fortschritts-
// Orientierung, keine linguistisch exakte Zählung nötig.
export function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}
