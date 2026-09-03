/** BodyDiffModal — zeilenweiser Diff des Body-Texts einer Entität, aufgerufen
 *  über den "Diff anzeigen"-Button in EntityDiffView. Rein lesend (kein
 *  Autosave/Editieren wie bei MarkdownEditor) — zeigt einfach, was der Agent
 *  am Fließtext (Ausformulierung, Notizen, ...) geändert hat, ohne dass man
 *  dafür Git selbst bemühen müsste. */

import { X } from "lucide-react";
import { diffLines } from "diff";
import { useEscapeKey } from "../../hooks/useEscapeKey";

interface Props {
  title: string;
  before: string | null;
  after: string | null;
  onClose: () => void;
}

type Row = { text: string; kind: "added" | "removed" | "unchanged" };

// diffLines liefert Chunks mit potenziell mehrzeiligem `value` -- für die
// zeilenweise Darstellung (jede Zeile eine eigene, einzeln eingefärbte Reihe)
// hier in einzelne Zeilen aufgebrochen. Ein `value`, das mit "\n" endet,
// erzeugt beim split() ein leeres Trailing-Element, das sonst als
// Phantom-Leerzeile mitgerendert würde.
function toRows(before: string, after: string): Row[] {
  const rows: Row[] = [];
  for (const part of diffLines(before, after)) {
    const kind = part.added ? "added" : part.removed ? "removed" : "unchanged";
    const lines = part.value.split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    for (const text of lines) rows.push({ text, kind });
  }
  return rows;
}

export default function BodyDiffModal({ title, before, after, onClose }: Props) {
  useEscapeKey(onClose);
  const rows = toRows(before ?? "", after ?? "");

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onClick={onClose}>
      <div
        className="w-[80vw] max-w-3xl h-[80vh] flex flex-col border border-line-strong bg-surface-1 rounded-lg shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-line gap-3 shrink-0">
          <h2 className="text-sm font-semibold text-ink truncate">{title}</h2>
          <button onClick={onClose} title="Schließen" aria-label="Schließen" className="text-ink-muted hover:text-ink shrink-0">
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-auto font-mono text-[12px] leading-relaxed py-1">
          {rows.length === 0 ? (
            <p className="p-4 text-ink-faint">Keine Änderungen.</p>
          ) : (
            rows.map((row, i) => (
              <div
                key={i}
                className={`px-3 whitespace-pre-wrap break-all ${
                  row.kind === "added"
                    ? "bg-positive-bg text-ink"
                    : row.kind === "removed"
                      ? "bg-negative-bg text-ink"
                      : "text-ink-secondary"
                }`}
              >
                <span
                  className={`select-none inline-block w-4 shrink-0 ${
                    row.kind === "added"
                      ? "text-positive-text"
                      : row.kind === "removed"
                        ? "text-negative-text"
                        : "text-ink-faint"
                  }`}
                >
                  {row.kind === "added" ? "+" : row.kind === "removed" ? "−" : " "}
                </span>
                {row.text || " "}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
