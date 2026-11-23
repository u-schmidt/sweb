import { useTranslation } from "react-i18next";
/** MultiEntityPickerField — wie EntityPickerField, aber für Mehrfachauswahl
 *  (z.B. Anwesende Charaktere einer Szene). Ausgewählte Einträge
 *  erscheinen als entfernbare Chips; ein "+ Hinzufügen"-Trigger öffnet eine
 *  durchsuchbare Liste der restlichen Optionen. Ersetzt die alte Darstellung
 *  "jede Option ein Toggle-Button", die bei wachsender Options-Anzahl (z.B.
 *  20+ Charaktere) zu einem unübersichtlichen Block wurde — hier wächst die
 *  sichtbare Fläche nur mit der Auswahl, nicht mit dem gesamten Bestand. */

import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";

export interface MultiPickerOption {
  id: string;
  title: string;
}

interface Props {
  label: string;
  value: string[]; // ausgewählte IDs
  options: MultiPickerOption[]; // alle wählbaren Optionen
  onChange: (ids: string[]) => void;
  placeholder?: string; // Text auf dem "+"-Trigger
  chipClassName?: string; // Akzentfarbe der ausgewählten Chips
  // Offers to create a new entity under the typed name when none matches it.
  // Resolves to the new id, which is then added.
  onCreate?: (title: string) => Promise<string>;
  createLabel?: (title: string) => string;
}

export default function MultiEntityPickerField({
  label,
  value,
  options,
  onChange,
  placeholder: placeholderProp,
  chipClassName = "bg-zinc-200 text-zinc-900 border-zinc-200",
  onCreate,
  createLabel,
}: Props) {
  const { t } = useTranslation();
  const placeholder = placeholderProp ?? t("picker.add");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  function remove(id: string) {
    onChange(value.filter((v) => v !== id));
  }

  // Bleibt offen nach der Auswahl — mehrere Einträge nacheinander hinzufügen,
  // ohne das Dropdown jedes Mal neu öffnen zu müssen (anders als beim
  // Einzel-EntityPickerField, wo eine Auswahl die einzig mögliche ist).
  function add(id: string) {
    if (!value.includes(id)) onChange([...value, id]);
    setQuery("");
    inputRef.current?.focus();
  }

  // Referenzen, deren Ziel nicht (mehr) existiert (z.B. gelöschte Entität) —
  // trotzdem anzeigen (rot markiert), damit sie sich entfernen lassen, statt
  // stillschweigend zu verschwinden.
  const orphanIds = value.filter((id) => !options.some((o) => o.id === id));
  const available = options.filter((o) => !value.includes(o.id));
  const filtered = available.filter((o) =>
    o.title.toLowerCase().includes(query.trim().toLowerCase())
  );
  const newTitle = query.trim();
  const canCreate = !!onCreate && newTitle !== "" && !options.some((o) => o.title.trim().toLowerCase() === newTitle.toLowerCase());

  async function create() {
    if (!onCreate || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      add(await onCreate(newTitle));
    } catch (e) {
      setCreateError(String(e));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="flex items-start gap-2 text-sm" ref={rootRef}>
      <span className="text-ink-muted w-24 shrink-0 pt-1">{label}:</span>
      <div className="flex-1 relative">
        <div className="flex flex-wrap items-center gap-1.5">
          {value.map((id) => {
            const opt = options.find((o) => o.id === id);
            if (!opt) return null;
            return (
              <span
                key={id}
                className={`text-xs px-2 py-1 rounded border inline-flex items-center gap-1 ${chipClassName}`}
              >
                {opt.title}
                <button
                  type="button"
                  onClick={() => remove(id)}
                  title={t("picker.remove")}
                  className="hover:opacity-70"
                >
                  <X size={11} />
                </button>
              </span>
            );
          })}
          {orphanIds.map((id) => (
            <span
              key={id}
              title={t("picker.missing")}
              className="text-xs px-2 py-1 rounded border border-red-500/40 bg-red-950/30 text-red-400 inline-flex items-center gap-1"
            >
              {id}
              <button type="button" onClick={() => remove(id)} className="hover:opacity-70">
                <X size={11} />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="text-xs px-2 py-1 rounded border border-dashed border-line-strong text-ink-secondary hover:border-ink-muted hover:text-ink inline-flex items-center gap-1"
          >
            <Plus size={11} />
            {placeholder}
          </button>
        </div>

        {open && (
          <div className="absolute z-20 mt-1 w-56 bg-surface-1 border border-line-strong rounded shadow-xl overflow-hidden">
            <input
              ref={inputRef}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && canCreate && filtered.length === 0) {
                  e.preventDefault();
                  void create();
                }
              }}
              placeholder={t(onCreate ? "picker.searchOrCreate" : "picker.search")}
              className="w-full bg-surface-0 border-b border-line px-2 py-1.5 text-xs text-ink placeholder:text-ink-faint outline-none"
            />
            <div className="max-h-48 overflow-auto">
              {filtered.length === 0 ? (
                !canCreate && (
                  <p className="px-2 py-1.5 text-xs text-ink-faint">
                    {t(available.length === 0 ? "picker.allSelected" : "search.empty")}
                  </p>
                )
              ) : (
                filtered.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => add(o.id)}
                    className="w-full text-left px-2 py-1.5 text-xs text-ink-secondary hover:bg-surface-2"
                  >
                    {o.title}
                  </button>
                ))
              )}
              {canCreate && (
                <button
                  type="button"
                  onClick={() => void create()}
                  disabled={creating}
                  className="w-full text-left px-2 py-1.5 text-xs text-ink hover:bg-surface-2 flex items-center gap-1.5 border-t border-line disabled:opacity-50"
                >
                  <Plus size={11} className="shrink-0" />
                  <span className="truncate">{createLabel ? createLabel(newTitle) : newTitle}</span>
                </button>
              )}
              {createError && <p className="px-2 py-1.5 text-[11px] text-red-400">{createError}</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
