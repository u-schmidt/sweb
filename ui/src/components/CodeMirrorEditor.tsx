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
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, placeholder as placeholderExt, scrollPastEnd } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";

export interface Selection {
  anchor: number;
  head: number;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
  // Keine Zeilennummern, kleinere Innenabstände — für sehr enge Editier-
  // Flächen (z.B. SceneContextRail), wo eine Gutter-Spalte für 2-3 Sätze
  // Beschreibungstext nur Platz frisst, ohne einen Vorteil zu bringen.
  compact?: boolean;
  // Wächst mit dem Inhalt statt eine feste/vererbte Höhe mit eigenem
  // Innen-Scrollbalken zu füllen — für Stellen, die click-to-edit direkt in
  // einem Lesefluss anbieten (z.B. ManuscriptSceneCard), wo ein abrupter
  // Sprung in eine kleine Scrollbox beim Editieren den Lesefluss bricht.
  // Alle anderen Stellen nutzen weiterhin eine feste/vererbte Höhe (className
  // mit h-full o.ä.) und bleiben unverändert.
  autoHeight?: boolean;
  // Scroll-Position beim Mount wiederherstellen bzw. bei jeder Änderung nach
  // außen melden — z.B. damit EditorView sie über einen Unmount hinweg retten
  // kann (Sidebar-Sprung weg vom Editor und zurück).
  initialScrollTop?: number;
  onScrollChange?: (top: number) => void;
  // Cursor/Auswahl analog zur Scroll-Position — anders als scrollTop ein
  // reiner Dokument-Offset, den CodeMirror synchron beim Erzeugen des
  // EditorState übernimmt (kein Lauf-Zeit-/Layout-Wettlauf wie beim Scroll,
  // siehe Kommentar unten).
  initialSelection?: Selection;
  onSelectionChange?: (selection: Selection) => void;
  // Verschiebt die angezeigten Zeilennummern um diesen Betrag (Default 0) —
  // z.B. Anzahl der Frontmatter-/vorangehenden Beats-Zeilen, die dieser
  // Editor selbst nicht zeigt. Damit stimmt die Zeilennummer, über die
  // Nutzer und KI-Agent sprechen, mit der echten Datei überein statt immer
  // bei 1 zu beginnen (der Agent liest die rohe Datei, nicht diesen
  // extrahierten Ausschnitt).
  firstLineOffset?: number;
}

export default function CodeMirrorEditor({
  value,
  onChange,
  placeholder,
  autoFocus,
  className,
  compact = false,
  autoHeight = false,
  initialScrollTop,
  onScrollChange,
  initialSelection,
  onSelectionChange,
  firstLineOffset = 0,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  // Compartment für die Zeilennummern-Extension: firstLineOffset kann sich
  // ändern, ohne dass sich `value` ändert (z.B. Tippen in der Beats-Box
  // verschiebt die Zeilennummern der Ausformulierung-Box) — ein Compartment
  // erlaubt, formatNumber gezielt neu zu konfigurieren, statt den ganzen
  // Editor neu zu erzeugen (würde Cursor/Scroll killen).
  const lineNumberCompartmentRef = useRef<Compartment | null>(null);
  // Ref statt Closure-Capture: die updateListener-/domEventHandlers-Extension
  // wird nur einmal beim Mount gebaut, soll aber immer die aktuellsten
  // Callbacks aufrufen.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onScrollChangeRef = useRef(onScrollChange);
  onScrollChangeRef.current = onScrollChange;
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;

  useEffect(() => {
    if (!containerRef.current) return;
    // Clamp gegen Doc-Länge: eine gespeicherte Selektion kann durch
    // zwischenzeitliche Änderungen (Autosave-Reload, externe Bearbeitung)
    // außerhalb des aktuellen Inhalts liegen — CodeMirror wirft sonst.
    const clampedSelection = initialSelection
      ? {
          anchor: Math.min(initialSelection.anchor, value.length),
          head: Math.min(initialSelection.head, value.length),
        }
      : undefined;
    const lineNumberCompartment = new Compartment();
    lineNumberCompartmentRef.current = lineNumberCompartment;
    const state = EditorState.create({
      doc: value,
      selection: clampedSelection,
      extensions: [
        ...(compact
          ? []
          : [lineNumberCompartment.of(lineNumbers({ formatNumber: (n) => String(n + firstLineOffset) }))]),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.lineWrapping,
        // Erlaubt, über das Dateiende hinaus zu scrollen (wie VS Codes
        // "editor.scrollBeyondLastLine") -- ohne das lag der letzte Absatz
        // beim Weiterschreiben immer ganz unten am Fensterrand. Ergibt bei
        // autoHeight keinen Sinn (es gibt keinen festen Viewport, über dessen
        // Ende hinaus man scrollen könnte) und würde dort nur unten
        // zusätzlichen Leerraum in Höhe des aktuellen Inhalts anhängen.
        ...(autoHeight ? [] : [scrollPastEnd()]),
        ...(placeholder ? [placeholderExt(placeholder)] : []),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
          if (update.selectionSet) {
            const { anchor, head } = update.state.selection.main;
            onSelectionChangeRef.current?.({ anchor, head });
          }
        }),
        EditorView.domEventHandlers({
          scroll: (_event, view) => {
            onScrollChangeRef.current?.(view.scrollDOM.scrollTop);
          },
        }),
        EditorView.theme({
          "&": {
            height: autoHeight ? "auto" : "100%",
            fontSize: "0.875rem",
            backgroundColor: "var(--surface-0)",
          },
          "&.cm-focused": { outline: "none" },
          ".cm-scroller": {
            fontFamily: "inherit",
            lineHeight: "1.625",
            overflow: autoHeight ? "visible" : "auto",
          },
          ".cm-content": compact
            ? { padding: "0.5rem", caretColor: "var(--ink)", color: "var(--ink)" }
            : { padding: "1rem 1rem 1rem 0", caretColor: "var(--ink)", color: "var(--ink)" },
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
    if (autoFocus) view.focus();
    // scrollTop erst NACH einem vollen Layout-/Measure-Durchlauf setzen: bei
    // langen, zeilenumbrechenden Dokumenten kennt CodeMirror direkt nach dem
    // Erzeugen die tatsächliche Gesamthöhe noch nicht (Zeilenhöhen werden
    // erst beim ersten Measure-Pass ermittelt) — eine synchrone Zuweisung
    // hier würde von diesem noch laufenden Layout überschrieben und auf
    // einer scheinbar zufälligen Position landen. Ein doppeltes rAF wartet
    // zuverlässig, bis der Browser mindestens einen Layout-Zyklus
    // abgeschlossen hat.
    if (initialScrollTop != null) {
      const targetView = view;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (viewRef.current === targetView) {
            targetView.scrollDOM.scrollTop = initialScrollTop;
          }
        });
      });
    }
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Extensions (insb. placeholder) sind nur beim Mount relevant; ein
    // Wechsel des Inhalts läuft über den separaten Sync-Effect unten, nicht
    // über einen Neuaufbau des Views (würde Cursor/Scroll-Position killen).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // firstLineOffset kann sich ändern, ohne dass dieser Editor selbst etwas
  // tippt (siehe Compartment-Kommentar oben) — per reconfigure neu anwenden,
  // sonst würde CodeMirror formatNumber erst beim nächsten eigenen
  // Tastendruck/Scroll neu aufrufen.
  useEffect(() => {
    const view = viewRef.current;
    const compartment = lineNumberCompartmentRef.current;
    if (!view || !compartment || compact) return;
    view.dispatch({
      effects: compartment.reconfigure(
        lineNumbers({ formatNumber: (n) => String(n + firstLineOffset) })
      ),
    });
  }, [firstLineOffset, compact]);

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
