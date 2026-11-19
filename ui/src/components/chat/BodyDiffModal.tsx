import { useTranslation } from "react-i18next";
/** BodyDiffModal — Wort-Diff des Body-Texts einer Entität, aufgerufen über
 *  den "Diff anzeigen"-Button in EntityDiffView. Rein lesend (kein
 *  Autosave/Editieren wie bei MarkdownEditor) — zeigt einfach, was sich am
 *  Fließtext (Ausformulierung, Notizen, ...) geändert hat, ohne dass man
 *  dafür Git selbst bemühen müsste.
 *
 *  Wort- statt zeilenbasiert (siehe docs/devlog.md): echte Prosa
 *  hier nutzt kaum manuelle Zeilenumbrüche, ein Absatz ist also fast immer
 *  EINE lange Zeile. Ein zeilenbasierter Diff (wie bei Code) zeigt dann bei
 *  jeder noch so kleinen Änderung den kompletten Absatz als "alt entfernt,
 *  neu hinzugefügt" — keine nutzbare Granularität. `diffWordsWithSpace`
 *  vergleicht stattdessen einzelne Wörter/Whitespace über den GANZEN Text
 *  hinweg (zeilenunabhängig) und rendert als durchgehend fließender Text mit
 *  inline eingefärbten Spans, wie die "Änderungen nachverfolgen"-Ansicht in
 *  gängigen Textverarbeitungen — nicht mehr als Zeilen-für-Zeile-Gutter. */

import { X } from "lucide-react";
import { diffWordsWithSpace } from "diff";
import { useEscapeKey } from "../../hooks/useEscapeKey";

interface Props {
  title: string;
  before: string | null;
  after: string | null;
  onClose: () => void;
}

export default function BodyDiffModal({ title, before, after, onClose }: Props) {
  const { t } = useTranslation();
  useEscapeKey(onClose);
  const parts = diffWordsWithSpace(before ?? "", after ?? "");
  const hasChanges = parts.some((p) => p.added || p.removed);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onClick={onClose}>
      <div
        className="w-[80vw] max-w-3xl h-[80vh] flex flex-col border border-line-strong bg-surface-1 rounded-lg shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-line gap-3 shrink-0">
          <h2 className="text-sm font-semibold text-ink truncate">{title}</h2>
          <button onClick={onClose} title={t("app.close")} aria-label={t("app.close")} className="text-ink-muted hover:text-ink shrink-0">
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-auto text-sm leading-relaxed p-4 whitespace-pre-wrap">
          {!hasChanges ? (
            <p className="text-ink-faint">{t("diff.empty")}</p>
          ) : (
            parts.map((part, i) => (
              <span
                key={i}
                className={
                  part.added
                    ? "bg-positive-bg text-positive-text underline decoration-2 underline-offset-2"
                    : part.removed
                      ? "bg-negative-bg text-negative-text line-through"
                      : "text-ink-secondary"
                }
              >
                {part.value}
              </span>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
