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


export type SceneVersionField = "beats" | "prose" | "notes";

function sceneFieldRanges(body: string): Record<SceneVersionField, { start: number; end: number; next: boolean }> | null {
  if (!splitSceneVersionBody(body)) return null;
  const beats = body.indexOf(BEATS_HEADER), prose = body.indexOf(PROSE_HEADER), notes = body.indexOf(NOTES_HEADER);
  const hasNotes = notes > prose;
  return {
    beats: { start: beats + BEATS_HEADER.length, end: prose, next: true },
    prose: { start: prose + PROSE_HEADER.length, end: hasNotes ? notes : body.length, next: hasNotes },
    notes: { start: hasNotes ? notes + NOTES_HEADER.length : body.length, end: body.length, next: false },
  };
}

/** Strip only section separators, preserving typed spaces and newlines inside the field. */
export function editableSceneVersionParts(body: string): SceneVersionParts | null {
  const ranges = sceneFieldRanges(body);
  if (!ranges) return null;
  const value = (field: SceneVersionField) => {
    const range = ranges[field];
    let text = body.slice(range.start, range.end).replace(/^(?:\r?\n){1,2}/, "");
    if (range.next) text = text.replace(/(?:\r?\n){1,2}$/, "");
    return text;
  };
  return { preamble: body.slice(0, body.indexOf(BEATS_HEADER)), beats: value("beats"), prose: value("prose"), notes: value("notes") };
}

/** Replace one field in the latest draft, leaving all other sections byte-for-byte intact. */
export function replaceSceneVersionField(body: string, field: SceneVersionField, value: string): string | null {
  const ranges = sceneFieldRanges(body);
  if (!ranges) return null;
  if (field === "notes" && body.indexOf(NOTES_HEADER) <= body.indexOf(PROSE_HEADER)) {
    return value ? `${body}\n\n${NOTES_HEADER}\n\n${value}` : body;
  }
  const range = ranges[field];
  return `${body.slice(0, range.start)}\n\n${value}${range.next ? "\n\n" : ""}${body.slice(range.end)}`;
}


export function editableSceneVersionLineOffsets(body: string): SceneVersionLineOffsets | null {
  const ranges = sceneFieldRanges(body);
  if (!ranges) return null;
  const offset = (field: SceneVersionField) => {
    const range = ranges[field];
    const padding = body.slice(range.start, range.end).match(/^(?:\r?\n){1,2}/)?.[0] ?? "";
    return countLines(body.slice(0, range.start + padding.length));
  };
  return { beats: offset("beats"), prose: offset("prose"), notes: offset("notes") };
}
