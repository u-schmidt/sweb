/** Whose eyes a scene is seen through. A scene has a focus of its own, and a beat in the
 *  text can hand it to someone else from there on (see lib/inlineBeats.ts). */

import { characterNamed, parseBeat } from "../lib/inlineBeats";
import type { Entity } from "../types";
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
