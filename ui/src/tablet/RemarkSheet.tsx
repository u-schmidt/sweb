/** What one says about a marked place, at the bottom of the screen, so that the text and
 *  the handles of a selection stay within reach. A short mark saves at once. */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Highlighter, Trash2, X } from "lucide-react";
import { changeRemark, type Remark } from "../lib/remarks";
import { ApiError, saveRemarks } from "./api";

export interface RemarkTarget {
  scene: string;
  // The remark being changed, or null for a new one.
  before: Remark | null;
  remark: Remark;
}

export default function RemarkSheet({ story, target, file, note, onNote, onClose, onSaved, onUnpaired }: {
  story: string;
  target: RemarkTarget;
  // The scene's remarks as last loaded.
  file: { body: string; revision: string };
  note: string;
  onNote: (note: string) => void;
  onClose: () => void;
  onSaved: (scene: string, remarks: { body: string; revision: string }) => void;
  onUnpaired: () => void;
}) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { remark, before } = target;

  async function save(after: Remark | null) {
    setSaving(true);
    setError(null);
    try {
      onSaved(target.scene, await saveRemarks(story, target.scene, file, (body) => changeRemark(body, before, after)));
      return;
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "failed";
      if (code === "not_paired") return onUnpaired();
      setError(t(`tablet.remark.error.${["unreachable", "other_story", "no_scene"].includes(code) ? code : "failed"}`));
    }
    setSaving(false);
  }

  const marked = remark.quote.slice(remark.from, remark.to);
  const button = "min-h-11 rounded border border-line px-4 text-sm text-ink-secondary active:bg-surface-2 disabled:opacity-40";
  return (
    <section data-remark-sheet aria-label={t("tablet.remark.title")} className="fixed inset-x-0 bottom-0 z-10 border-t border-line-strong bg-surface-1 px-4 pb-4 pt-1 shadow-[0_-12px_28px_rgb(0_0_0/25%)]">
      <div className="mx-auto max-w-2xl">
        <div className="flex items-center gap-2">
          <Highlighter size={14} className="shrink-0 text-remark" />
          <p className="min-w-0 flex-1 truncate text-sm text-ink-muted">{marked}</p>
          <button className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded text-ink-muted active:bg-surface-2" aria-label={t("tablet.close")} onClick={onClose}><X size={16} /></button>
        </div>
        <textarea
          value={note}
          readOnly={saving}
          rows={2}
          aria-label={t("tablet.remark.note")}
          placeholder={t("tablet.remark.placeholder")}
          onChange={(e) => onNote(e.target.value)}
          className="block w-full resize-none rounded border border-line-strong bg-surface-0 px-3 py-2 text-base text-ink placeholder:text-ink-faint focus:border-ink-muted focus:outline-none"
        />
        {error && <p role="alert" className="mt-2 text-sm text-negative-text">{error}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!before && (["bumpy", "shorten", "check"] as const).map((mark) => {
            const word = t(`tablet.remark.marks.${mark}`);
            return (
              <button key={mark} className={button} disabled={saving} onClick={() => void save({ ...remark, note: [word, note.trim()].filter(Boolean).join(": ") })}>{word}</button>
            );
          })}
          {before && (
            <button className={`${button} inline-flex items-center gap-2`} disabled={saving} onClick={() => void save(null)}><Trash2 size={14} /> {t("tablet.remark.remove")}</button>
          )}
          <button className="ml-auto min-h-11 rounded bg-ink px-4 text-sm font-medium text-surface-0 disabled:opacity-40" disabled={saving} onClick={() => void save({ ...remark, note: note.trim() })}>
            {t(before ? "tablet.save" : "tablet.remark.mark")}
          </button>
        </div>
      </div>
    </section>
  );
}
