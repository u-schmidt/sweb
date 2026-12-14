import type { LocalSearchState } from "../lib/textSearch";
import { useTranslation } from "react-i18next";
/** The writing surface of a scene: its text, and nothing else. Beats and Notizen
 * are working material and live beside it as side panel tabs (SceneFieldTab). */

import type { RefObject } from "react";
import { RotateCcw } from "lucide-react";
import CodeMirrorEditor, { type CodeMirrorEditorHandle, type Selection } from "./CodeMirrorEditor";

interface Props {
  value: string;
  onChange: (value: string) => void;
  initialScrollAnchor?: number;
  onScrollAnchorChange?: (pos: number) => void;
  localSearch?: LocalSearchState;
  editorRef?: RefObject<CodeMirrorEditorHandle>;
  onSearchOpenChange?: (open: boolean) => void;
  initialSelection?: Selection;
  onSelectionChange?: (selection: Selection) => void;
  // Zeilen der echten Datei vor dem Text — s. CodeMirrorEditor firstLineOffset.
  firstLineOffset?: number;
  // Kopiert den Text als alte Fassung in die Notizen und zeigt sie daneben.
  onRewrite?: () => void;
  // Teilen an einer Trennlinie des Texts (siehe EditorView).
  onSplitMarker?: (index: number, wordsAfter: number, text: string) => void;
}

export default function SceneTextEditor({
  value,
  onChange,
  initialScrollAnchor,
  onScrollAnchorChange,
  localSearch,
  editorRef,
  onSearchOpenChange,
  initialSelection,
  onSelectionChange,
  firstLineOffset,
  onRewrite,
  onSplitMarker,
}: Props) {
  const { t } = useTranslation();
  return (
    <div className="h-full w-full flex flex-col">
      <div className="flex items-center justify-between gap-2 px-0.5 mb-1.5">
        <h3 className="text-xs text-ink-muted uppercase tracking-wide">{t("editor.prose")}</h3>
        {onRewrite && value.trim() && (
          <button
            onClick={onRewrite}
            title={t("editor.rewriteTip")}
            className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-ink-faint hover:text-ink-secondary"
          >
            <RotateCcw size={11} /> {t("editor.rewrite")}
          </button>
        )}
      </div>
      <div className="flex-1 min-h-0 border border-line rounded-md overflow-hidden">
        <CodeMirrorEditor
          ref={editorRef}
          value={value}
          onChange={onChange}
          autoFocus
          className="h-full w-full"
          initialScrollAnchor={initialScrollAnchor}
          onScrollAnchorChange={onScrollAnchorChange}
          localSearch={localSearch}
          onSearchOpenChange={onSearchOpenChange}
          initialSelection={initialSelection}
          onSelectionChange={onSelectionChange}
          firstLineOffset={firstLineOffset}
          onSplitMarker={onSplitMarker}
        />
      </div>
    </div>
  );
}
