/** inlineBeats — beats that stand in the scene text itself, as a line of their own
 *  above the passage they describe:
 *
 *    %% @Mara: Das Fernrohr klemmt %%
 *    Mara drehte noch einmal am Rad …
 *
 *  `%% … %%` is Obsidian's comment, which its reading view leaves out. The name is
 *  optional: without one the focus stays with the person before, and a scene starts
 *  with its own focus. A beat is never part of the story's text: whatever reads or
 *  counts the text goes through `proseOf`. */

import type { Entity } from "../types";
import { isSplitMarker, wordCount } from "./sceneText";

export interface BeatLine {
  // The name as written, or null.
  name: string | null;
  text: string;
  // Where the text starts and ends within the line; the rest is markup.
  from: number;
  to: number;
}

const BEAT = /^(\s*%% ?(?: *@([^\s:%][^:%]*):[ \t]?)?)(.*?)( ?%%\s*)$/;

export function parseBeat(line: string): BeatLine | null {
  const match = BEAT.exec(line);
  if (!match) return null;
  const from = match[1].length;
  return { name: match[2]?.trim() ?? null, text: match[3], from, to: from + match[3].length };
}

export function beatPrefix(name: string | null): string {
  return name ? `%% @${name}: ` : "%% ";
}

/** The story's text without its beats. */
export function proseOf(text: string): string {
  return text.includes("%%") ? text.split("\n").filter((line) => !parseBeat(line)).join("\n") : text;
}

/** The character a name in a beat means: title, alias or id, or one word of a name
 *  that only one character has. */
export function characterNamed(characters: Entity[], name: string): Entity | undefined {
  const wanted = name.trim().toLowerCase();
  const names = (c: Entity) => [c.title, c.id, ...(c.aliases ?? [])].filter(Boolean).map((n) => n.toLowerCase());
  const exact = characters.find((c) => names(c).includes(wanted));
  if (exact) return exact;
  const partial = characters.filter((c) => names(c).some((n) => n.split(/\s+/).includes(wanted)));
  return partial.length === 1 ? partial[0] : undefined;
}

/** How a character is written in a beat. A title that the markup cannot hold, or
 *  that means someone else, gives way to the id. */
export function beatName(characters: Entity[], character: Entity): string {
  const fits = !/[:%\n]/.test(character.title) && /^\S/.test(character.title);
  return fits && characterNamed(characters, character.title)?.id === character.id ? character.title : character.id;
}

export interface FlowEntry {
  // 0-based line of the beat, or of the passage's first words.
  line: number;
  // A passage without a beat is shown by its first words.
  isBeat: boolean;
  text: string;
  // The id of the character in focus here; an unknown name stays a name.
  focus: string;
  words: number;
  // A divider (`---`) stands before it.
  afterBreak: boolean;
}

const EXCERPT = 90;

/** A scene's passages in order: one per beat, and one for every stretch of text
 *  between dividers that has none. */
export function sceneFlow(text: string, sceneFocus: string | undefined, characters: Entity[]): FlowEntry[] {
  const entries: FlowEntry[] = [];
  let current: FlowEntry | null = null;
  let focus = sceneFocus ?? "";
  let afterBreak = false;
  const add = (entry: Pick<FlowEntry, "line" | "isBeat" | "text">) => {
    current = { ...entry, focus, words: 0, afterBreak };
    afterBreak = false;
    entries.push(current);
    return current;
  };
  text.split("\n").forEach((line, index) => {
    if (!line.trim()) return;
    if (isSplitMarker(line)) {
      current = null;
      afterBreak = entries.length > 0;
      return;
    }
    const beat = parseBeat(line);
    if (beat) {
      if (beat.name) focus = characterNamed(characters, beat.name)?.id ?? beat.name;
      add({ line: index, isBeat: true, text: beat.text.trim() });
      return;
    }
    const words = line.trim();
    const excerpt = words.length > EXCERPT ? `${words.slice(0, EXCERPT).trimEnd()}…` : words;
    // A beat without text only names the focus; its passage shows its first words.
    if (current?.isBeat && !current.text) Object.assign(current, { isBeat: false, text: excerpt });
    const entry = current ?? add({ line: index, isBeat: false, text: excerpt });
    entry.words += wordCount(line);
  });
  return entries;
}

/** Translates the number of a search hit between the text with its beats and the
 *  text without them. `hits` are the offsets of all hits in the text with beats.
 *  Undefined when the hit is in a beat and has no counterpart. */
export function hitWithoutBeats(text: string, hits: number[], occurrence: number): number | undefined {
  const inProse = proseHits(text, hits);
  return inProse[occurrence] ? inProse.slice(0, occurrence).filter(Boolean).length : undefined;
}

export function hitWithBeats(text: string, hits: number[], occurrence: number): number | undefined {
  let seen = -1;
  const index = proseHits(text, hits).findIndex((prose) => prose && ++seen === occurrence);
  return index < 0 ? undefined : index;
}

function proseHits(text: string, hits: number[]): boolean[] {
  return hits.map((hit) => {
    const end = text.indexOf("\n", hit);
    return !parseBeat(text.slice(text.lastIndexOf("\n", hit - 1) + 1, end < 0 ? text.length : end));
  });
}
