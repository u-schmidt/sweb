/** theme — wendet das gewählte Theme (Settings.theme) als data-theme-Attribut
 *  auf <html> an. Die eigentlichen Farbwerte stehen als CSS-Variablen in
 *  styles.css (pro [data-theme]); hier nur das Setzen des Attributs, zentral
 *  statt dupliziert zwischen main.tsx (Start) und SettingsPage.tsx (Wechsel).
 *
 *  Der zuletzt angewendete Wert wird zusätzlich in localStorage gecacht:
 *  `initTheme()` liest ihn SYNCHRON, bevor React überhaupt rendert (siehe
 *  main.tsx) — sonst zeigt die App beim Start kurz das dunkle Standard-Theme,
 *  bevor die async geladenen Settings (mit z.B. "light") eintreffen. */

const VALID_THEMES = new Set(["dark", "light"]);
const STORAGE_KEY = "sweb.theme";

function normalize(theme: string | null | undefined): string {
  return VALID_THEMES.has(theme ?? "") ? (theme as string) : "dark";
}

export function applyTheme(theme: string | null | undefined) {
  const t = normalize(theme);
  document.documentElement.dataset.theme = t;
  window.localStorage.setItem(STORAGE_KEY, t);
}

// Synchroner Best-Guess vor dem ersten Render (siehe main.tsx). Die spätere
// applyTheme(settings.theme) beim Settings-Load korrigiert bei Bedarf.
export function initTheme() {
  document.documentElement.dataset.theme = normalize(window.localStorage.getItem(STORAGE_KEY));
}
