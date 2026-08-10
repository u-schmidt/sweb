/** EntityListColumn — linke Spalte der Master-Detail-Sichten: Kopfzeile
 *  (Icon, Label, Anzahl, "Neu"-Button), Suche + Liste. War identisch in
 *  CharactersPage/LocationsPage/ChaptersPage/ConceptsPage/StorylinesPage
 *  dupliziert; jetzt eine gemeinsame Komponente (auch ScenesView nutzt sie).
 *  Der Zeilen-Untertitel (Rolle/Parent/Szenenzahl/...) bleibt pro Seite
 *  verschieden -> `renderSubtitle`.
 *
 *  Die Suche filtert lokal nach Titel — ohne sie werden Listen ab einer
 *  Handvoll Einträgen schnell unhandlich (kein Scroll-Ersatz, aber ein Anfang). */

import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Plus, Search, X } from "lucide-react";
import type { Entity } from "../../types";

interface Props {
  icon: ReactNode;
  label: string; // z.B. "Charaktere"
  items: Entity[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate: () => void;
  createTitle: string; // z.B. "Neuer Charakter"
  emptyText: string; // z.B. "Noch keine Charaktere."
  renderSubtitle?: (item: Entity) => ReactNode;
}

export default function EntityListColumn({
  icon,
  label,
  items,
  selectedId,
  onSelect,
  onCreate,
  createTitle,
  emptyText,
  renderSubtitle,
}: Props) {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => (item.title || item.id).toLowerCase().includes(q));
  }, [items, query]);

  return (
    <div className="w-64 shrink-0 border-r border-zinc-800 flex flex-col min-h-0">
      <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2 shrink-0">
        {icon}
        <span className="text-sm font-semibold text-zinc-200">{label}</span>
        <span className="text-xs text-zinc-600 ml-auto">{items.length}</span>
        <button
          onClick={onCreate}
          title={createTitle}
          className="text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 p-1 rounded transition-colors"
        >
          <Plus size={14} />
        </button>
      </div>

      {items.length > 0 && (
        <div className="px-3 py-2 border-b border-zinc-800/70 shrink-0 relative">
          <Search size={12} className="absolute left-5 top-1/2 -translate-y-1/2 text-zinc-600 pointer-events-none" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Suchen…"
            className="w-full bg-zinc-950 border border-zinc-800 rounded pl-7 pr-6 py-1 text-xs text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              title="Suche leeren"
              className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-600 hover:text-zinc-300"
            >
              <X size={12} />
            </button>
          )}
        </div>
      )}

      <div className="flex-1 overflow-auto">
        {items.length === 0 && <p className="p-4 text-sm text-zinc-500">{emptyText}</p>}
        {items.length > 0 && filtered.length === 0 && (
          <p className="p-4 text-sm text-zinc-600">Keine Treffer für "{query}".</p>
        )}
        {filtered.map((item) => {
          const active = item.id === selectedId;
          return (
            <button
              key={item.id}
              onClick={() => onSelect(item.id)}
              className={`w-full text-left px-4 py-2.5 border-b border-zinc-800/50 transition-colors ${
                active
                  ? "bg-zinc-900 text-zinc-100"
                  : "text-zinc-400 hover:bg-zinc-900/50 hover:text-zinc-200"
              }`}
            >
              <div className="text-sm font-medium">{item.title}</div>
              {renderSubtitle?.(item)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
