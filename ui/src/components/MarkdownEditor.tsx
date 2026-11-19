import { useTranslation } from "react-i18next";
/** MarkdownEditor — Vollbild-Modal zum Bearbeiten von langem Markdown-Inhalt.
 *
 *  Autosave, Obsidian-Stil: kein Speichern/Abbrechen-Unterschied — Änderungen
 *  werden nach einer kurzen Schreibpause automatisch gespeichert (wie bei den
 *  Markdown-Dateien selbst, die Sweb erzeugt: sie sind auch außerhalb von
 *  Sweb, z.B. in Obsidian, editierbar, wo es ebenfalls kein "Abbrechen" gibt).
 *  Schließen (X / Escape) speichert sofort ausstehende Änderungen, statt sie
 *  zu verwerfen. */

import { useRef, useState } from "react";
import { Eye, Pencil, Search, X } from "lucide-react";
import { renderMarkdown } from "../lib/markdown";
import { useEscapeKey } from "../hooks/useEscapeKey";
import CodeMirrorEditor, { type CodeMirrorEditorHandle } from "./CodeMirrorEditor";

import { useEntityDraft } from "../hooks/useEntityDraft";
import { editorDraftKey } from "../lib/editorDraft";
import DraftFeedback from "./shared/DraftFeedback";
import type { Entity } from "../types";

interface Props {
  title: string;          // z.B. Charaktername
  initialBody: string;
  entity: Entity | null;
  entityKey: string;
  storyPath: string;
  revision: string | null;
  onReload: () => Promise<void>;
  onClose: () => void;
}

export default function MarkdownEditor(props: Props) {
  return <BoundMarkdownEditor key={editorDraftKey(props.storyPath, props.entityKey)} {...props} />;
}

function BoundMarkdownEditor({ title, initialBody, entity, entityKey, storyPath, revision, onReload, onClose }: Props) {
  const { t } = useTranslation();
  const { draft, snapshot } = useEntityDraft({ storyPath, entityKey, entity, body: initialBody, revision, onReload });
  const body = snapshot.body;
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const editorRef = useRef<CodeMirrorEditorHandle>(null);
  function handleChange(value: string) { draft.edit(value); }
  function requestClose() { void draft.flush().then(onClose); }

  useEscapeKey(requestClose);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onClick={requestClose}>
      <div
        className="w-[80vw] max-w-3xl h-[80vh] flex flex-col border border-line-strong bg-surface-1 rounded-lg shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-line gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-ink truncate">{title}</h2>
            <span className="text-[11px] text-ink-muted">{t(snapshot.status === "saved" ? "draft.saved" : "markdownEditor.draftKept")}</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {mode === "edit" && (
              <button
                onClick={() => editorRef.current?.openSearch()}
                title={t("markdownEditor.searchTip")}
                aria-label={t("nav.search")}
                className="w-7 h-7 rounded inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-2"
              >
                <Search size={14} />
              </button>
            )}
            <div className="flex items-center border border-line-strong rounded overflow-hidden mr-1">
              <button
                onClick={() => setMode("edit")}
                title={t("markdownEditor.edit")}
                className={`px-2 py-1 text-xs inline-flex items-center gap-1 ${
                  mode === "edit" ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary"
                }`}
              >
                <Pencil size={11} /> {t("markdownEditor.edit")}
              </button>
              <button
                onClick={() => setMode("preview")}
                title={t("markdownEditor.preview")}
                className={`px-2 py-1 text-xs inline-flex items-center gap-1 ${
                  mode === "preview" ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary"
                }`}
              >
                <Eye size={11} /> {t("markdownEditor.preview")}
              </button>
            </div>
            <button onClick={requestClose} aria-label={t("app.close")} className="text-ink-muted hover:text-ink">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Inhalt: Textarea oder Vorschau */}
        {mode === "edit" ? (
          <CodeMirrorEditor
            ref={editorRef}
            value={body}
            onChange={handleChange}
            autoFocus
            className="flex-1 w-full min-h-0 font-mono"
            placeholder={t("markdownEditor.placeholder")}
          />
        ) : (
          <div className="flex-1 w-full overflow-auto bg-surface-0 p-4 text-sm text-ink-secondary">
            {body.trim() ? renderMarkdown(body) : (
              <p className="text-ink-faint">{t("markdownEditor.emptyPreview")}</p>
            )}
          </div>
        )}

        <div className="px-4 pb-2"><DraftFeedback draft={draft} snapshot={snapshot} showSaved /></div>
      </div>
    </div>
  );
}
