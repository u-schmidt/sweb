/** editorFont — the font for writing: every multi-line text field (the
 *  editors in Schreiben, the description and notes editors, the chat input),
 *  set in Settings → Darstellung. Applied as the CSS variable --editor-font
 *  on the page, live while choosing; all of these fonts come with macOS, so
 *  nothing is bundled. "mono" is the font the editors used before. */

export const EDITOR_FONTS = {
  mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
  system: '-apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", sans-serif',
  newyork: 'ui-serif, "New York", Georgia, serif',
  charter: 'Charter, "Bitstream Charter", Georgia, serif',
  iowan: '"Iowan Old Style", Georgia, serif',
  georgia: 'Georgia, serif',
} as const;

export type EditorFont = keyof typeof EDITOR_FONTS;
export const DEFAULT_EDITOR_FONT: EditorFont = "mono";
const STORAGE_KEY = "sweb.editorFont";

export function normalizeEditorFont(value: string | null | undefined): EditorFont {
  return value && value in EDITOR_FONTS ? (value as EditorFont) : DEFAULT_EDITOR_FONT;
}

export function applyEditorFont(value: string | null | undefined) {
  const font = normalizeEditorFont(value);
  document.documentElement.style.setProperty("--editor-font", EDITOR_FONTS[font]);
  try {
    window.localStorage.setItem(STORAGE_KEY, font);
  } catch {
    // Only the first paint uses it; the settings load sets it anyway.
  }
}

// Before the first render (see main.tsx), from the last choice.
export function initEditorFont() {
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    stored = null;
  }
  applyEditorFont(stored);
}
