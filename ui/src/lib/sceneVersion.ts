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
  const after = body.slice(idx + "## Ausformulierung".length);
  // Notizen (Arbeitsmaterial, kein Prosa-Text) abschneiden — sie fließen
  // nicht in die Kapitel-Ausformulierung ein, analog zu den Beats.
  const notesIdx = after.indexOf("## Notizen");
  return (notesIdx === -1 ? after : after.slice(0, notesIdx)).trim();
}

// Extrahiert den "## Notizen"-Abschnitt (Details, Formulierungen, Hintergrund-
// infos aus der AI-Zusammenarbeit, die keine Beats sind). Wird in Kapiteln
// ausgefiltert, aber in der Szenen-Ansicht als Arbeitsmaterial angezeigt.
export function extractNotes(body: string): string {
  const idx = body.indexOf("## Notizen");
  if (idx === -1) return "";
  return body.slice(idx + "## Notizen".length).trim();
}

// Grobe Wortzahl (auf Whitespace gesplittet) — reicht für eine Fortschritts-
// Orientierung, keine linguistisch exakte Zählung nötig.
export function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}
