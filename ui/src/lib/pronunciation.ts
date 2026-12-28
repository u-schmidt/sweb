/** pronunciation — words a voice says wrongly, and how they are written for it instead.
 *  The list belongs to the story (`pronunciation` in its file); only what is sent to
 *  the voice changes, never the text. */

import type { Pronunciation } from "../types";

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LETTER = "\\p{L}\\p{N}";

/** `text` as it is sent to the voice. Whole words only. Case counts, as it tells words
 *  apart in German, but an entry in lower case also holds at the start of a sentence.
 *  A name keeps its genitive s. */
export function pronounce(text: string, words: Pronunciation): string {
  const spoken = new Map<string, string>();
  for (const [word, as] of Object.entries(words)) {
    const key = word.trim().normalize("NFC");
    if (!key || !as.trim()) continue;
    spoken.set(key, as.trim());
    const capital = key[0].toUpperCase() + key.slice(1);
    if (capital !== key && !(capital in words)) spoken.set(capital, as.trim());
  }
  if (!spoken.size) return text;
  // The longest first: "Anna Lena" before "Anna".
  const all = [...spoken.keys()].sort((a, b) => b.length - a.length).map((word) => {
    // Short ones would turn into other words: "Da" and "Das".
    const name = word.length > 2 && word[0] !== word[0].toLowerCase();
    return escape(word) + (name ? "(?:['’]?s)?" : "");
  });
  const find = new RegExp(`(^|[^${LETTER}])(${all.join("|")})(?![${LETTER}])`, "gu");
  return text.normalize("NFC").replace(find, (_, before: string, found: string) => {
    const exact = spoken.get(found);
    return before + (exact ?? `${spoken.get(found.replace(/['’]?s$/, ""))}s`);
  });
}

/** The word a selection or the cursor means, or "" where it is none. */
export function wordAt(text: string, selection: { anchor: number; head: number } | undefined): string {
  if (!selection) return "";
  const from = Math.min(selection.anchor, selection.head);
  const to = Math.max(selection.anchor, selection.head);
  const clean = (word: string) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  if (from !== to) {
    const chosen = clean(text.slice(from, to));
    return chosen.length <= 60 && !chosen.includes("\n") ? chosen : "";
  }
  const before = /[\p{L}\p{N}'’-]*$/u.exec(text.slice(Math.max(0, from - 60), from))![0];
  return clean(before + /^[\p{L}\p{N}'’-]*/u.exec(text.slice(from, from + 60))![0]);
}
