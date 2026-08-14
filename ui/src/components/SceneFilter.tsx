/** SceneFilter — Filter-Popover für die Szenen-Liste.
 *
 *  Szenen sind über die `timeline-after`-Kette sortiert (singly linked list),
 *  deshalb hat die Szenen-Liste bewusst KEINEN Titel-/Erstellt-Sort — ein
 *  generischer Sort würde die Timeline-Reihenfolge zerstören (siehe
 *  references/entity-list-compact-controls.md). Was Szenen aber brauchen, ist
 *  das Filtern, weil die Liste mit der Story wächst.
 *
 *  Vier unabhängige, einzeln schaltbare Filterdimensionen (aus dem
 *  Scene-Frontmatter):
 *   - Status      (Neu/Entwurf/Geprüft/Fertig — aus lib/statusMeta)
 *   - Kapitel     (chapter:)
 *   - Storyline   (storylines:[])
 *   - Fokus (POV) (focus: — wer erzählt; der Dual-Perspektive-Fall)
 *
 *  UI folgt dem etablierten kompakten Popover-Muster (wie das Sort-Popover in
 *  EntityListColumn): ein Filter-Icon in der Kopfzeile, Popover mit den
 *  Sektionen, schließt bei Klick außerhalb. Eine aktive Filterwahl wird als
 *  entfernbarer Chip über der Liste angezeigt.
 *
 *  Der FilterState lebt in ScenesView (nicht hier), damit die Liste dort
 *  gefiltert werden kann; diese Komponente ist nur Anzeige + Zustands-Änderung.
 */

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Filter, X } from "lucide-react";
import { STATUS_STAGES } from "../lib/statusMeta";

export interface SceneFilterState {
  statuses: Set<string>;
  chapters: Set<string>;
  storylines: Set<string>;
  povs: Set<string>;
}

export const EMPTY_SCENE_FILTER: SceneFilterState = {
  statuses: new Set(),
  chapters: new Set(),
  storylines: new Set(),
  povs: new Set(),
};

// Optionen einer Filterdimension (Titel aus den Entities).
export interface SceneFilterOption {
  id: string;
  title: string;
}

interface Props {
  filter: SceneFilterState;
  onChange: (next: SceneFilterState) => void;
  chapters: SceneFilterOption[];
  storylines: SceneFilterOption[];
  povs: SceneFilterOption[];
}

export default function SceneFilter({ filter, onChange, chapters, storylines, povs }: Props) {
  // offen/zu + Klick-außerhalb-schließen. `popoverRef` zeigt auf das Portal,
  // `triggerRef` auf den Button; schließe nur, wenn der Klick keins von beiden
  // trifft (das Portal hängt an document.body, weit weg vom Trigger).
  const [open, setOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      const t = e.target as Node;
      if (popoverRef.current && popoverRef.current.contains(t)) return;
      if (triggerRef.current && triggerRef.current.contains(t)) return;
      setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  const activeCount =
    filter.statuses.size + filter.chapters.size + filter.storylines.size + filter.povs.size;

  function toggle(key: keyof SceneFilterState, id: string) {
    const next = {
      ...filter,
      [key]: new Set(filter[key]),
    };
    if (next[key].has(id)) next[key].delete(id);
    else next[key].add(id);
    onChange(next);
  }

  function clearKey(key: keyof SceneFilterState) {
    onChange({ ...filter, [key]: new Set() });
  }

  function Section({
    label,
    filterKey,
    selected,
    onToggle,
    options,
  }: {
    label: string;
    filterKey: keyof SceneFilterState;
    selected: Set<string>;
    onToggle: (id: string) => void;
    options: SceneFilterOption[];
  }) {
    if (options.length === 0) return null;
    return (
      <div className="border-t border-line/70 first:border-t-0 px-3 py-2">
        <div className="flex items-center justify-between mb-1">
          <span className="text-[10px] uppercase tracking-wide text-ink-faint font-medium">{label}</span>
          {selected.size > 0 && (
            <button
              onClick={() => clearKey(filterKey)}
              className="text-[10px] text-ink-muted hover:text-ink-secondary"
            >
              Zurücksetzen
            </button>
          )}
        </div>
        <div className="space-y-0.5">
          {options.map((o) => {
            const checked = selected.has(o.id);
            return (
              <label
                key={o.id}
                className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-surface-2 cursor-pointer text-xs text-ink-secondary"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggle(o.id)}
                  className="accent-zinc-500 w-3 h-3"
                />
                <span className="truncate">{o.title}</span>
              </label>
            );
          })}
        </div>
      </div>
    );
  }

  // Trigger-Button für die fixed-Positionierung des Portals (getBoundingClientRect
  // wird beim Öffnen gemessen — siehe handleOpen unten).
  const [anchor, setAnchor] = useState<{ top: number; left: number; width: number } | null>(null);

  function handleOpen() {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setAnchor({ top: r.bottom, left: r.right, width: r.width });
    setOpen(true);
  }

  return (
    <>
      <button
        ref={triggerRef}
        onClick={() => (open ? setOpen(false) : handleOpen())}
        title={activeCount > 0 ? `Filter aktiv (${activeCount})` : "Szenen filtern"}
        aria-label="Szenen filtern"
        className={`relative p-1 rounded transition-colors ${
          open || activeCount > 0
            ? "text-ink bg-surface-2"
            : "text-ink-muted hover:text-ink hover:bg-surface-2"
        }`}
      >
        <Filter size={13} />
        {activeCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-surface-0" />
        )}
      </button>

      {/* Popover als Portal an document.body — liegt damit über Sidebar/Header
          und außerhalb des overflow-auto-Content-Wrappers (sonst wird es am
          Rand abgeschnitten bzw. von der Navbar überdeckt). Muster aus
          references/react-portal-modal.md. */}
      {open && anchor && typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            className="fixed z-[100] bg-surface-1 border border-line-strong rounded shadow-xl overflow-hidden w-64"
            style={{ top: anchor.top + 4, left: anchor.left - 256 }}
          >
            <div className="flex items-center justify-between px-3 py-2 bg-surface-2/50">
              <span className="text-xs font-semibold text-ink">Szenen filtern</span>
              {activeCount > 0 && (
                <button
                  onClick={() => onChange(EMPTY_SCENE_FILTER)}
                  className="text-[10px] text-ink-muted hover:text-ink-secondary inline-flex items-center gap-1"
                >
                  <X size={10} /> Zurücksetzen
                </button>
              )}
            </div>
            <div className="max-h-72 overflow-auto">
              <Section
                label="Status"
                filterKey="statuses"
                selected={filter.statuses}
                onToggle={(id) => toggle("statuses", id)}
                options={STATUS_STAGES.map((s) => ({ id: s.key, title: s.label }))}
              />
              <Section
                label="Kapitel"
                filterKey="chapters"
                selected={filter.chapters}
                onToggle={(id) => toggle("chapters", id)}
                options={chapters}
              />
              <Section
                label="Storyline"
                filterKey="storylines"
                selected={filter.storylines}
                onToggle={(id) => toggle("storylines", id)}
                options={storylines}
              />
              <Section
                label="Fokus (POV)"
                filterKey="povs"
                selected={filter.povs}
                onToggle={(id) => toggle("povs", id)}
                options={povs}
              />
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
