/** Structured scene fields project the shared body draft. Each input reports only
 * its own field; the parent applies it to the latest draft, so edits from another
 * surface cannot be replaced by stale sibling fields. Local state only controls
 * which sections are expanded.
 *
 * The prose gets the page. Beats and Notizen are reference material while
 * writing: closed by default as one-line headers, and given real room when
 * opened instead of the small always-visible boxes they used to have. The
 * open/closed choice is a preference and carries over between scenes. */

import { useRef, useState } from "react";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import CodeMirrorEditor, { type CodeMirrorEditorHandle, type Selection } from "./CodeMirrorEditor";
import { sceneVersionLineOffsets, type SceneVersionField, type SceneVersionParts, type SceneVersionLineOffsets } from "../lib/sceneVersion";

interface Props {
  initialParts: SceneVersionParts;
  // Changes when the draft is replaced wholesale; the fields are controlled, so nothing local needs reseeding.
  resetKey: number;
  onFieldChange: (field: SceneVersionField, value: string) => void;
  initialScrollTop?: number;
  onScrollChange?: (top: number) => void;
  initialSelection?: Selection;
  onSelectionChange?: (selection: Selection) => void;
  // Anzahl der Frontmatter-Zeilen vor diesem Body in der echten Datei — s.
  // CodeMirrorEditor firstLineOffset. Wird zu den lokal berechneten
  // Beats/Ausformulierung/Notizen-Offsets addiert.
  frontmatterLines?: number;
  lineOffsets?: SceneVersionLineOffsets;
}

const BOX_CLASS = "border border-line rounded-md overflow-hidden";

// Kopfzeile eines Abschnitts. Mit `onToggle` klappt sie den Abschnitt auf und
// zu; das Suchen-Icon (öffnet CodeMirrors eingebaute Suche in genau dieser
// Box) gibt es nur, solange die Box sichtbar ist.
function FieldHeader({ label, meta, open = true, onToggle, onSearch }: {
  label: string; meta?: string; open?: boolean; onToggle?: () => void; onSearch: () => void;
}) {
  const title = (
    <>
      <h3 className="text-xs text-ink-muted uppercase tracking-wide">{label}</h3>
      {meta && <span className="text-[11px] text-ink-faint">{meta}</span>}
    </>
  );
  return (
    <div className={`flex items-center justify-between px-0.5 ${open ? "mb-1.5" : ""}`}>
      {onToggle ? (
        <button onClick={onToggle} aria-expanded={open} className="flex items-center gap-1.5 cursor-pointer text-ink-muted hover:text-ink-secondary">
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          {title}
        </button>
      ) : <div className="flex items-center gap-1.5">{title}</div>}
      {open && (
        <button
          onClick={onSearch}
          title="Suchen (Strg/⌘+F)"
          aria-label={`${label} durchsuchen`}
          className="text-ink-faint hover:text-ink-secondary p-0.5 rounded"
        >
          <Search size={12} />
        </button>
      )}
    </div>
  );
}

function usePersistedOpen(key: string): [boolean, () => void] {
  const storage = typeof window === "undefined" ? undefined : window.localStorage;
  const [open, setOpen] = useState(() => storage?.getItem(key) === "1");
  return [open, () => setOpen((prev) => { storage?.setItem(key, prev ? "0" : "1"); return !prev; })];
}

export default function SceneVersionFields({
  initialParts,
  onFieldChange,
  initialScrollTop,
  onScrollChange,
  initialSelection,
  onSelectionChange,
  frontmatterLines = 0,
  lineOffsets,
}: Props) {
  const parts = initialParts;
  const [beatsOpen, toggleBeats] = usePersistedOpen("sweb.editorBeatsOpen");
  const [notesOpen, toggleNotes] = usePersistedOpen("sweb.editorNotesOpen");
  const beatsRef = useRef<CodeMirrorEditorHandle>(null);
  const proseRef = useRef<CodeMirrorEditorHandle>(null);
  const notesRef = useRef<CodeMirrorEditorHandle>(null);
  const beatCount = parts.beats.split("\n").filter((line) => /^\s*(?:\d+\.|[-*])\s+\S/.test(line)).length;

  // Live neu berechnet: Tippen in der Beats-Box
  // verschiebt die realen Zeilennummern der Ausformulierung-/Notizen-Box.
  const offsets = lineOffsets ?? sceneVersionLineOffsets(parts);

  return (
    <div className="h-full w-full flex flex-col gap-3 overflow-y-auto">
      <div className="shrink-0">
        <FieldHeader label="Beats" meta={beatCount > 0 ? String(beatCount) : "leer"} open={beatsOpen} onToggle={toggleBeats} onSearch={() => beatsRef.current?.openSearch()} />
        {beatsOpen && (
          <div className={`${BOX_CLASS} h-[32vh] min-h-40`}>
            <CodeMirrorEditor
              ref={beatsRef}
              value={parts.beats}
              onChange={(v) => onFieldChange("beats", v)}
              placeholder={"1. ..."}
              className="h-full w-full font-mono text-sm"
              firstLineOffset={frontmatterLines + offsets.beats}
            />
          </div>
        )}
      </div>

      {/* Ausformulierung — der eigentliche Prosa-Text, bekommt den Platz und
          den Autofokus — hier wird tatsächlich geschrieben. Einzige Box mit
          Scroll-/Cursor-Persistenz (siehe EditorView). */}
      <div className="flex-1 min-h-48 flex flex-col">
        <FieldHeader label="Ausformulierung" onSearch={() => proseRef.current?.openSearch()} />
        <div className={`${BOX_CLASS} flex-1 min-h-0`}>
          <CodeMirrorEditor
            ref={proseRef}
            value={parts.prose}
            onChange={(v) => onFieldChange("prose", v)}
            autoFocus
            className="h-full w-full font-mono"
            initialScrollTop={initialScrollTop}
            onScrollChange={onScrollChange}
            initialSelection={initialSelection}
            onSelectionChange={onSelectionChange}
            firstLineOffset={frontmatterLines + offsets.prose}
          />
        </div>
      </div>

      {/* Notizen — Arbeitsmaterial, kein Prosa-Text. */}
      <div className="shrink-0">
        <FieldHeader label="Notizen" meta={parts.notes.trim() ? undefined : "leer"} open={notesOpen} onToggle={toggleNotes} onSearch={() => notesRef.current?.openSearch()} />
        {notesOpen && (
          <div className={`${BOX_CLASS} h-[28vh] min-h-32`}>
            <CodeMirrorEditor
              ref={notesRef}
              value={parts.notes}
              onChange={(v) => onFieldChange("notes", v)}
              className="h-full w-full font-mono text-sm"
              firstLineOffset={frontmatterLines + offsets.notes}
            />
          </div>
        )}
      </div>
    </div>
  );
}
