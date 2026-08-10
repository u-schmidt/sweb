/** InlineField — kurzes Metadatenfeld (Titel, Rolle, ...), lesend oder als
 *  Input. War identisch in CharactersPage/LocationsPage/ChaptersPage/
 *  ConceptsPage/StorylinesPage dupliziert; jetzt eine gemeinsame Komponente.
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
      <span className="text-zinc-500 w-24 shrink-0">{label}:</span>
      {editing ? (
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="flex-1 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100 focus:border-zinc-500 outline-none"
        />
      ) : (
        <span className="text-zinc-400">{value || "—"}</span>
      )}
    </div>
  );
}
