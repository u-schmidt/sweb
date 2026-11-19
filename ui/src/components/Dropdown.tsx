/** Dropdown — generisches, selbstgebautes Dropdown (kein natives <select>).
 *  Wiederverwendbar in allen Sweb-Sichten. Unterstützt pro Option ein Icon
 *  und eine Farbe, damit Entitätstypen (Event/Szene) unterscheidbar sind. */

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

export interface DropdownOption {
  value: string;
  label: string;
  lang?: string;
  icon?: React.ReactNode;   // z.B. Lucide-Icon, farbig
  colorClass?: string;      // z.B. "text-amber-400"
}

interface Props {
  value: string;                // aktuell gewählter Wert ("" = kein Wert)
  options: DropdownOption[];
  onChange: (value: string) => void;
  placeholder?: string;         // Text, wenn kein Wert gewählt
  className?: string;
  id?: string;
  "aria-label"?: string;
  disabled?: boolean;
  // Ob der "kein Wert"-Eintrag (der onChange("") aufruft) im Panel erscheint.
  // Für "Hinzufügen…"-Dropdowns auf false setzen, damit der Placeholder nicht
  // doppelt erscheint (als Trigger UND als erster Menüeintrag).
  showEmptyOption?: boolean;
}

export default function Dropdown({ value, options, onChange, placeholder, className = "", id, "aria-label": ariaLabel, disabled = false, showEmptyOption = true }: Props) {
  const { t } = useTranslation();
  const shownPlaceholder = placeholder ?? t("picker.choose");
  const [open, setOpen] = useState(false);
  // Nach oben aufklappen, wenn unter dem Trigger kein Platz ist (z. B. die
  // unzugeordneten Szenen ganz unten in der Timeline).
  const [dropUp, setDropUp] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const expanded = open && !disabled;

  const selected = options.find((o) => o.value === value);

  // Bei Klick außerhalb schließen.
  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  function select(option: DropdownOption) {
    onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <div
      ref={containerRef}
      className={`relative ${className}`}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !expanded) return;
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }}
    >
      {/* Trigger */}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={expanded}
        onClick={() => {
          if (!open && containerRef.current) {
            const rect = containerRef.current.getBoundingClientRect();
            const below = window.innerHeight - rect.bottom;
            setDropUp(below < 270 && rect.top > below);
          }
          setOpen((o) => !o);
        }}
        className={`w-full flex items-center justify-between gap-2 bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-left outline-none focus-visible:border-ink-muted disabled:opacity-50 transition-colors ${
          open ? "border-line-strong" : "hover:border-ink-muted"
        } ${selected ? "text-ink" : "text-ink-muted"}`}
      >
        <span className="flex items-center gap-2 min-w-0">
          {selected ? (
            <>
              {selected.icon}
              <span lang={selected.lang} className={`truncate ${selected.colorClass || ""}`}>{selected.label}</span>
            </>
          ) : (
            <span className="truncate">{shownPlaceholder}</span>
          )}
        </span>
        <ChevronDown size={14} className={`shrink-0 text-ink-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {/* Panel */}
      {expanded && (
        <div className={`absolute left-0 right-0 ${dropUp ? "bottom-full mb-1" : "top-full mt-1"} z-50 max-h-64 overflow-auto border border-line-strong bg-surface-1 rounded-md shadow-xl`}>
          {/* "kein Wert" Option (nur wenn gewünscht) */}
          {showEmptyOption && (
            <button
              type="button"
              onClick={() => select({ value: "", label: "" })}
              className={`w-full flex items-center px-2 py-1.5 text-sm text-left hover:bg-surface-2 ${
                value === "" ? "text-ink bg-surface-2/50" : "text-ink-muted"
              }`}
            >
              {shownPlaceholder}
            </button>
          )}

          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => select(option)}
              className={`w-full flex items-center gap-2 px-2 py-1.5 text-sm text-left hover:bg-surface-2 ${
                value === option.value ? "text-ink bg-surface-2/50" : "text-ink-secondary"
              }`}
            >
              {option.icon}
              <span lang={option.lang} className={`truncate ${option.colorClass || ""}`}>{option.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
