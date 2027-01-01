import { useTranslation } from "react-i18next";
/** Beats oder Notizen einer Szene als Tab der Seitenleiste, neben dem Text.
 *  Beides ist Arbeitsmaterial: Beats der Plan, Notizen die Ablage für
 *  herausgenommene Passagen und alte Fassungen. Man holt es dazu, wenn man es
 *  braucht, und sieht es dann gleichzeitig mit dem Text. Wie die übrige
 *  Seitenleiste öffnet der Tab zum Lesen; der Stift schaltet auf Bearbeiten.
 *
 *  Beide haben ihre eigene Datei und damit ihren eigenen Entwurf
 *  (EditorDraft, siehe useSideTextDraft); die Datei gibt es nur, solange etwas
 *  darin steht. Abonniert den Entwurf selbst, damit der Tab-Eintrag stabil
 *  bleiben kann und nicht bei jedem Tastendruck neu veröffentlicht wird. */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Eye, Pencil, Search } from "lucide-react";
import type { EditorDraft } from "../lib/draftStore";
import { hasBeats, hiddenLead, type SideText } from "../lib/sceneText";
import CodeMirrorEditor, { type CodeMirrorEditorHandle, type Selection } from "./CodeMirrorEditor";
import { PanelMarkdown } from "./EntityProfile";
import DraftFeedback from "./shared/DraftFeedback";

// Die Seitenleiste zeigt nur den aktiven Tab; beim Tab-Wechsel wird dieser
// hier also abgebaut. Scroll-Position und Cursor je Text überleben das hier,
// für die Dauer der Sitzung (am Entwurf hängend, der einen Text identifiziert).
type ViewState = { readScroll?: number; scrollAnchor?: number; selection?: Selection };
const viewState = new WeakMap<EditorDraft, ViewState>();

const TEXT = {
  beats: { none: "editor.noBeats", hint: "editor.beatsHint", search: "editor.searchBeats", placeholder: "editor.beatsPlaceholder" },
  notes: { none: "editor.noNotes", hint: "editor.notesHint", search: "editor.searchNotes", placeholder: "editor.notesPlaceholder" },
} as const;

export default function SceneFieldTab({ field, draft, frontmatterLines }: { field: Exclude<SideText, "remarks">; draft: EditorDraft; frontmatterLines: number }) {
  const { t } = useTranslation();
  const text = TEXT[field];
  const [snapshot, setSnapshot] = useState(() => draft.snapshot());
  const [editing, setEditing] = useState(false);
  const editorRef = useRef<CodeMirrorEditorHandle>(null);
  const readRef = useRef<HTMLDivElement>(null);
  const [remembered] = useState(() => {
    if (!viewState.has(draft)) viewState.set(draft, {});
    return viewState.get(draft)!;
  });

  useEffect(() => {
    const update = () => setSnapshot(draft.snapshot());
    const unsubscribe = draft.subscribe(update);
    update();
    return unsubscribe;
  }, [draft]);

  useLayoutEffect(() => {
    if (!editing && readRef.current) readRef.current.scrollTop = remembered.readScroll ?? 0;
  }, [editing, remembered]);

  function toggleEditing() {
    if (editing) void draft.flush();
    setEditing(!editing);
  }

  const lead = hiddenLead(snapshot.body);
  const value = snapshot.body.slice(lead.length);
  const readText = field === "beats" && !hasBeats(value) ? "" : value;

  return (
    <div className="flex-1 min-h-0 flex flex-col p-3 gap-1.5">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-[11px] text-ink-faint">{t(text.hint)}</span>
        <div className="flex items-center gap-2 shrink-0">
          {editing && (
            <button
              onClick={() => editorRef.current?.openSearch()}
              title={t("markdownEditor.searchTip")}
              aria-label={t(text.search)}
              className="text-ink-faint hover:text-ink-secondary p-0.5 rounded"
            >
              <Search size={12} />
            </button>
          )}
          <button
            onClick={toggleEditing}
            title={t(editing ? "markdownEditor.preview" : "markdownEditor.edit")}
            aria-label={t(editing ? "markdownEditor.preview" : "markdownEditor.edit")}
            className="text-ink-faint hover:text-ink-secondary p-0.5 rounded"
          >
            {editing ? <Eye size={12} /> : <Pencil size={12} />}
          </button>
        </div>
      </div>
      {!editing ? (
        <div
          ref={readRef}
          onScroll={(e) => { remembered.readScroll = e.currentTarget.scrollTop; }}
          className="flex-1 min-h-0 overflow-y-auto px-0.5 pt-1"
        >
          <PanelMarkdown wide text={readText} empty={t(text.none)} />
        </div>
      ) : <div className="flex-1 min-h-0 border border-line rounded-md overflow-hidden">
        <CodeMirrorEditor
          ref={editorRef}
          value={value}
          onChange={(value) => draft.edit(lead + value)}
          autoFocus
          placeholder={t(text.placeholder)}
          className="h-full w-full text-sm"
          firstLineOffset={frontmatterLines + (lead ? 1 : 0)}
          initialScrollAnchor={remembered.scrollAnchor}
          onScrollAnchorChange={(pos) => { remembered.scrollAnchor = pos; }}
          initialSelection={remembered.selection}
          onSelectionChange={(selection) => { remembered.selection = selection; }}
        />
      </div>}
      {(editing || snapshot.status !== "saved") && <DraftFeedback draft={draft} snapshot={snapshot} showSaved />}
    </div>
  );
}
