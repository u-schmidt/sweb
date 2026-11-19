import { useTranslation } from "react-i18next";
/** Notizen einer Szene als Tab der Seitenleiste, neben der Prosa statt
 *  darunter. Notizen dienen beim Schreiben als Ablage und Zwischenablage
 *  (herausgenommene Passagen, alte Fassungen) — dafür muss man sie
 *  gleichzeitig mit dem Text sehen können.
 *
 *  Liest und schreibt denselben Entwurf wie der Editor (EditorDraft), nur
 *  den Notizen-Abschnitt; der Rest des Bodys bleibt unverändert. Abonniert
 *  den Entwurf selbst, damit der Tab-Eintrag stabil bleiben kann und nicht
 *  bei jedem Tastendruck neu veröffentlicht wird. */

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { EditorDraft } from "../lib/draftStore";
import { editableSceneVersionLineOffsets, editableSceneVersionParts, replaceSceneVersionField } from "../lib/sceneVersion";
import CodeMirrorEditor, { type CodeMirrorEditorHandle, type Selection } from "./CodeMirrorEditor";

// Die Seitenleiste zeigt nur den aktiven Tab; beim Tab-Wechsel wird dieser
// hier also abgebaut. Scroll-Position und Cursor je Szene überleben das hier,
// für die Dauer der Sitzung (am Entwurf hängend, der eine Szene identifiziert).
const viewState = new WeakMap<EditorDraft, { scrollAnchor?: number; selection?: Selection }>();

export default function SceneNotesTab({ draft, frontmatterLines }: { draft: EditorDraft; frontmatterLines: number }) {
  const { t } = useTranslation();
  const [body, setBody] = useState(() => draft.snapshot().body);
  const editorRef = useRef<CodeMirrorEditorHandle>(null);
  const [remembered] = useState(() => {
    if (!viewState.has(draft)) viewState.set(draft, {});
    return viewState.get(draft)!;
  });

  useEffect(() => {
    const update = () => setBody(draft.snapshot().body);
    const unsubscribe = draft.subscribe(update);
    update();
    return unsubscribe;
  }, [draft]);

  const parts = editableSceneVersionParts(body);
  if (!parts) return <p className="p-4 text-xs text-ink-muted">{t("editor.noNotes")}</p>;
  const offsets = editableSceneVersionLineOffsets(body);

  return (
    <div className="flex-1 min-h-0 flex flex-col p-3 gap-1.5">
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[11px] text-ink-faint">{t("editor.notesHint")}</span>
        <button
          onClick={() => editorRef.current?.openSearch()}
          title={t("markdownEditor.searchTip")}
          aria-label={t("editor.searchNotes")}
          className="text-ink-faint hover:text-ink-secondary p-0.5 rounded"
        >
          <Search size={12} />
        </button>
      </div>
      <div className="flex-1 min-h-0 border border-line rounded-md overflow-hidden">
        <CodeMirrorEditor
          ref={editorRef}
          value={parts.notes}
          onChange={(value) => {
            const next = replaceSceneVersionField(draft.snapshot().body, "notes", value);
            if (next !== null) draft.edit(next);
          }}
          placeholder={t("editor.notesPlaceholder")}
          className="h-full w-full font-mono text-sm"
          firstLineOffset={frontmatterLines + (offsets?.notes ?? 0)}
          initialScrollAnchor={remembered.scrollAnchor}
          onScrollAnchorChange={(pos) => { remembered.scrollAnchor = pos; }}
          initialSelection={remembered.selection}
          onSelectionChange={(selection) => { remembered.selection = selection; }}
        />
      </div>
    </div>
  );
}
