import type { LocalSearchState } from "../lib/textSearch";
import { useTranslation } from "react-i18next";
/** Structured scene fields project the shared body draft. Each input reports only
 * its own field; the parent applies it to the latest draft, so edits from another
 * surface cannot be replaced by stale sibling fields. Local state only controls
 * which sections are expanded.
 *
 * The prose gets the page. Beats are reference material while writing:
 * closed by default as a one-line header, and given real room when opened.
 * The open/closed choice is a preference and carries over between scenes.
 * Notizen live beside the prose as a side panel tab (SceneNotesTab). */

import { useRef, useState, type RefObject } from "react";
import { ChevronDown, ChevronRight, RotateCcw, Search } from "lucide-react";
import CodeMirrorEditor, { type CodeMirrorEditorHandle, type Selection } from "./CodeMirrorEditor";
import { sceneVersionLineOffsets, type SceneVersionField, type SceneVersionParts, type SceneVersionLineOffsets } from "../lib/sceneVersion";

interface Props {
  initialParts: SceneVersionParts;
  // Changes when the draft is replaced wholesale; the fields are controlled, so nothing local needs reseeding.
  resetKey: number;
  onFieldChange: (field: SceneVersionField, value: string) => void;
  initialScrollAnchor?: number;
  onScrollAnchorChange?: (pos: number) => void;
  localSearch?: LocalSearchState;
  beatsSearchRef?: RefObject<CodeMirrorEditorHandle>;
  proseSearchRef?: RefObject<CodeMirrorEditorHandle>;
  onSearchFieldFocus?: (field: "beats" | "prose") => void;
  initialSelection?: Selection;
  onSelectionChange?: (selection: Selection) => void;
  // Anzahl der Frontmatter-Zeilen vor diesem Body in der echten Datei — s.
  // CodeMirrorEditor firstLineOffset. Wird zu den lokal berechneten
  // Beats/Ausformulierung/Notizen-Offsets addiert.
  frontmatterLines?: number;
  lineOffsets?: SceneVersionLineOffsets;
  // Kopiert den Text als alte Fassung in die Notizen und zeigt sie daneben.
  onRewrite?: () => void;
  // Teilen an einer Trennlinie der Ausformulierung (siehe EditorView).
  onSplitMarker?: (index: number, wordsAfter: number, prose: string) => void;
}

const BOX_CLASS = "border border-line rounded-md overflow-hidden";

// Kopfzeile eines Abschnitts. Mit `onToggle` klappt sie den Abschnitt auf und
// zu; das Suchen-Icon (öffnet CodeMirrors eingebaute Suche in genau dieser
// Box) gibt es nur, solange die Box sichtbar ist.
function FieldHeader({ label, meta, open = true, onToggle, onSearch, actions }: {
  label: string; meta?: string; open?: boolean; onToggle?: () => void; onSearch: () => void; actions?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const title = (
    <>
      <h3 className="text-xs text-ink-muted uppercase tracking-wide">{label}</h3>
      {meta && <span className="text-[11px] text-ink-faint">{meta}</span>}
    </>
  );
  return (
    <div className={`flex items-center justify-between px-0.5 ${open ? "mb-1.5" : ""}`}>
      {onToggle ? (
        <button onClick={onToggle} aria-expanded={open} className="flex items-center gap-1.5 cursor-pointer text-ink-muted hover:text-ink-secondary">
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          {title}
        </button>
      ) : <div className="flex items-center gap-1.5">{title}</div>}
      {open && (
        <div className="flex items-center gap-2">
        {actions}
        <button
          onClick={onSearch}
          title={t("markdownEditor.searchTip")}
          aria-label={t("editor.findInField", { label })}
          className="text-ink-faint hover:text-ink-secondary p-0.5 rounded"
        >
          <Search size={12} />
        </button>
        </div>
      )}
    </div>
  );
}

function usePersistedOpen(key: string, initiallyOpen = false): [boolean, () => void] {
  const storage = typeof window === "undefined" ? undefined : window.localStorage;
  const [open, setOpen] = useState(() => initiallyOpen || storage?.getItem(key) === "1");
  return [open, () => setOpen((prev) => { storage?.setItem(key, prev ? "0" : "1"); return !prev; })];
}

export default function SceneVersionFields({
  initialParts,
  onFieldChange,
  initialScrollAnchor,
  onScrollAnchorChange,
  localSearch,
  beatsSearchRef,
  proseSearchRef,
  onSearchFieldFocus,
  initialSelection,
  onSelectionChange,
  frontmatterLines = 0,
  lineOffsets,
  onRewrite,
  onSplitMarker,
}: Props) {
  const { t, i18n } = useTranslation();
  const parts = initialParts;
  const [beatsOpen, toggleBeats] = usePersistedOpen("sweb.editorBeatsOpen", localSearch?.field === "beats");
  const fallbackBeatsRef = useRef<CodeMirrorEditorHandle>(null);
  const fallbackProseRef = useRef<CodeMirrorEditorHandle>(null);
  const beatsRef = beatsSearchRef ?? fallbackBeatsRef;
  const proseRef = proseSearchRef ?? fallbackProseRef;
  const beatCount = parts.beats.split("\n").filter((line) => /^\s*(?:\d+\.|[-*])\s+\S/.test(line)).length;

  // Live neu berechnet: Tippen in der Beats-Box
  // verschiebt die realen Zeilennummern der Ausformulierung-/Notizen-Box.
  const offsets = lineOffsets ?? sceneVersionLineOffsets(parts);

  return (
    <div className="h-full w-full flex flex-col gap-3 overflow-y-auto">
      <div className="shrink-0">
        <FieldHeader label={t("editor.beats")} meta={beatCount > 0 ? beatCount.toLocaleString(i18n.resolvedLanguage) : t("editor.empty")} open={beatsOpen} onToggle={toggleBeats} onSearch={() => beatsRef.current?.openSearch()} />
        {beatsOpen && (
          <div className={`${BOX_CLASS} h-[32vh] min-h-40`} onFocusCapture={() => onSearchFieldFocus?.("beats")}>
            <CodeMirrorEditor
              ref={beatsRef}
              value={parts.beats}
              localSearch={localSearch?.field === "beats" ? localSearch : undefined}
              onChange={(v) => onFieldChange("beats", v)}
              placeholder={"1. ..."}
              className="h-full w-full text-sm"
              firstLineOffset={frontmatterLines + offsets.beats}
            />
          </div>
        )}
      </div>

      {/* Ausformulierung — der eigentliche Prosa-Text, bekommt den Platz und
          den Autofokus — hier wird tatsächlich geschrieben. Einzige Box mit
          Scroll-/Cursor-Persistenz (siehe EditorView). */}
      <div className="flex-1 min-h-48 flex flex-col">
        <FieldHeader
          label={t("editor.prose")}
          onSearch={() => proseRef.current?.openSearch()}
          actions={onRewrite && parts.prose.trim() ? (
            <button
              onClick={onRewrite}
              title={t("editor.rewriteTip")}
              className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-ink-faint hover:text-ink-secondary"
            >
              <RotateCcw size={11} /> {t("editor.rewrite")}
            </button>
          ) : undefined}
        />
        <div className={`${BOX_CLASS} flex-1 min-h-0`} onFocusCapture={() => onSearchFieldFocus?.("prose")}>
          <CodeMirrorEditor
            ref={proseRef}
            value={parts.prose}
            onChange={(v) => onFieldChange("prose", v)}
            autoFocus={localSearch?.field !== "beats"}
            className="h-full w-full"
            initialScrollAnchor={initialScrollAnchor}
            onScrollAnchorChange={onScrollAnchorChange}
            localSearch={localSearch?.field !== "beats" ? localSearch : undefined}
            initialSelection={initialSelection}
            onSelectionChange={onSelectionChange}
            firstLineOffset={frontmatterLines + offsets.prose}
            onSplitMarker={onSplitMarker}
          />
        </div>
      </div>

    </div>
  );
}
