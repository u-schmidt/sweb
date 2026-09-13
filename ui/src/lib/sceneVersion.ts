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

// Tausendertrennzeichen für angezeigte Wortzahlen (z.B. "1.234") — ab ein
// paar tausend Wörtern sonst auf einen Blick schwer lesbar.
export function formatWordCount(n: number): string {
  return n.toLocaleString("de-DE");
}

// ============ Strukturierter Editor (EditorView) ============
// Anders als extractBeats/extractProse/extractNotes oben (rein lesend, für
// die Anzeige) müssen split/join hier REVERSIBEL sein: das Ergebnis von
// splitSceneVersionBody wird direkt editiert und über joinSceneVersionBody
// wieder zu einem Body zusammengesetzt, der auf Disk landet (Git-Checkpoints
// nehmen jede Änderung mit auf — ein verlustbehaftetes Rundtrip würde beim
// ersten Öffnen jeder Scene-Version einen Diff erzeugen, der nichts mit einer
// echten Änderung zu tun hat).
//
// `preamble` (alles vor "## Beats", z.B. die führende "# Version v1"-
// Überschrift) wird NICHT editiert und deshalb roh/unverändert durchgereicht.
// beats/prose/notes werden getrimmt (Editier-Komfort) und beim Join mit einer
// festen Absatz-Konvention wieder zusammengesetzt — das normalisiert
// Leerzeilen/Trailing-Spaces beim ersten Speichern einer Datei einmalig,
// verändert aber nie den eigentlichen Inhalt.
export interface SceneVersionParts {
  preamble: string;
  beats: string;
  prose: string;
  notes: string;
}

const BEATS_HEADER = "## Beats";
const PROSE_HEADER = "## Ausformulierung";
const NOTES_HEADER = "## Notizen";

// Liefert null, wenn Beats/Ausformulierung nicht in der erwarteten Reihenfolge
// gefunden werden (z.B. ältere Dateien vor der Notizen-Konvention, Hand-
// bearbeitete Sonderfälle, nicht-konformer Agenten-Output) — der Aufrufer
// (EditorView) fällt dann auf den bisherigen rohen Editor zurück, statt einen
// Body zu erraten/zu verstümmeln, den er nicht sicher versteht.
export function splitSceneVersionBody(body: string): SceneVersionParts | null {
  const beatsIdx = body.indexOf(BEATS_HEADER);
  const proseIdx = body.indexOf(PROSE_HEADER);
  if (beatsIdx === -1 || proseIdx === -1 || proseIdx < beatsIdx) return null;

  const notesIdx = body.indexOf(NOTES_HEADER);
  const hasNotes = notesIdx !== -1 && notesIdx > proseIdx;

  return {
    preamble: body.slice(0, beatsIdx),
    beats: body.slice(beatsIdx + BEATS_HEADER.length, proseIdx).trim(),
    prose: body.slice(proseIdx + PROSE_HEADER.length, hasNotes ? notesIdx : undefined).trim(),
    notes: hasNotes ? body.slice(notesIdx + NOTES_HEADER.length).trim() : "",
  };
}

export interface SceneVersionLineOffsets {
  beats: number;
  prose: number;
  notes: number;
}

function countLines(s: string): number {
  return (s.match(/\n/g) || []).length;
}

// Liefert für jede Box die Anzahl Zeilen, die im GESPEICHERTEN Body (also
// nach joinSceneVersionBody, vor dem Frontmatter) vor ihrer eigenen ersten
// Zeile liegen — damit die Zeilennummer, die der Editor anzeigt, mit der
// realen Datei übereinstimmt, die auch der KI-Agent sieht (siehe
// CodeMirrorEditor firstLineOffset). Spiegelt exakt das Join-Template unten,
// inkl. der bedingten Notizen-Sektion.
export function sceneVersionLineOffsets(parts: SceneVersionParts): SceneVersionLineOffsets {
  const beforeBeats = `${parts.preamble}${BEATS_HEADER}\n\n`;
  const beforeProse = `${beforeBeats}${parts.beats}\n\n${PROSE_HEADER}\n\n`;
  const hasNotes = !!parts.notes.trim();
  const beforeNotes = hasNotes ? `${beforeProse}${parts.prose}\n\n${NOTES_HEADER}\n\n` : beforeProse;

  return {
    beats: countLines(beforeBeats),
    prose: countLines(beforeProse),
    notes: countLines(beforeNotes),
  };
}

export function joinSceneVersionBody(parts: SceneVersionParts): string {
  let result = `${parts.preamble}${BEATS_HEADER}\n\n${parts.beats}\n\n${PROSE_HEADER}\n\n${parts.prose}`;
  if (parts.notes.trim()) {
    result += `\n\n${NOTES_HEADER}\n\n${parts.notes.trim()}`;
  }
  return result;
}
