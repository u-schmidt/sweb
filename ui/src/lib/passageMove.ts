/** passageMove — moves passages of a scene's text over the border to the scene
 *  before or after it. A passage is an entry of the scene's flow (lib/inlineBeats):
 *  a beat with its text, or the text between two dividers. Only passages at the
 *  border can move, so the story keeps its order: up are the first ones of a scene,
 *  down the last ones. A divider marks the seam, and the focus of every passage
 *  stays as it was, even where the other scene starts with another person. */

import type { Entity } from "../types";
import { beatName, beatPrefix, parseBeat, sceneFlow, type FlowEntry } from "./inlineBeats";
import { isSplitMarker } from "./sceneText";

export interface SceneSide {
  text: string;
  focus?: string;
}

export interface PassageMove {
  // New texts of the scene the passages leave and of the one they go to.
  source: string;
  target: string;
  count: number;
  words: number;
}

const SEAM = "\n\n---\n\n";

/** Moves the passages up to and including `index` to the end of the scene before.
 *  Undefined when nothing would be left behind. */
export function moveToSceneBefore(source: SceneSide, target: SceneSide, index: number, characters: Entity[]): PassageMove | undefined {
  const flow = sceneFlow(source.text, source.focus, characters);
  const next = flow[index + 1];
  if (index < 0 || !next) return undefined;
  const { before, after } = cut(source.text, flow, index + 1);
  const moved = keepFocus(before, flow[0].focus, focusAtEnd(target, characters), characters);
  return {
    source: `${keepFocus(after, next.focus, source.focus ?? "", characters)}\n`,
    target: `${target.text.trim() ? target.text.trimEnd() + SEAM : ""}${moved}\n`,
    ...size(flow.slice(0, index + 1)),
  };
}

/** Moves the passages from `index` on to the start of the scene after.
 *  Undefined when nothing would be left behind. */
export function moveToSceneAfter(source: SceneSide, target: SceneSide, index: number, characters: Entity[]): PassageMove | undefined {
  const flow = sceneFlow(source.text, source.focus, characters);
  if (index < 1 || index >= flow.length) return undefined;
  const { before, after } = cut(source.text, flow, index);
  const moved = keepFocus(after, flow[index].focus, target.focus ?? "", characters);
  const following = sceneFlow(target.text, target.focus, characters)[0];
  const rest = following ? keepFocus(target.text.trim(), following.focus, flow[flow.length - 1].focus, characters) : "";
  return {
    source: `${before}\n`,
    target: `${moved}${rest ? SEAM + rest : ""}\n`,
    ...size(flow.slice(index)),
  };
}

// The text before passage `index` and from it on. A divider between the two
// becomes the border of the scenes and drops out.
function cut(text: string, flow: FlowEntry[], index: number) {
  const lines = text.split("\n");
  let start = flow[index].line;
  const resume = start;
  if (flow[index].afterBreak) {
    while (start > 0 && !isSplitMarker(lines[start - 1] ?? "")) start--;
    start = Math.max(0, start - 1);
  }
  return { before: lines.slice(0, start).join("\n").trim(), after: lines.slice(resume).join("\n").trim() };
}

function size(moved: FlowEntry[]) {
  return { count: moved.length, words: moved.reduce((sum, entry) => sum + entry.words, 0) };
}

function focusAtEnd(side: SceneSide, characters: Entity[]): string {
  const flow = sceneFlow(side.text, side.focus, characters);
  return flow.length ? flow[flow.length - 1].focus : side.focus ?? "";
}

/** `text` with its first passage in the focus of `wanted`, where it would otherwise
 *  carry on with `carried`: the beat names the person, or a beat that does is put in
 *  front. A beat without text that only repeats the focus in effect drops out. */
export function keepFocus(text: string, wanted: string, carried: string, characters: Entity[]): string {
  const first = sceneFlow(text, carried, characters)[0];
  if (!wanted || !first) return text;
  const lines = text.split("\n");
  const beat = parseBeat(lines[first.line]);
  if (first.focus === wanted) {
    if (wanted !== carried || !beat?.name || beat.text.trim()) return text;
    lines.splice(first.line, 1);
    return lines.join("\n").trim();
  }
  const character = characters.find((c) => c.id === wanted);
  const prefix = beatPrefix(character ? beatName(characters, character) : wanted);
  if (beat) lines[first.line] = `${prefix}${beat.text} %%`;
  else lines.splice(first.line, 0, `${prefix} %%`);
  return lines.join("\n");
}
