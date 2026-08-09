/** Dropdown — generisches, selbstgebautes Dropdown (kein natives <select>).
 *  Wiederverwendbar in allen Sweb-Sichten. Unterstützt pro Option ein Icon
 *  und eine Farbe, damit Entitätstypen (Event/Szene) unterscheidbar sind. */

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

export interface DropdownOption {
  value: string;
  label: string;
  icon?: React.ReactNode;   // z.B. Lucide-Icon, farbig
  colorClass?: string;      // z.B. "text-amber-400"
}

interface Props {
  value: string;                // aktuell gewählter Wert ("" = kein Wert)
  options: DropdownOption[];
  onChange: (value: string) => void;
  placeholder?: string;         // Text, wenn kein Wert gewählt
  className?: string;
  // Ob der "kein Wert"-Eintrag (der onChange("") aufruft) im Panel erscheint.
  // Für "Hinzufügen…"-Dropdowns auf false setzen, damit der Placeholder nicht
  // doppelt erscheint (als Trigger UND als erster Menüeintrag).
  showEmptyOption?: boolean;
}

export default function Dropdown({ value, options, onChange, placeholder = "Auswählen…", className = "", showEmptyOption = true }: Props) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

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
  }

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {/* Trigger */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`w-full flex items-center justify-between gap-2 bg-zinc-950 border border-zinc-700 rounded px-2 py-1.5 text-sm text-left outline-none transition-colors ${
          open ? "border-zinc-500" : "hover:border-zinc-500"
        } ${selected ? "text-zinc-100" : "text-zinc-500"}`}
      >
        <span className="flex items-center gap-2 min-w-0">
          {selected ? (
            <>
              {selected.icon}
              <span className={`truncate ${selected.colorClass || ""}`}>{selected.label}</span>
            </>
          ) : (
            <span className="truncate">{placeholder}</span>
          )}
        </span>
        <ChevronDown size={14} className={`shrink-0 text-zinc-500 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {/* Panel */}
      {open && (
        <div className="absolute left-0 right-0 top-full mt-1 z-50 max-h-64 overflow-auto border border-zinc-700 bg-zinc-900 rounded-md shadow-xl">
          {/* "kein Wert" Option (nur wenn gewünscht) */}
          {showEmptyOption && (
            <button
              type="button"
              onClick={() => select({ value: "", label: "" })}
              className={`w-full flex items-center px-2 py-1.5 text-sm text-left hover:bg-zinc-800 ${
                value === "" ? "text-zinc-100 bg-zinc-800/50" : "text-zinc-500"
              }`}
            >
              {placeholder}
            </button>
          )}

          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => select(option)}
              className={`w-full flex items-center gap-2 px-2 py-1.5 text-sm text-left hover:bg-zinc-800 ${
                value === option.value ? "text-zinc-100 bg-zinc-800/50" : "text-zinc-300"
              }`}
            >
              {option.icon}
              <span className={`truncate ${option.colorClass || ""}`}>{option.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
