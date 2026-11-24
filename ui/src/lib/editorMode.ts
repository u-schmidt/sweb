/** editorMode — which face the editor in Schreiben shows: the text to write
 *  ("edit"), rendered ("preview") or the entry's Steckbrief ("overview", see
 *  EntityOverview). Remembered across texts and restarts, so going through
 *  scenes in the overview stays in the overview. App sets it before opening
 *  something that should show its overview (a chapter from the outline, a
 *  link from another page). */

export type EditorMode = "edit" | "preview" | "overview";

const KEY = "sweb.editorMode";
const MODES: readonly EditorMode[] = ["edit", "preview", "overview"];

export function storedEditorMode(): EditorMode {
  try {
    const value = window.localStorage.getItem(KEY);
    return MODES.includes(value as EditorMode) ? (value as EditorMode) : "edit";
  } catch {
    return "edit";
  }
}

export function storeEditorMode(mode: EditorMode) {
  try {
    window.localStorage.setItem(KEY, mode);
  } catch {
    // Only a convenience: without storage the editor starts in "edit".
  }
}
