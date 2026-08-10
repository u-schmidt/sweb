/** EntityDetailHeader — Titel + Bearbeiten/Editor/Löschen-Buttons mit
 *  2-Stufen-Löschbestätigung. War identisch in CharactersPage/LocationsPage/
 *  ChaptersPage/ConceptsPage/StorylinesPage dupliziert; jetzt eine
 *  gemeinsame Komponente. */

import { Pencil, ExternalLink, Trash2 } from "lucide-react";

interface Props {
  title: string;
  entityLabel: string; // z.B. "Charakter" — nur für den Löschen-Tooltip
  editing: boolean;
  saving: boolean;
  confirmDelete: boolean;
  onToggleEdit: () => void;
  onOpenEditor: () => void;
  onRequestDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}

export default function EntityDetailHeader({
  title,
  entityLabel,
  editing,
  saving,
  confirmDelete,
  onToggleEdit,
  onOpenEditor,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
}: Props) {
  return (
    <div className="flex items-center gap-3">
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      {confirmDelete ? (
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-red-400">Wirklich löschen?</span>
          <button
            onClick={onConfirmDelete}
            disabled={saving}
            className="text-xs bg-red-600 hover:bg-red-500 text-white px-2 py-1 rounded disabled:opacity-50"
          >
            Ja, löschen
          </button>
          <button
            onClick={onCancelDelete}
            className="text-xs text-zinc-400 hover:text-zinc-200 px-2 py-1"
          >
            Abbrechen
          </button>
        </div>
      ) : (
        <>
          <button
            onClick={onToggleEdit}
            disabled={saving}
            className={`text-xs border px-2 py-1 rounded inline-flex items-center gap-1 transition-colors disabled:opacity-50 ${
              editing
                ? "border-zinc-400 text-zinc-100"
                : "border-zinc-700 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
            }`}
          >
            <Pencil size={12} />
            {editing ? (saving ? "Speichern…" : "Fertig") : "Bearbeiten"}
          </button>
          <button
            onClick={onOpenEditor}
            className="text-xs border border-zinc-700 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200 px-2 py-1 rounded inline-flex items-center gap-1"
          >
            <ExternalLink size={12} />
            Editor
          </button>
          <button
            onClick={onRequestDelete}
            title={`${entityLabel} löschen`}
            className="text-xs border border-zinc-800 text-zinc-600 hover:text-red-400 hover:border-red-500/50 px-2 py-1 rounded inline-flex items-center gap-1 ml-auto"
          >
            <Trash2 size={12} />
            Löschen
          </button>
        </>
      )}
    </div>
  );
}
