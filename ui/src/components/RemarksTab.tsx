/** RemarksTab — what was marked on the tablet while reading, as a side panel tab: each
 *  one leads to its passage and goes once it is done. Remarks have a file of their own
 *  (lib/remarks.ts), and so their own draft, like beats and notes. */

import { useEffect, useMemo, useState } from "react";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { EditorDraft } from "../lib/draftStore";
import { changeRemark, parseRemarks, placeOf, type Remark } from "../lib/remarks";
import { hiddenLead, scenePartKey } from "../lib/sceneText";
import type { Entity } from "../types";
import DraftFeedback from "./shared/DraftFeedback";

// As the editor shows it, so that the lines are the same.
function shownText(draft: EditorDraft): string {
  const { body } = draft.snapshot();
  return body.slice(hiddenLead(body).length);
}

export function useRemarks(draft: EditorDraft): Remark[] {
  const [body, setBody] = useState(() => draft.snapshot().body);
  useEffect(() => {
    const update = () => setBody(draft.snapshot().body);
    const unsubscribe = draft.subscribe(update);
    update();
    return unsubscribe;
  }, [draft]);
  return useMemo(() => parseRemarks(body), [body]);
}

export default function RemarksTab({ draft, textDraft, scenes, sceneId, bodies, onShowLine, onOpenScene }: {
  draft: EditorDraft;
  // The scene's text, in which the passages are looked up.
  textDraft: EditorDraft;
  scenes: Entity[];
  sceneId: string;
  bodies: Record<string, string>;
  onShowLine: (line: number) => void;
  onOpenScene: (id: string) => void;
}) {
  const { t } = useTranslation();
  const remarks = useRemarks(draft);
  const [snapshot, setSnapshot] = useState(() => draft.snapshot());
  const [text, setText] = useState(() => shownText(textDraft));
  const [done, setDone] = useState<Remark | null>(null);
  useEffect(() => draft.subscribe(() => setSnapshot(draft.snapshot())), [draft]);
  useEffect(() => {
    // Looked up once the writing pauses.
    let timer: ReturnType<typeof setTimeout>;
    setText(shownText(textDraft));
    const unsubscribe = textDraft.subscribe(() => {
      clearTimeout(timer);
      timer = setTimeout(() => setText(shownText(textDraft)), 300);
    });
    return () => { clearTimeout(timer); unsubscribe(); };
  }, [textDraft]);

  // In the order of the text; those without a place come last.
  const placed = useMemo(() => remarks
    .map((remark) => ({ remark, place: placeOf(remark, text) }))
    .sort((a, b) => (a.place?.line ?? Infinity) - (b.place?.line ?? Infinity) || (a.place?.from ?? 0) - (b.place?.from ?? 0)), [remarks, text]);
  const elsewhere = useMemo(() => scenes
    .filter((scene) => scene.id !== sceneId)
    .map((scene) => ({ scene, count: parseRemarks(bodies[scenePartKey(scene.id, "remarks")] ?? "").length }))
    .filter(({ count }) => count > 0), [scenes, sceneId, bodies]);

  function change(before: Remark | null, after: Remark | null) {
    draft.edit(changeRemark(draft.snapshot().body, before, after));
    void draft.flush();
    setDone(before);
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col p-3 gap-2 overflow-y-auto text-sm">
      <span className="text-[11px] text-ink-faint px-0.5">{t("editor.remarksHint")}</span>
      {placed.length === 0 && <p className="text-ink-faint px-0.5">{t("editor.noRemarks")}</p>}
      <ul className="space-y-1.5">
        {placed.map(({ remark, place }, i) => (
          <li key={`${i} ${remark.quote}`} className="flex items-start gap-1 rounded border border-line bg-surface-1">
            <button
              type="button"
              disabled={!place}
              onClick={() => place && onShowLine(place.line)}
              title={t(place ? "editor.remarkShow" : "editor.remarkLost")}
              className="min-w-0 flex-1 px-2.5 py-2 text-left enabled:cursor-pointer"
            >
              {remark.note && <span className="block whitespace-pre-wrap break-words text-ink">{remark.note}</span>}
              <span className={`line-clamp-2 text-xs text-ink-muted ${remark.note ? "mt-1" : ""}`}>
                <mark className="rounded-sm bg-remark-bg text-ink-secondary">{remark.quote.slice(remark.from, remark.to)}</mark>
              </span>
              {!place && <span className="mt-1 block text-[11px] text-ink-faint">{t("editor.remarkLost")}</span>}
            </button>
            <button
              type="button"
              onClick={() => change(remark, null)}
              title={t("editor.remarkDoneTip")}
              aria-label={t("editor.remarkDone")}
              className="m-1 shrink-0 rounded p-1.5 text-ink-faint hover:bg-surface-2 hover:text-ink"
            >
              <Check size={14} />
            </button>
          </li>
        ))}
      </ul>
      {done && (
        <p role="status" className="px-0.5 text-xs text-ink-muted">
          {t("editor.remarkRemoved")}{" "}
          <button type="button" onClick={() => { change(null, done); setDone(null); }} className="text-ink-secondary underline underline-offset-2 hover:text-ink">{t("editor.remarkUndo")}</button>
        </p>
      )}
      {snapshot.status !== "saved" && <DraftFeedback draft={draft} snapshot={snapshot} />}
      {elsewhere.length > 0 && (
        <div className="mt-2 border-t border-line pt-3">
          <h3 className="mb-1 px-0.5 text-[11px] uppercase tracking-wide text-ink-muted">{t("editor.remarksElsewhere")}</h3>
          {elsewhere.map(({ scene, count }) => (
            <button key={scene.id} type="button" onClick={() => onOpenScene(scene.id)} className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-ink-secondary hover:bg-surface-1 hover:text-ink">
              <span className="min-w-0 flex-1 truncate">{scene.title || scene.id}</span>
              <span className="text-xs tabular-nums text-ink-faint">{count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
