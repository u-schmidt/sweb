/** editorMode — which face the editor in Schreiben shows: the text to write
 *  ("edit"), rendered to read ("preview") or the entry's Steckbrief
 *  ("overview", see EntityOverview). Remembered across texts and restarts, so
 *  going through scenes in the overview stays in the overview. Chapters have
 *  their own: reading one between two scenes must not turn the next scene into
 *  a preview. App sets it before opening something in a certain mode (a
 *  chapter from the outline, a link from another page). */

export type EditorMode = "edit" | "preview" | "overview";

const KEY = "sweb.editorMode";
const CHAPTER_KEY = "sweb.editorMode.chapter";
const MODES: readonly EditorMode[] = ["edit", "preview", "overview"];

export function storedEditorMode(entityType?: string): EditorMode {
  const fallback = entityType === "chapter" ? "preview" : "edit";
  try {
    const value = window.localStorage.getItem(entityType === "chapter" ? CHAPTER_KEY : KEY);
    return MODES.includes(value as EditorMode) ? (value as EditorMode) : fallback;
  } catch {
    return fallback;
  }
}

export function storeEditorMode(mode: EditorMode, entityType?: string) {
  try {
    window.localStorage.setItem(entityType === "chapter" ? CHAPTER_KEY : KEY, mode);
  } catch {
    // Only a convenience: without storage the editor starts in its default mode.
  }
}
