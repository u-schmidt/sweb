/** correction — changing one paragraph of a scene's text from the tablet page. In a
 *  scene's text every line is a paragraph, a beat or empty (see lib/inlineBeats.ts). */

import { diffArrays } from "diff";
import { parseBeat } from "./inlineBeats";

export interface Paragraph {
  // 0-based line in the text with its beats.
  line: number;
  text: string;
}

export function paragraphsOf(body: string): Paragraph[] {
  return body.split("\n").flatMap((text, line) => (text.trim() && !parseBeat(text) ? [{ line, text }] : []));
}

/** The text with one line replaced. An emptied paragraph goes together with one of the
 *  empty lines around it. */
export function replaceParagraph(body: string, line: number, text: string): string {
  const lines = body.split("\n");
  if (text.trim()) {
    lines.splice(line, 1, ...text.trimEnd().split("\n"));
  } else {
    const between = line > 0 && !lines[line - 1].trim() && !(lines[line + 1] ?? "").trim();
    lines.splice(line, between && line + 1 < lines.length ? 2 : 1);
  }
  return lines.join("\n");
}

export type Rebased =
  // The paragraph is as it was; only other places have changed.
  | { kind: "clear"; body: string }
  // The correction is already in the text, such as when only the answer got lost.
  | { kind: "done" }
  // The paragraph itself has changed. `body` is the current text with `mine` in its place.
  | { kind: "changed"; theirs: string; mine: string; body: string };

/** Puts a correction made in `base` into the text as it is now. Changed lines next to
 *  each other count as one place unless their number stayed the same. */
export function rebaseCorrection(base: string, current: string, line: number, text: string): Rebased {
  let oldLine = 0;
  let newLine = 0;
  const parts = diffArrays(base.split("\n"), current.split("\n"));
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const size = part.value.length;
    if (part.added) {
      newLine += size;
      continue;
    }
    if (line >= oldLine + size) {
      oldLine += size;
      if (!part.removed) newLine += size;
      continue;
    }
    const at = line - oldLine;
    if (!part.removed) return { kind: "clear", body: replaceParagraph(current, newLine + at, text) };

    // Additions stand after or before what they replace.
    const after = parts[i + 1]?.added ? parts[i + 1].value : null;
    const before = !after && parts[i - 1]?.added ? parts[i - 1].value : null;
    let theirs = after ?? before ?? [];
    let start = before ? newLine - before.length : newLine;
    let mine = replaceParagraph(part.value.join("\n"), at, text);
    if (theirs.length === size) {
      theirs = [theirs[at]];
      start += at;
      mine = text.trimEnd();
    }
    if (theirs.join("\n") === mine) return { kind: "done" };
    const lines = current.split("\n");
    lines.splice(start, theirs.length, ...mine.split("\n"));
    return { kind: "changed", theirs: theirs.join("\n"), mine, body: lines.join("\n") };
  }
  return { kind: "changed", theirs: "", mine: text.trimEnd(), body: `${current}\n\n${text.trimEnd()}` };
}
