/** MarkdownEditor — Vollbild-Modal zum Bearbeiten von langem Markdown-Inhalt.
 *
 *  Autosave, Obsidian-Stil: kein Speichern/Abbrechen-Unterschied — Änderungen
 *  werden nach einer kurzen Schreibpause automatisch gespeichert (wie bei den
 *  Markdown-Dateien selbst, die Sweb erzeugt: sie sind auch außerhalb von
 *  Sweb, z.B. in Obsidian, editierbar, wo es ebenfalls kein "Abbrechen" gibt).
 *  Schließen (X / Escape) speichert sofort ausstehende Änderungen, statt sie
 *  zu verwerfen. */

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Eye, Loader2, Pencil, Search, X } from "lucide-react";
import { renderMarkdown } from "../lib/markdown";
import { useEscapeKey } from "../hooks/useEscapeKey";
import CodeMirrorEditor, { type CodeMirrorEditorHandle } from "./CodeMirrorEditor";

interface Props {
  title: string;          // z.B. Charaktername
  initialBody: string;
  onSave: (body: string) => Promise<void>;
  onClose: () => void;
}

const AUTOSAVE_DELAY_MS = 800;

type SaveStatus = "saved" | "saving" | "error";

export default function MarkdownEditor({ title, initialBody, onSave, onClose }: Props) {
  const [body, setBody] = useState(initialBody);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const editorRef = useRef<CodeMirrorEditorHandle>(null);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [error, setError] = useState<string | null>(null);

  // Hält den zuletzt erfolgreich gespeicherten Stand fest, um No-Op-Saves zu
  // vermeiden (z.B. wenn der Nutzer tippt und die Änderung wieder rückgängig macht).
  const lastSavedRef = useRef(initialBody);
  // Für den Unmount-Flush: `body` als Ref, damit die Cleanup-Funktion (die
  // beim Mount "eingefroren" wird) trotzdem den aktuellsten Wert sieht.
  const bodyRef = useRef(initialBody);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Zählt Save-Versuche hoch; ein Save übernimmt sein Ergebnis nur, wenn
  // zwischenzeitlich kein neuerer Save gestartet wurde (verhindert, dass ein
  // langsamer älterer Save den Status eines neueren überschreibt).
  const generationRef = useRef(0);

  useEffect(() => {
    setBody(initialBody);
    lastSavedRef.current = initialBody;
    bodyRef.current = initialBody;
    setStatus("saved");
    setError(null);
  }, [initialBody]);

  useEffect(() => {
    bodyRef.current = body;
  }, [body]);

  async function flushSave(currentBody: string) {
    if (currentBody === lastSavedRef.current) return;
    const generation = ++generationRef.current;
    setStatus("saving");
    setError(null);
    try {
      await onSave(currentBody);
      if (generation === generationRef.current) {
        lastSavedRef.current = currentBody;
        setStatus("saved");
      }
    } catch (e) {
      if (generation === generationRef.current) {
        setError(String(e));
        setStatus("error");
      }
    }
  }

  function handleChange(value: string) {
    setBody(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => flushSave(value), AUTOSAVE_DELAY_MS);
  }

  // Beim Unmount (Auswahl gewechselt, während der Editor offen war): eine
  // noch ausstehende Änderung sofort speichern statt sie verfallen zu lassen.
  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        flushSave(bodyRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function requestClose() {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    flushSave(body).then(onClose);
  }

  useEscapeKey(requestClose);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onClick={requestClose}>
      <div
        className="w-[80vw] max-w-3xl h-[80vh] flex flex-col border border-line-strong bg-surface-1 rounded-lg shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-line gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-ink truncate">{title}</h2>
            <SaveStatusLine status={status} />
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {mode === "edit" && (
              <button
                onClick={() => editorRef.current?.openSearch()}
                title="Suchen (Strg/⌘+F)"
                aria-label="Suchen"
                className="w-7 h-7 rounded inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-2"
              >
                <Search size={14} />
              </button>
            )}
            <div className="flex items-center border border-line-strong rounded overflow-hidden mr-1">
              <button
                onClick={() => setMode("edit")}
                title="Bearbeiten"
                className={`px-2 py-1 text-xs inline-flex items-center gap-1 ${
                  mode === "edit" ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary"
                }`}
              >
                <Pencil size={11} /> Bearbeiten
              </button>
              <button
                onClick={() => setMode("preview")}
                title="Vorschau"
                className={`px-2 py-1 text-xs inline-flex items-center gap-1 ${
                  mode === "preview" ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary"
                }`}
              >
                <Eye size={11} /> Vorschau
              </button>
            </div>
            <button onClick={requestClose} className="text-ink-muted hover:text-ink">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Inhalt: Textarea oder Vorschau */}
        {mode === "edit" ? (
          <CodeMirrorEditor
            ref={editorRef}
            value={body}
            onChange={handleChange}
            autoFocus
            className="flex-1 w-full min-h-0 font-mono"
            placeholder="## Physical Appearance&#10;...&#10;&#10;## History&#10;..."
          />
        ) : (
          <div className="flex-1 w-full overflow-auto bg-surface-0 p-4 text-sm text-ink-secondary">
            {body.trim() ? renderMarkdown(body) : (
              <p className="text-ink-faint">Nichts zu zeigen.</p>
            )}
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2 text-red-400 text-xs px-4 py-2 border-t border-line">
            <AlertCircle size={12} className="shrink-0" />
            <span className="flex-1">Speichern fehlgeschlagen: {error}</span>
            <button
              onClick={() => flushSave(body)}
              className="text-ink-secondary hover:text-ink underline underline-offset-2 shrink-0"
            >
              Erneut versuchen
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function SaveStatusLine({ status }: { status: SaveStatus }) {
  if (status === "saving") {
    return (
      <p className="text-[11px] text-ink-muted inline-flex items-center gap-1">
        <Loader2 size={10} className="animate-spin" /> Speichert…
      </p>
    );
  }
  if (status === "error") {
    return (
      <p className="text-[11px] text-red-400 inline-flex items-center gap-1">
        <AlertCircle size={10} /> Nicht gespeichert
      </p>
    );
  }
  return (
    <p className="text-[11px] text-ink-faint inline-flex items-center gap-1">
      <Check size={10} /> Gespeichert
    </p>
  );
}
