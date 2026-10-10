import type { EditorDraft, DraftSnapshot } from "../../lib/draftStore";

/** Visible even after leaving edit mode; a failed save must not disappear with its input. */
export default function DraftFeedback({ draft, snapshot, showSaved = false }: { draft: EditorDraft; snapshot: DraftSnapshot; showSaved?: boolean }) {
  const { status, error, externalChange, recoveryError, isSaving } = snapshot;
  if (status === "saved" && !showSaved && !recoveryError) return null;
  return (
    <div className="text-[11px] mt-2 space-y-1" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <span className={status === "error" ? "text-red-400" : status === "pending" || status === "conflict" ? "text-amber-300" : "text-ink-faint"}>
          {status === "saved" ? "Gespeichert" : status === "saving" ? "Speichert…" : status === "pending" ? "Änderungen ausstehend" : status === "conflict" ? "Extern geändert — Entwurf erhalten" : "Speichern fehlgeschlagen — Entwurf erhalten"}
        </span>
        {(status === "pending" || status === "error") && (
          <button disabled={isSaving} onClick={() => void draft.flush()} className="underline disabled:opacity-40">
            {status === "error" ? "Erneut versuchen" : "Jetzt speichern"}
          </button>
        )}
      </div>
      {error && <p className="text-red-400">{error}</p>}
      {externalChange !== null && (
        <div className="text-amber-300 space-y-1">
          <p>Automatisches Speichern pausiert. Die Auswahl betrifft den gesamten Text dieser Datei.</p>
          <details>
            <summary className="cursor-pointer">Externe Textversion ansehen</summary>
            <pre className="whitespace-pre-wrap max-h-48 overflow-auto text-ink-secondary">{externalChange || "(Leerer Text)"}</pre>
          </details>
          <div className="flex flex-wrap gap-2">
            <button disabled={isSaving} onClick={() => draft.adoptExternal()} title="Ersetzt den gesamten lokalen Entwurf durch die externe Version" className="underline disabled:opacity-40">Externe Version übernehmen</button>
            <button disabled={isSaving} onClick={() => { draft.keepLocal(); void draft.flush(); }} title="Speichert den gesamten lokalen Text und bewahrt die aktuellen Metadaten" className="underline disabled:opacity-40">Eigenen Text speichern</button>
          </div>
        </div>
      )}
      {recoveryError && <p className="text-amber-300">Lokale Wiederherstellungskopie nicht verfügbar; der Entwurf bleibt in dieser Sitzung erhalten: {recoveryError}</p>}
    </div>
  );
}
