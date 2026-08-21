/** CodeMirrorEditor — dünner Wrapper um CodeMirror 6, als Ersatz für die
 *  bisherigen `<textarea>`-Body-Editoren (EditorView, MarkdownEditor). Zeigt
 *  Zeilennummern an; das war mit einer reinen Textarea nicht sauber lösbar,
 *  da bei aktiviertem Zeilenumbruch eine "Zeile" mehrere Bildschirmzeilen
 *  belegen kann — CodeMirror löst das intern korrekt.
 *
 *  Kontrolliert wie eine Textarea (`value`/`onChange`), aber intern hält
 *  CodeMirror den Dokumentzustand selbst: `value` wird nur dann in den
 *  Editor zurückgeschrieben, wenn er vom aktuellen Editor-Inhalt abweicht
 *  (z.B. bei einem echten Entitätswechsel). Nach einem eigenen Tastendruck
 *  ist `value` bereits identisch zum Editor-Inhalt (der Parent übernimmt es
 *  1:1 aus onChange), es gibt also keinen Rücksync-Loop und keinen
 *  Cursor-Sprung bei jedem Tastendruck.
 */

import { useEffect, useRef } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, placeholder as placeholderExt } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
  // Scroll-Position beim Mount wiederherstellen bzw. bei jeder Änderung nach
  // außen melden — z.B. damit EditorView sie über einen Unmount hinweg retten
  // kann (Sidebar-Sprung weg vom Editor und zurück).
  initialScrollTop?: number;
  onScrollChange?: (top: number) => void;
}

export default function CodeMirrorEditor({
  value,
  onChange,
  placeholder,
  autoFocus,
  className,
  initialScrollTop,
  onScrollChange,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  // Ref statt Closure-Capture: die updateListener-/domEventHandlers-Extension
  // wird nur einmal beim Mount gebaut, soll aber immer die aktuellsten
  // Callbacks aufrufen.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onScrollChangeRef = useRef(onScrollChange);
  onScrollChangeRef.current = onScrollChange;

  useEffect(() => {
    if (!containerRef.current) return;
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.lineWrapping,
        ...(placeholder ? [placeholderExt(placeholder)] : []),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
        EditorView.domEventHandlers({
          scroll: (_event, view) => {
            onScrollChangeRef.current?.(view.scrollDOM.scrollTop);
          },
        }),
        EditorView.theme({
          "&": { height: "100%", fontSize: "0.875rem", backgroundColor: "var(--surface-0)" },
          "&.cm-focused": { outline: "none" },
          ".cm-scroller": { fontFamily: "inherit", lineHeight: "1.625", overflow: "auto" },
          ".cm-content": { padding: "1rem 1rem 1rem 0", caretColor: "var(--ink)", color: "var(--ink)" },
          ".cm-gutters": {
            backgroundColor: "var(--surface-0)",
            color: "var(--ink-faint)",
            border: "none",
            paddingLeft: "1rem",
          },
          ".cm-activeLineGutter": { backgroundColor: "transparent" },
          ".cm-placeholder": { color: "var(--ink-faint)" },
        }),
      ],
    });
    const view = new EditorView({ state, parent: containerRef.current });
    viewRef.current = view;
    if (initialScrollTop) view.scrollDOM.scrollTop = initialScrollTop;
    if (autoFocus) view.focus();
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Extensions (insb. placeholder) sind nur beim Mount relevant; ein
    // Wechsel des Inhalts läuft über den separaten Sync-Effect unten, nicht
    // über einen Neuaufbau des Views (würde Cursor/Scroll-Position killen).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Externe Änderungen (z.B. Entitätswechsel) in den Editor übernehmen.
  // Löst NICHT bei jedem eigenen Tastendruck aus, siehe Kommentar oben.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  return <div ref={containerRef} className={className} />;
}
