import { useTranslation } from "react-i18next";
/** TagField — freie Schlagwörter einer Entität als entfernbare Chips plus ein
 *  Eingabefeld, das die schon verwendeten Tags anbietet (siehe lib/tags.ts).
 *  Enter übernimmt den getippten Text oder den markierten Vorschlag. */

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { addTag } from "../../lib/tags";

interface Props {
  value: string[];
  known: string[]; // alle Tags der Story, meistbenutzte zuerst
  onChange: (tags: string[]) => void;
}

export default function TagField({ value, known, onChange }: Props) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const query = text.trim().replace(/^#+/, "").toLocaleLowerCase("de");
  const suggestions = known
    .filter((tag) => !value.includes(tag) && tag.toLocaleLowerCase("de").includes(query))
    .slice(0, 6);

  function commit(typed: string) {
    const next = addTag(value, typed, known);
    if (next) onChange(next);
    setText("");
  }

  return (
    <div className="flex flex-wrap items-center gap-1">
      {value.map((tag) => (
        <span key={tag} className="inline-flex items-center gap-0.5 rounded border border-line-strong px-1.5 py-0.5 text-[11px] text-ink-secondary">
          {tag}
          <button onClick={() => onChange(value.filter((t) => t !== tag))} title={t("picker.removeTag", { tag })} aria-label={t("picker.removeTag", { tag })} className="text-ink-faint hover:text-ink-secondary">
            <X size={10} />
          </button>
        </span>
      ))}
      {adding ? (
        <div className="relative">
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); commit(text); }
              if (e.key === "Escape") { setText(""); setAdding(false); }
            }}
            onBlur={() => { if (text.trim()) commit(text); setAdding(false); }}
            placeholder={t("picker.tag")}
            aria-label={t("picker.addTag")}
            className="w-28 bg-surface-0 border border-line-strong rounded px-1.5 py-0.5 text-[11px] text-ink outline-none focus:border-ink-muted"
          />
          {suggestions.length > 0 && (
            <div className="absolute z-20 left-0 mt-1 min-w-28 border border-line-strong bg-surface-1 rounded shadow-xl overflow-hidden">
              {suggestions.map((tag) => (
                <button
                  key={tag}
                  // mousedown, not click: the input's blur would otherwise commit the half-typed text first.
                  onMouseDown={(e) => { e.preventDefault(); commit(tag); }}
                  className="block w-full text-left px-2 py-1 text-[11px] text-ink-secondary hover:bg-surface-2"
                >
                  {tag}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <button onClick={() => setAdding(true)} className="inline-flex items-center gap-0.5 rounded border border-dashed border-line-strong px-1.5 py-0.5 text-[11px] text-ink-muted hover:text-ink-secondary hover:border-ink-muted">
          <Plus size={10} /> Tag
        </button>
      )}
    </div>
  );
}
