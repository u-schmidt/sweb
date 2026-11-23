/** Extra rows at the bottom of the entity pickers: suggestions from elsewhere
 *  (glossary entries, set apart under their own heading) and "create new"
 *  for a typed name that matches nothing. Both resolve to the id of the
 *  entity that now exists, which the picker then selects. */

import { useState, type ReactNode } from "react";
import { BookOpen, Plus } from "lucide-react";

export interface PickerSuggestion {
  key: string;
  title: string;
  subtitle?: string;
}

export interface PickerExtrasProps {
  // Offers to create a new entity under the typed name when nothing matches.
  onCreate?: (title: string) => Promise<string>;
  createLabel?: (title: string) => string;
  // E.g. glossary entries; choosing one turns it into an entity.
  suggestions?: PickerSuggestion[];
  suggestionsHeading?: string;
  onPickSuggestion?: (key: string) => Promise<string>;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function usePickerExtras(
  { onCreate, createLabel, suggestions = [], suggestionsHeading, onPickSuggestion }: PickerExtrasProps,
  query: string,
  optionTitles: string[],
  onPicked: (id: string) => void,
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const newTitle = query.trim();
  const shownSuggestions = onPickSuggestion
    ? suggestions.filter((s) => s.title.toLowerCase().includes(newTitle.toLowerCase()))
    : [];
  // A glossary entry with exactly this name is offered instead of a duplicate.
  const canCreate = !!onCreate && newTitle !== ""
    && !optionTitles.some((t) => same(t, newTitle))
    && !shownSuggestions.some((s) => same(s.title, newTitle));

  async function run(action: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onPicked(await action());
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const exactSuggestion = shownSuggestions.find((s) => same(s.title, newTitle));
  // Enter with no regular match: take the glossary entry of that name, or create.
  function onEnter(): boolean {
    if (exactSuggestion && onPickSuggestion) {
      void run(() => onPickSuggestion(exactSuggestion.key));
      return true;
    }
    if (canCreate && onCreate) {
      void run(() => onCreate(newTitle));
      return true;
    }
    return false;
  }

  const row = "w-full text-left px-2 py-1.5 text-xs hover:bg-surface-2 flex items-start gap-1.5 disabled:opacity-50";
  const render = (): ReactNode => (
    <>
      {shownSuggestions.length > 0 && (
        <div className="border-t border-line">
          {suggestionsHeading && <div className="px-2 pt-1.5 pb-0.5 text-[10px] uppercase tracking-wide text-ink-faint">{suggestionsHeading}</div>}
          {shownSuggestions.map((s) => (
            <button key={s.key} type="button" disabled={busy} onClick={() => onPickSuggestion && void run(() => onPickSuggestion(s.key))} className={`${row} text-ink-secondary`}>
              <BookOpen size={11} className="shrink-0 mt-0.5 text-ink-faint" />
              <div className="min-w-0 flex-1">
                <div className="truncate">{s.title}</div>
                {s.subtitle && <div className="text-[10px] text-ink-faint truncate mt-0.5">{s.subtitle}</div>}
              </div>
            </button>
          ))}
        </div>
      )}
      {canCreate && onCreate && (
        <button type="button" disabled={busy} onClick={() => void run(() => onCreate(newTitle))} className={`${row} text-ink border-t border-line`}>
          <Plus size={11} className="shrink-0 mt-0.5" />
          <span className="truncate">{createLabel ? createLabel(newTitle) : newTitle}</span>
        </button>
      )}
      {error && <p className="px-2 py-1.5 text-[11px] text-red-400">{error}</p>}
    </>
  );

  return { hasRows: shownSuggestions.length > 0 || canCreate, onEnter, render, reset: () => setError(null) };
}
