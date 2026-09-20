/** SceneVersionFields — strukturierter Editor für eine Scene-Version: statt
 *  Beats/Ausformulierung/Notizen als einen rohen Text-Block (bisheriges
 *  EditorView-Verhalten) drei eigene CodeMirror-Boxen, die dieselbe
 *  Beats/Ausformulierung/Notizen-Gliederung zeigen, die ScenesView schon
 *  lesend anzeigt (siehe extractBeats/extractProse/extractNotes).
 *
 *  Hält den Body NICHT selbst als Wahrheit — `parts` ist reiner Editier-
 *  Zustand, der bei jeder Änderung sofort über `onChange(joinSceneVersionBody(...))`
 *  nach oben gemeldet wird. EditorView bleibt damit die einzige Quelle für
 *  Autosave/Speichern-Status/Konflikt-Behandlung, exakt wie beim bisherigen
 *  einzelnen CodeMirrorEditor — hier ändert sich nur, WIE der Inhalt
 *  editiert wird, nicht die Speicher-Pipeline darunter.
 *
 *  `resetKey` erhöht EditorView genau dann, wenn `initialParts` neu
 *  maßgeblich ist (Entität gewechselt, externe Änderung übernommen) — NICHT
 *  bei jedem eigenen Tastendruck (der Body ändert sich dabei auch, aber aus
 *  dieser Komponente selbst heraus). Ohne diese Unterscheidung würde jede
 *  eigene Änderung den lokalen Zustand sofort wieder aus dem frisch
 *  erzeugten Body zurücksetzen. */

import { useEffect, useRef, useState } from "react";
import { Plus, Search } from "lucide-react";
import CodeMirrorEditor, { type CodeMirrorEditorHandle, type Selection } from "./CodeMirrorEditor";
import { joinSceneVersionBody, sceneVersionLineOffsets, type SceneVersionParts } from "../lib/sceneVersion";

interface Props {
  initialParts: SceneVersionParts;
  resetKey: number;
  onChange: (joinedBody: string) => void;
  initialScrollTop?: number;
  onScrollChange?: (top: number) => void;
  initialSelection?: Selection;
  onSelectionChange?: (selection: Selection) => void;
  // Anzahl der Frontmatter-Zeilen vor diesem Body in der echten Datei — s.
  // CodeMirrorEditor firstLineOffset. Wird zu den lokal berechneten
  // Beats/Ausformulierung/Notizen-Offsets addiert.
  frontmatterLines?: number;
}

const BOX_CLASS = "border border-line rounded-md overflow-hidden";

// Label-Zeile mit Suchen-Icon (öffnet CodeMirrors eingebaute Suche in genau
// dieser Box) — Strg/⌘+F funktioniert nur, wenn die Box schon fokussiert ist;
// das Icon macht die Funktion auch ohne diesen Vorwissen auffindbar.
function FieldLabel({ label, onSearch }: { label: string; onSearch: () => void }) {
  return (
    <div className="flex items-center justify-between mb-1.5 px-0.5">
      <h3 className="text-xs text-ink-muted uppercase tracking-wide">{label}</h3>
      <button
        onClick={onSearch}
        title="Suchen (Strg/⌘+F)"
        aria-label={`${label} durchsuchen`}
        className="text-ink-faint hover:text-ink-secondary p-0.5 rounded"
      >
        <Search size={12} />
      </button>
    </div>
  );
}

export default function SceneVersionFields({
  initialParts,
  resetKey,
  onChange,
  initialScrollTop,
  onScrollChange,
  initialSelection,
  onSelectionChange,
  frontmatterLines = 0,
}: Props) {
  const [parts, setParts] = useState(initialParts);
  const [notesOpen, setNotesOpen] = useState(!!initialParts.notes.trim());
  const beatsRef = useRef<CodeMirrorEditorHandle>(null);
  const proseRef = useRef<CodeMirrorEditorHandle>(null);
  const notesRef = useRef<CodeMirrorEditorHandle>(null);

  // Reseed NUR wenn resetKey sich ändert (Entitätswechsel/externe Änderung
  // übernommen) — siehe Komponenten-Kommentar oben.
  useEffect(() => {
    setParts(initialParts);
    setNotesOpen(!!initialParts.notes.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  function update(next: SceneVersionParts) {
    setParts(next);
    onChange(joinSceneVersionBody(next));
  }

  // Live neu berechnet (nicht nur bei resetKey): Tippen in der Beats-Box
  // verschiebt die realen Zeilennummern der Ausformulierung-/Notizen-Box.
  const offsets = sceneVersionLineOffsets(parts);

  return (
    <div className="h-full w-full flex flex-col gap-3">
      {/* Beats — kompakt, oben. */}
      <div className="shrink-0">
        <FieldLabel label="Beats" onSearch={() => beatsRef.current?.openSearch()} />
        <div className={`${BOX_CLASS} h-28`}>
          <CodeMirrorEditor
            ref={beatsRef}
            value={parts.beats}
            onChange={(v) => update({ ...parts, beats: v })}
            placeholder={"1. ..."}
            className="h-full w-full font-mono text-sm"
            firstLineOffset={frontmatterLines + offsets.beats}
          />
        </div>
      </div>

      {/* Ausformulierung — der eigentliche Prosa-Text, bekommt den meisten
          Platz und den Autofokus (nicht Beats) — hier wird tatsächlich
          geschrieben. Einzige Box mit Scroll-/Cursor-Persistenz (siehe
          EditorView) — Beats/Notizen sind meist kurz genug, dass das nicht
          nötig ist. */}
      <div className="flex-1 min-h-0 flex flex-col">
        <FieldLabel label="Ausformulierung" onSearch={() => proseRef.current?.openSearch()} />
        <div className={`${BOX_CLASS} flex-1 min-h-0`}>
          <CodeMirrorEditor
            ref={proseRef}
            value={parts.prose}
            onChange={(v) => update({ ...parts, prose: v })}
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

      {/* Notizen — Arbeitsmaterial aus der AI-Zusammenarbeit, kein Prosa-
          Text. Standardmäßig eingeklappt, wenn (noch) leer — analog zum
          "Beziehung hinzufügen"-Muster in CharactersPage. */}
      <div className="shrink-0">
        {notesOpen ? (
          <>
            <FieldLabel label="Notizen" onSearch={() => notesRef.current?.openSearch()} />
            <div className={`${BOX_CLASS} h-24`}>
              <CodeMirrorEditor
                ref={notesRef}
                value={parts.notes}
                onChange={(v) => update({ ...parts, notes: v })}
                className="h-full w-full font-mono text-sm"
                firstLineOffset={frontmatterLines + offsets.notes}
              />
            </div>
          </>
        ) : (
          <button
            onClick={() => setNotesOpen(true)}
            className="text-xs px-2 py-1 rounded-full border border-dashed border-line-strong text-ink-secondary hover:border-ink-muted hover:text-ink inline-flex items-center gap-1"
          >
            <Plus size={11} />
            Notizen
          </button>
        )}
      </div>
    </div>
  );
}
