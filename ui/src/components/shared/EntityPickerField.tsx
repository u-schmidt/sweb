import { useTranslation } from "react-i18next";
/** EntityPickerField — wie InlineField, aber für Felder, die per ID auf eine
 *  andere Entität verweisen (z.B. Orte/Übergeordnet). Lesend zeigt es den
 *  aufgelösten Titel statt der rohen ID; im Edit-Modus eine durchsuchbare
 *  Auswahl statt eines Freitextfelds — vorher musste man die exakte Slug-ID
 *  der Ziel-Entität kennen und tippen, ein Tippfehler erzeugte still eine
 *  hängende Referenz. */

import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { usePickerExtras, type PickerExtrasProps } from "./pickerExtras";

export interface PickerOption {
  id: string;
  title: string;
  // Zweite Zeile pro Listeneintrag (z.B. Fokus-Charakter) — hilft, wenn der
  // Titel allein eine Entität nicht eindeutig identifiziert (siehe
  // docs/devlog.md, Scene-Picker-Verbesserung: "wer/was ist das"
  // statt nur "wie heißt es").
  subtitle?: ReactNode;
  // Farbpunkt direkt vor dem Titel (z.B. Status) — bewusst nur die Farbe,
  // kein Label, um die Zeile kompakt zu halten (gleiche Sprache wie der
  // Status-Punkt in den Listen-Zeilen andernorts, z.B. EntityListColumn).
  titleDotClass?: string;
  // Icon vor dem Titel (z.B. Event- vs. Szene-Symbol), wenn eine Optionsliste
  // mehrere Entitätstypen mischt -- gleiches Muster wie Dropdown.tsx's
  // icon/colorClass, damit gemischte Listen (z.B. "Nach": Events + Szenen)
  // überall gleich aussehen.
  icon?: ReactNode;
}

interface Props extends PickerExtrasProps {
  // Optional: ohne Label wird kein "Label: Wert"-Feld gerendert, sondern nur
  // der bloße Auswahl-Button — für reine Aktions-Trigger (z.B. "Szene
  // hinzufügen…" in ChaptersPage) statt eines Formularfelds.
  label?: string;
  value: string; // aktuelle ID, "" = keine Auswahl
  options: PickerOption[];
  editing: boolean;
  placeholder?: string;
  onChange: (id: string) => void;
  // Der "leeren"-Eintrag im Panel (onChange("")) ergibt nur Sinn, wenn es
  // eine bestehende Auswahl gibt, die man löschen könnte. Bei reinen
  // "Hinzufügen"-Triggern (value ist immer "") gibt es nichts zu leeren —
  // Default true erhält das bisherige Verhalten für Feld-Editier-Fälle.
  showClearOption?: boolean;
  // Quiet: the value reads as plain text (no box) until hovered or clicked,
  // for dense panels where a column of framed dropdowns is all noise.
  quiet?: boolean;
  // With quiet: the value is a link to it (e.g. shows the character in the
  // Kontext panel); changing it moves to a small button shown on hover.
  onOpenValue?: (id: string) => void;
}

export default function EntityPickerField({
  label,
  value,
  options,
  editing,
  placeholder: placeholderProp,
  onChange,
  showClearOption = true,
  quiet = false,
  onOpenValue,
  ...extraProps
}: Props) {
  const { t } = useTranslation();
  const placeholder = placeholderProp ?? t("picker.none");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  const selectedOption = options.find((o) => o.id === value);
  const selectedTitle = selectedOption?.title ?? (value || null);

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
  const extras = usePickerExtras(extraProps, query, options.map((o) => o.title), (id) => {
    onChange(id);
    setOpen(false);
  });

  if (!editing) {
    return (
      <div className="flex items-center gap-2 text-sm">
        {label && <span className="text-ink-muted w-24 shrink-0">{label}:</span>}
        <span className="text-ink-secondary flex items-center gap-1.5">
          {selectedOption?.icon}
          {selectedTitle || "—"}
        </span>
      </div>
    );
  }

  return (
    <div className={label ? "flex items-center gap-2 text-sm" : "text-sm"} ref={rootRef}>
      {label && <span className="text-ink-muted w-24 shrink-0">{label}:</span>}
      <div className={label ? "flex-1 relative min-w-0" : "relative"}>
        {quiet && onOpenValue && value ? (
          <div className="group/pick flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={() => onOpenValue(value)}
              className="min-w-0 flex items-center gap-1.5 rounded px-1.5 -mx-1.5 py-0.5 text-left text-ink hover:bg-surface-2 hover:underline underline-offset-2"
            >
              {selectedOption?.icon}
              <span className="truncate">{selectedTitle}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen((o) => !o);
                setQuery("");
                extras.reset();
              }}
              title={t("picker.change")}
              aria-label={t("picker.change")}
              className="shrink-0 p-0.5 rounded text-ink-faint hover:text-ink hover:bg-surface-2 opacity-0 group-hover/pick:opacity-100 focus:opacity-100"
            >
              <ChevronsUpDown size={12} />
            </button>
          </div>
        ) : (
        <button
          type="button"
          onClick={() => {
            setOpen((o) => !o);
            setQuery("");
            extras.reset();
          }}
          className={quiet
            ? "group/pick w-full flex items-center justify-between gap-2 rounded px-1.5 -mx-1.5 py-0.5 text-left text-ink hover:bg-surface-2 outline-none focus-visible:bg-surface-2"
            : "w-full flex items-center justify-between gap-2 bg-surface-0 border border-line-strong rounded px-2 py-1 text-left text-ink hover:border-ink-muted focus:border-ink-muted outline-none"}
        >
          <span className={`flex items-center gap-1.5 min-w-0 ${selectedTitle ? "" : "text-ink-faint"}`}>
            {selectedOption?.icon}
            <span className="truncate">{selectedTitle || placeholder}</span>
          </span>
          <ChevronsUpDown size={12} className={`text-ink-faint shrink-0 ${quiet ? "opacity-0 group-hover/pick:opacity-100" : ""}`} />
        </button>
        )}

        {open && (
          <div className="absolute z-20 mt-1 w-full bg-surface-1 border border-line-strong rounded shadow-xl overflow-hidden">
            <input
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
              {showClearOption && (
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
              )}
              {filtered.length === 0 && !extras.hasRows && (
                <p className="px-2 py-1.5 text-xs text-ink-faint">{t("search.empty")}</p>
              )}
              {filtered.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => {
                    onChange(o.id);
                    setOpen(false);
                  }}
                  className={`w-full text-left px-2 py-1.5 text-xs flex items-start gap-1.5 hover:bg-surface-2 ${
                    o.id === value ? "text-ink" : "text-ink-secondary"
                  }`}
                >
                  <Check size={11} className={`shrink-0 mt-0.5 ${o.id === value ? "opacity-100" : "opacity-0"}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {o.titleDotClass && (
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${o.titleDotClass}`} />
                      )}
                      {o.icon}
                      <span className="truncate">{o.title}</span>
                    </div>
                    {o.subtitle && (
                      <div className="text-[10px] text-ink-faint truncate mt-0.5">{o.subtitle}</div>
                    )}
                  </div>
                </button>
              ))}
              {extras.render()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
