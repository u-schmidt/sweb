/** sceneVersion — Parsing-Helfer für den Body einer scene-version.
 *  Der Body ist konventionell in zwei Abschnitte gegliedert: "## Beats"
 *  (Stichpunkt-Gliederung) und "## Ausformulierung" (der eigentliche Prosa-
 *  Text). Gemeinsam genutzt von ScenesView (Versions-Detail) und ChaptersPage
 *  (Manuskript-Ansicht — kompiliert die Ausformulierung mehrerer Szenen). */

export function extractBeats(body: string): string[] {
  const beats: string[] = [];
  const inBeats = /##\s*Beats/i;
  const inForm = /##\s*Ausformulierung/i;
  let capturing = false;
  for (const line of body.split("\n")) {
    if (inForm.test(line)) break;
    if (inBeats.test(line)) { capturing = true; continue; }
    if (!capturing) continue;
    const m = line.match(/^\s*(?:\d+\.|[-*])\s*(.*)/);
    if (m) beats.push(m[1].trim());
  }
  return beats;
}

export function extractProse(body: string): string {
  const idx = body.indexOf("## Ausformulierung");
  if (idx === -1) return "";
  return body.slice(idx + "## Ausformulierung".length).trim();
}

// Grobe Wortzahl (auf Whitespace gesplittet) — reicht für eine Fortschritts-
// Orientierung, keine linguistisch exakte Zählung nötig.
export function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}
