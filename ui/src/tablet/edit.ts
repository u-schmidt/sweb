/** One paragraph being corrected, with the text it was opened in. It is kept in the
 *  browser until it is saved or dropped: a tablet closes pages on its own. */

import { rebaseCorrection, replaceParagraph } from "../lib/correction";
import { ApiError, saveScene } from "./api";

export interface Edit {
  story: string;
  scene: string;
  body: string;
  revision: string;
  line: number;
  text: string;
}

export interface Conflict {
  theirs: string;
  mine: string;
  // The scene's text with `mine` in it, for the revision it was made from.
  body: string;
  revision: string;
}

const key = (story: string) => `sweb.tablet.edit.${story}`;

export function storedEdit(story: string): Edit | null {
  try {
    return JSON.parse(localStorage.getItem(key(story)) ?? "null") as Edit | null;
  } catch {
    return null;
  }
}

export function storeEdit(story: string, edit: Edit | null) {
  if (edit) localStorage.setItem(key(story), JSON.stringify(edit));
  else localStorage.removeItem(key(story));
}

// `text` is what was written; without it, the correction was there already.
export type SaveResult = { saved: true; checkpoint: boolean; text?: { body: string; revision: string } } | { saved: false; conflict: Conflict };

/** Saves a correction. When the scene has changed meanwhile but not this paragraph, the
 *  correction goes into the new text; otherwise nothing is written and both are returned.
 *  `decided` is a conflict settled in favour of the correction. */
export async function saveEdit(edit: Edit, decided?: Conflict): Promise<SaveResult> {
  let body = decided?.body ?? replaceParagraph(edit.body, edit.line, edit.text);
  let revision = decided?.revision ?? edit.revision;
  for (let attempt = 0; ; attempt++) {
    try {
      const { checkpoint, revision: written } = await saveScene(edit.story, edit.scene, revision, body);
      return { saved: true, checkpoint, text: { body, revision: written } };
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== "conflict" || !error.current || attempt === 3) throw error;
      const rebased = rebaseCorrection(edit.body, error.current.body, edit.line, edit.text);
      if (rebased.kind === "done") return { saved: true, checkpoint: true };
      revision = error.current.revision;
      if (rebased.kind === "changed") return { saved: false, conflict: { ...rebased, revision } };
      body = rebased.body;
    }
  }
}
