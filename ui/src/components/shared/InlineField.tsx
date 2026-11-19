/** InlineField — kurzes Metadatenfeld (Titel, Rolle, ...), lesend oder als
 *  Input. War identisch in CharactersPage/LocationsPage/ChaptersPage/
 *  ConceptsPage dupliziert; jetzt eine gemeinsame Komponente.
 *
 *  Wichtig: reiner controlled input, speichert NICHT selbst (kein
 *  onBlur-Speichern). Die Drafts liegen zentral bei der aufrufenden Seite
 *  (via useEntityCrud); "Fertig" sammelt sie und speichert einmal explizit.
 *  So gibt es kein onBlur-Race mit dem "Fertig"-Button. */

interface Props {
  label: string;
  value: string;
  editing: boolean;
  onChange: (v: string) => void;
}

export default function InlineField({ label, value, editing, onChange }: Props) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-ink-muted w-24 shrink-0">{label}:</span>
      {editing ? (
        <input
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="flex-1 bg-surface-0 border border-line-strong rounded px-2 py-1 text-ink focus:border-ink-muted outline-none"
        />
      ) : (
        <span className="text-ink-secondary">{value || "—"}</span>
      )}
    </div>
  );
}
