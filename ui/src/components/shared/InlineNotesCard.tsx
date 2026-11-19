import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Eye, Pencil } from "lucide-react";
import { useEntityDraft } from "../../hooks/useEntityDraft";
import { editableSceneVersionParts, extractNotes } from "../../lib/sceneVersion";
import { renderMarkdown } from "../../lib/markdown";
import type { Entity } from "../../types";
import CodeMirrorEditor from "../CodeMirrorEditor";
import DraftFeedback from "./DraftFeedback";

export default function InlineNotesCard({ entity, entityKey, body, revision, storyPath, onReload, sceneVersion = false }: {
  entity: Entity | null; entityKey: string; body: string; revision: string | null; storyPath: string;
  onReload: () => Promise<void>; sceneVersion?: boolean;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const { draft, snapshot, editField } = useEntityDraft({ storyPath, entityKey, entity, body, revision, onReload });
  const parts = sceneVersion ? editableSceneVersionParts(snapshot.body) : null;
  const canEdit = !!entity && (!sceneVersion || !!parts);
  const text = sceneVersion ? parts?.notes ?? extractNotes(snapshot.body) : snapshot.body;
  return (
    <div className="flex-1 min-h-0 flex flex-col p-2.5">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[10px] uppercase tracking-wide text-ink-faint">{t("editor.notes")}</span>
        {canEdit && (
          <button onClick={() => { if (editing) void draft.flush(); setEditing(!editing); }} title={t(editing ? "markdownEditor.preview" : "markdownEditor.edit")} className="text-ink-faint hover:text-ink-muted p-0.5">
            {editing ? <Eye size={12} /> : <Pencil size={12} />}
          </button>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-auto">
        {editing && canEdit ? (
          <CodeMirrorEditor compact value={text} onChange={value => sceneVersion ? editField("notes", value) : draft.edit(value)} autoFocus className="h-full w-full text-xs" />
        ) : text.trim() ? (
          <div className="text-xs text-ink-secondary leading-relaxed">{renderMarkdown(text)}</div>
        ) : !entity ? (
          <p className="text-xs text-ink-faint">{t("inlineNotes.noVersion")}</p>
        ) : canEdit ? (
          <p className="text-xs text-ink-faint italic">{t("inlineNotes.none")}</p>
        ) : (
          <p className="text-xs text-ink-faint italic">{t("inlineNotes.unsupported")}</p>
        )}
      </div>
      <DraftFeedback draft={draft} snapshot={snapshot} showSaved={editing} />
    </div>
  );
}
