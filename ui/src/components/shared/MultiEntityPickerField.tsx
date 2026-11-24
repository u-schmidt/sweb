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
import { usePickerExtras, type PickerExtrasProps } from "./pickerExtras";

export interface MultiPickerOption {
  id: string;
  title: string;
}

interface Props extends PickerExtrasProps {
  label: string;
  value: string[]; // ausgewählte IDs
  options: MultiPickerOption[]; // alle wählbaren Optionen
  onChange: (ids: string[]) => void;
  placeholder?: string; // Text auf dem "+"-Trigger
  chipClassName?: string; // Akzentfarbe der ausgewählten Chips
  // Quiet: names as plain, light chips and a small "+" instead of a framed
  // button (see EntityPickerField's quiet).
  quiet?: boolean;
  // Each name a link to that entry (see EntityPickerField's onOpenValue).
  onOpenValue?: (id: string) => void;
}

export default function MultiEntityPickerField({
  label,
  value,
  options,
  onChange,
  placeholder: placeholderProp,
  chipClassName: chipClassProp,
  quiet = false,
  onOpenValue,
  ...extraProps
}: Props) {
  const chipClassName = chipClassProp ?? (quiet ? "border-line text-ink-secondary" : "bg-zinc-200 text-zinc-900 border-zinc-200");
  const { t } = useTranslation();
  const placeholder = placeholderProp ?? t("picker.add");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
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
  const extras = usePickerExtras(extraProps, query, options.map((o) => o.title), add);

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
                className={`group/chip text-xs rounded border inline-flex items-center gap-1 ${quiet ? "px-1.5 py-0.5" : "px-2 py-1"} ${chipClassName}`}
              >
                {onOpenValue ? (
                  <button type="button" onClick={() => onOpenValue(id)} className="hover:text-ink hover:underline underline-offset-2">
                    {opt.title}
                  </button>
                ) : opt.title}
                <button
                  type="button"
                  onClick={() => remove(id)}
                  title={t("picker.remove")}
                  className={quiet ? "text-ink-faint hover:text-ink opacity-0 group-hover/chip:opacity-100 focus:opacity-100" : "hover:opacity-70"}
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
            title={quiet ? placeholder : undefined}
            aria-label={quiet ? placeholder : undefined}
            className={quiet
              ? "text-xs p-1 rounded text-ink-faint hover:text-ink hover:bg-surface-2 inline-flex items-center"
              : "text-xs px-2 py-1 rounded border border-dashed border-line-strong text-ink-secondary hover:border-ink-muted hover:text-ink inline-flex items-center gap-1"}
          >
            <Plus size={11} />
            {!quiet && placeholder}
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
                if (e.key === "Enter" && filtered.length === 0 && extras.onEnter()) e.preventDefault();
              }}
              placeholder={t(extraProps.onCreate ? "picker.searchOrCreate" : "picker.search")}
              className="w-full bg-surface-0 border-b border-line px-2 py-1.5 text-xs text-ink placeholder:text-ink-faint outline-none"
            />
            <div className="max-h-48 overflow-auto">
              {filtered.length === 0 ? (
                !extras.hasRows && (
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
              {extras.render()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
