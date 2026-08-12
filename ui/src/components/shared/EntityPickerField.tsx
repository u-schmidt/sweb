/** EntityPickerField — wie InlineField, aber für Felder, die per ID auf eine
 *  andere Entität verweisen (z.B. Orte/Übergeordnet). Lesend zeigt es den
 *  aufgelösten Titel statt der rohen ID; im Edit-Modus eine durchsuchbare
 *  Auswahl statt eines Freitextfelds — vorher musste man die exakte Slug-ID
 *  der Ziel-Entität kennen und tippen, ein Tippfehler erzeugte still eine
 *  hängende Referenz. */

import { useEffect, useRef, useState } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";

export interface PickerOption {
  id: string;
  title: string;
}

interface Props {
  label: string;
  value: string; // aktuelle ID, "" = keine Auswahl
  options: PickerOption[];
  editing: boolean;
  placeholder?: string;
  onChange: (id: string) => void;
}

export default function EntityPickerField({
  label,
  value,
  options,
  editing,
  placeholder = "Keine",
  onChange,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  const selectedTitle = options.find((o) => o.id === value)?.title ?? (value || null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  // Dropdown schließen, wenn der Edit-Modus insgesamt verlassen wird.
  useEffect(() => {
    if (!editing) setOpen(false);
  }, [editing]);

  const filtered = options.filter((o) =>
    o.title.toLowerCase().includes(query.trim().toLowerCase())
  );

  if (!editing) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <span className="text-ink-muted w-24 shrink-0">{label}:</span>
        <span className="text-ink-secondary">{selectedTitle || "—"}</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 text-sm" ref={rootRef}>
      <span className="text-ink-muted w-24 shrink-0">{label}:</span>
      <div className="flex-1 relative">
        <button
          type="button"
          onClick={() => {
            setOpen((o) => !o);
            setQuery("");
          }}
          className="w-full flex items-center justify-between gap-2 bg-surface-0 border border-line-strong rounded px-2 py-1 text-left text-ink hover:border-ink-muted focus:border-ink-muted outline-none"
        >
          <span className={selectedTitle ? "" : "text-ink-faint"}>
            {selectedTitle || placeholder}
          </span>
          <ChevronsUpDown size={12} className="text-ink-faint shrink-0" />
        </button>

        {open && (
          <div className="absolute z-20 mt-1 w-full bg-surface-1 border border-line-strong rounded shadow-xl overflow-hidden">
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Suchen…"
              className="w-full bg-surface-0 border-b border-line px-2 py-1.5 text-xs text-ink placeholder:text-ink-faint outline-none"
            />
            <div className="max-h-48 overflow-auto">
              <button
                type="button"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
                className="w-full text-left px-2 py-1.5 text-xs text-ink-muted hover:bg-surface-2 flex items-center gap-1.5"
              >
                <X size={11} />
                {placeholder}
              </button>
              {filtered.length === 0 && (
                <p className="px-2 py-1.5 text-xs text-ink-faint">Keine Treffer.</p>
              )}
              {filtered.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => {
                    onChange(o.id);
                    setOpen(false);
                  }}
                  className={`w-full text-left px-2 py-1.5 text-xs flex items-center gap-1.5 hover:bg-surface-2 ${
                    o.id === value ? "text-ink" : "text-ink-secondary"
                  }`}
                >
                  <Check size={11} className={o.id === value ? "opacity-100" : "opacity-0"} />
                  {o.title}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
