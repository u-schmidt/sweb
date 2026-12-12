import { useTranslation } from "react-i18next";
/** Beats oder Notizen einer Szene als Tab der Seitenleiste, neben der Prosa.
 *  Beides ist Arbeitsmaterial: Beats der Plan, Notizen die Ablage für
 *  herausgenommene Passagen und alte Fassungen. Man holt es dazu, wenn man es
 *  braucht, und sieht es dann gleichzeitig mit dem Text.
 *
 *  Liest und schreibt denselben Entwurf wie der Editor (EditorDraft), nur
 *  den eigenen Abschnitt; der Rest des Bodys bleibt unverändert. Abonniert
 *  den Entwurf selbst, damit der Tab-Eintrag stabil bleiben kann und nicht
 *  bei jedem Tastendruck neu veröffentlicht wird. */

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { EditorDraft } from "../lib/draftStore";
import { editableSceneVersionLineOffsets, editableSceneVersionParts, replaceSceneVersionField } from "../lib/sceneVersion";
import CodeMirrorEditor, { type CodeMirrorEditorHandle, type Selection } from "./CodeMirrorEditor";

// Die Seitenleiste zeigt nur den aktiven Tab; beim Tab-Wechsel wird dieser
// hier also abgebaut. Scroll-Position und Cursor je Szene und Abschnitt überleben das hier,
// für die Dauer der Sitzung (am Entwurf hängend, der eine Szene identifiziert).
type ViewState = { scrollAnchor?: number; selection?: Selection };
const viewState = new WeakMap<EditorDraft, { beats: ViewState; notes: ViewState }>();

const TEXT = {
  beats: { none: "editor.noBeats", hint: "editor.beatsHint", search: "editor.searchBeats", placeholder: "editor.beatsPlaceholder" },
  notes: { none: "editor.noNotes", hint: "editor.notesHint", search: "editor.searchNotes", placeholder: "editor.notesPlaceholder" },
} as const;

export default function SceneFieldTab({ field, draft, frontmatterLines }: { field: "beats" | "notes"; draft: EditorDraft; frontmatterLines: number }) {
  const { t } = useTranslation();
  const text = TEXT[field];
  const [body, setBody] = useState(() => draft.snapshot().body);
  const editorRef = useRef<CodeMirrorEditorHandle>(null);
  const [remembered] = useState(() => {
    if (!viewState.has(draft)) viewState.set(draft, { beats: {}, notes: {} });
    return viewState.get(draft)![field];
  });

  useEffect(() => {
    const update = () => setBody(draft.snapshot().body);
    const unsubscribe = draft.subscribe(update);
    update();
    return unsubscribe;
  }, [draft]);

  const parts = editableSceneVersionParts(body);
  if (!parts) return <p className="p-4 text-xs text-ink-muted">{t(text.none)}</p>;
  const offsets = editableSceneVersionLineOffsets(body);

  return (
    <div className="flex-1 min-h-0 flex flex-col p-3 gap-1.5">
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[11px] text-ink-faint">{t(text.hint)}</span>
        <button
          onClick={() => editorRef.current?.openSearch()}
          title={t("markdownEditor.searchTip")}
          aria-label={t(text.search)}
          className="text-ink-faint hover:text-ink-secondary p-0.5 rounded"
        >
          <Search size={12} />
        </button>
      </div>
      <div className="flex-1 min-h-0 border border-line rounded-md overflow-hidden">
        <CodeMirrorEditor
          ref={editorRef}
          value={parts[field]}
          onChange={(value) => {
            const next = replaceSceneVersionField(draft.snapshot().body, field, value);
            if (next !== null) draft.edit(next);
          }}
          placeholder={t(text.placeholder)}
          className="h-full w-full text-sm"
          firstLineOffset={frontmatterLines + (offsets?.[field] ?? 0)}
          initialScrollAnchor={remembered.scrollAnchor}
          onScrollAnchorChange={(pos) => { remembered.scrollAnchor = pos; }}
          initialSelection={remembered.selection}
          onSelectionChange={(selection) => { remembered.selection = selection; }}
        />
      </div>
    </div>
  );
}
