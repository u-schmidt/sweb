import type { LocalSearchState } from "../lib/textSearch";
import { useTranslation } from "react-i18next";
/** The writing surface of a scene: its text, and nothing else. Beats and Notizen
 * are working material and live beside it as side panel tabs (SceneFieldTab). */

import type { ReactNode, RefObject } from "react";
import { Eye, EyeOff, Plus, RotateCcw } from "lucide-react";
import type { BeatConfig } from "../lib/beatLines";
import type { Remark } from "../lib/remarks";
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
  beats?: BeatConfig;
  onInsertBeat?: () => void;
  onToggleBeats?: () => void;
  // Marks what is being read aloud of this scene.
  sceneId?: string;
  remarks?: readonly Remark[];
  // A further action, first in the row.
  children?: ReactNode;
}

const ACTION = "inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-ink-faint hover:text-ink-secondary";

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
  beats,
  onInsertBeat,
  onToggleBeats,
  sceneId,
  remarks,
  children,
}: Props) {
  const { t } = useTranslation();
  return (
    <div className="h-full w-full flex flex-col">
      <div className="flex items-center justify-between gap-2 px-0.5 mb-1.5">
        <h3 className="text-xs text-ink-muted uppercase tracking-wide">{t("editor.prose")}</h3>
        <div className="flex flex-wrap justify-end gap-x-3">
          {children}
          {onInsertBeat && (
            <button onClick={onInsertBeat} title={t("editor.insertBeatTip")} className={ACTION}>
              <Plus size={11} /> {t("editor.insertBeat")}
            </button>
          )}
          {onToggleBeats && value.includes("%%") && (
            <button onClick={onToggleBeats} className={ACTION}>
              {beats?.hidden ? <Eye size={11} /> : <EyeOff size={11} />} {t(beats?.hidden ? "editor.showBeats" : "editor.hideBeats")}
            </button>
          )}
          {onRewrite && value.trim() && (
            <button onClick={onRewrite} title={t("editor.rewriteTip")} className={ACTION}>
              <RotateCcw size={11} /> {t("editor.rewrite")}
            </button>
          )}
        </div>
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
          beats={beats}
          readingScene={sceneId}
          remarks={remarks}
        />
      </div>
    </div>
  );
}
