/** Whose eyes a scene is seen through. A scene has a focus of its own, and a beat in the
 *  text can hand it to someone else from there on (see lib/inlineBeats.ts). */

import { buildCharacterColorMap } from "../lib/characterColors";
import { characterNamed, parseBeat } from "../lib/inlineBeats";
import type { Edge, Entity } from "../types";
import type { TabletScene, TabletStory } from "./api";

export type Names = TabletStory["characters"];

const titleOf = (names: Names, id: string) => names.find((c) => c.id === id)?.title || id;

/** The focus at each line of a scene's text, as a name; "" where there is none. */
export function focusByLine(body: string, focus: string | null, names: Names): string[] {
  let current = focus ? titleOf(names, focus) : "";
  return body.split("\n").map((line) => {
    const name = parseBeat(line)?.name;
    if (name) current = characterNamed(names as unknown as Entity[], name)?.title || name;
    return current;
  });
}

/** Everyone in the scene but `shown`, by name. */
export function othersIn(scene: TabletScene, names: Names, shown: string): string[] {
  const present = scene.focus ? [scene.focus, ...scene.characters] : scene.characters;
  return [...new Set(present)].map((id) => titleOf(names, id)).filter((name) => name !== shown);
}

/** Each character's colour, by id: the same as in the app, which gives them out in the
 *  order the characters appear in the scenes. */
export type Colors = Map<string, string>;
export function characterColors(story: TabletStory): Colors {
  const known = new Set(story.characters.map((c) => c.id));
  const edges = story.scenes.flatMap((scene) => [scene.focus, ...scene.characters]
    .filter((id): id is string => !!id && known.has(id))
    .map((id) => ({ from: scene.id, to: id, kind: "present" }) as Edge));
  return buildCharacterColorMap(story.scenes.map((s) => ({ id: s.id, type: "scene" }) as Entity), edges);
}

/** The colour behind a name as it is shown; neutral for someone without one. */
export function colorOf(name: string, names: Names, colors: Colors): string {
  const id = characterNamed(names as unknown as Entity[], name)?.id;
  return (id && colors.get(id)) || "bg-surface-2 text-ink-secondary";
}
