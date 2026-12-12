/** sceneVersion — reads and edits the sections of a scene version's body.
 *  By convention the body is "## Beats" (an outline), "## Ausformulierung" (the
 *  prose, the only part a reader ever sees) and optionally "## Notizen"
 *  (working material). Headings are matched as whole lines and may carry a
 *  suffix, e.g. "## Notizen (nicht zur Anzeige im Kapitel)".
 *
 *  Some files also have notes between beats and prose. They are notes all the
 *  same: they are shown together with the ones at the end, and the first edit
 *  of the notes gathers everything there. Opening a file never changes it. */

const BEATS = "Beats";
const PROSE = "Ausformulierung";
const NOTES = "Notizen";

interface Heading {
  start: number;
  end: number;
  suffix: string;
}

function findHeading(body: string, name: string, from = 0): Heading | null {
  const pattern = new RegExp(`^## ${name}\\b([^\\r\\n]*)`, "gm");
  pattern.lastIndex = from;
  const match = pattern.exec(body);
  return match && { start: match.index, end: pattern.lastIndex, suffix: match[1].trim() };
}

export function extractBeats(body: string): string[] {
  const beats: string[] = [];
  const inBeats = /##\s*Beats/i;
  const afterBeats = /##\s*(?:Ausformulierung|Notizen)/i;
  let capturing = false;
  for (const line of body.split("\n")) {
    if (inBeats.test(line)) { capturing = true; continue; }
    if (!capturing) continue;
    if (afterBeats.test(line)) break;
    const m = line.match(/^\s*(?:\d+\.|[-*])\s*(.*)/);
    if (m) beats.push(m[1].trim());
  }
  return beats;
}

// New scenes start with an empty "1. ", which is a prompt and not a beat.
export function hasBeats(beats: string): boolean {
  return beats.split("\n").some((line) => line.replace(/^\s*(?:\d+\.|[-*])(?=\s|$)/, "").trim());
}

export function extractProse(body: string): string {
  const prose = findHeading(body, PROSE);
  if (!prose) return "";
  return body.slice(prose.end, findHeading(body, NOTES, prose.end)?.start).trim();
}

// For bodies that do not follow the convention (see editableSceneVersionParts).
export function extractNotes(body: string): string {
  const notes = findHeading(body, NOTES);
  return notes ? body.slice(notes.end).trim() : "";
}

// Grobe Wortzahl (auf Whitespace gesplittet) — reicht für eine Fortschritts-
// Orientierung, keine linguistisch exakte Zählung nötig.
export function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

// ============ Editing ============

export interface SceneVersionParts {
  beats: string;
  prose: string;
  notes: string;
}

// Lines in the body before each field's first line, so that the editor shows
// the line numbers of the real file, which the agent also refers to.
export interface SceneVersionLineOffsets {
  beats: number;
  prose: number;
  notes: number;
}

export type SceneVersionField = "beats" | "prose" | "notes";

interface Sections {
  beats: Heading;
  prose: Heading;
  notes: Heading | null;
  // Notes between beats and prose.
  earlyNotes: Heading | null;
}

// null when beats and prose are not found in that order; callers then fall back
// to the raw text instead of guessing at a structure.
function findSections(body: string): Sections | null {
  const beats = findHeading(body, BEATS);
  const prose = findHeading(body, PROSE);
  if (!beats || !prose || prose.start < beats.start) return null;
  const firstNotes = findHeading(body, NOTES, beats.end);
  return {
    beats,
    prose,
    notes: findHeading(body, NOTES, prose.end),
    earlyNotes: firstNotes && firstNotes.start < prose.start ? firstNotes : null,
  };
}

function fieldRange(body: string, { beats, prose, notes, earlyNotes }: Sections, field: SceneVersionField): { start: number; end: number; next: boolean } {
  if (field === "beats") return { start: beats.end, end: (earlyNotes ?? prose).start, next: true };
  if (field === "prose") return { start: prose.end, end: notes?.start ?? body.length, next: !!notes };
  return { start: notes?.end ?? body.length, end: body.length, next: false };
}

/** Strip only section separators, preserving typed spaces and newlines inside the field. */
export function editableSceneVersionParts(body: string): SceneVersionParts | null {
  const sections = findSections(body);
  if (!sections) return null;
  const value = (field: SceneVersionField) => {
    const range = fieldRange(body, sections, field);
    let text = body.slice(range.start, range.end).replace(/^(?:\r?\n){1,2}/, "");
    if (range.next) text = text.replace(/(?:\r?\n){1,2}$/, "");
    return text;
  };
  let notes = value("notes");
  const { earlyNotes, prose } = sections;
  if (earlyNotes) {
    // The suffix would be lost with its heading, so it becomes one inside the notes.
    const title = earlyNotes.suffix.replace(/^\((.*)\)$/, "$1");
    notes = [title && `### ${title}`, body.slice(earlyNotes.end, prose.start).trim(), notes].filter((part) => part.trim()).join("\n\n");
  }
  return { beats: value("beats"), prose: value("prose"), notes };
}

/** Replace one field in the latest draft, leaving all other sections byte-for-byte intact. */
export function replaceSceneVersionField(body: string, field: SceneVersionField, value: string): string | null {
  const sections = findSections(body);
  if (!sections) return null;
  if (field === "notes" && sections.earlyNotes) {
    // `value` already contains the early notes (see editableSceneVersionParts).
    return replaceSceneVersionField(body.slice(0, sections.earlyNotes.start) + body.slice(sections.prose.start), field, value);
  }
  if (field === "notes" && !sections.notes) {
    return value ? `${body}\n\n## ${NOTES}\n\n${value}` : body;
  }
  const range = fieldRange(body, sections, field);
  return `${body.slice(0, range.start)}\n\n${value}${range.next ? "\n\n" : ""}${body.slice(range.end)}`;
}

export function editableSceneVersionLineOffsets(body: string): SceneVersionLineOffsets | null {
  const sections = findSections(body);
  if (!sections) return null;
  const offset = (field: SceneVersionField) => {
    const range = fieldRange(body, sections, field);
    const padding = body.slice(range.start, range.end).match(/^(?:\r?\n){1,2}/)?.[0] ?? "";
    return (body.slice(0, range.start + padding.length).match(/\n/g) ?? []).length;
  };
  return { beats: offset("beats"), prose: offset("prose"), notes: offset("notes") };
}
