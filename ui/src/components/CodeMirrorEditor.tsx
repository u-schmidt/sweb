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

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Compartment, EditorState, RangeSetBuilder } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, lineNumbers, placeholder as placeholderExt, scrollPastEnd, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { LocalSearchState } from "../lib/textSearch";
import { remarkMarks, showRemarks } from "../lib/remarkMarks";
import type { Remark } from "../lib/remarks";
import { beatLines, insertBeat, type BeatConfig } from "../lib/beatLines";
import { onShowRequest, takeShowRequest, usePlace } from "../lib/readAloud";
import { isReadingVisible, markReading, readingLine, scrollToReading } from "../lib/readingLine";
import { splitMarkers } from "../lib/sceneSplit";
import { useTranslation } from "react-i18next";
import { codeMirrorPhrases } from "../i18n/codeMirror";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { closeSearchPanel, getSearchQuery, openSearchPanel, search, searchKeymap, searchPanelOpen, setSearchQuery } from "@codemirror/search";

export interface Selection {
  anchor: number;
  head: number;
}

// Imperative Handle, über die ein umgebendes Toolbar-Icon die eingebaute
// Suche öffnen kann (Mod-f funktioniert nur, wenn der Editor bereits
// fokussiert ist — ein Klick auf einen externen Button ist das nicht).
export interface CodeMirrorEditorHandle {
  openSearch: () => void;
  // Closes the search bar and puts the cursor back into the text.
  closeSearch: () => void;
  getSearch: () => LocalSearchState | undefined;
  getSelection: () => Selection | undefined;
  insertBeat: () => void;
  // Puts the cursor on a line (0-based) and brings it to the top.
  showLine: (line: number) => void;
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
  // Lese-Position über Mounts hinweg erhalten (z.B. Tab-Wechsel in der
  // Seitenleiste, Sidebar-Sprung weg vom Editor und zurück). Gemerkt wird die
  // Textstelle am oberen Rand, nicht die Pixelhöhe: umbrochene Absätze
  // außerhalb des Bildes kennt CodeMirror nach dem Neuaufbau nur geschätzt,
  // eine Pixelhöhe landete dann einige Zeilen daneben.
  initialScrollAnchor?: number;
  onScrollAnchorChange?: (pos: number) => void;
  // Cursor/Auswahl: ein Dokument-Offset, den CodeMirror synchron beim
  // Erzeugen des EditorState übernimmt (anders als die Lese-Position, die
  // erst nach dem ersten Layout gesetzt werden kann, siehe unten).
  localSearch?: LocalSearchState;
  // Follows the search bar however it opens or closes (button, Mod-f, Escape, ×, unmount).
  onSearchOpenChange?: (open: boolean) => void;
  initialSelection?: Selection;
  onSelectionChange?: (selection: Selection) => void;
  // Verschiebt die angezeigten Zeilennummern um diesen Betrag (Default 0) —
  // z.B. Anzahl der Frontmatter-/vorangehenden Beats-Zeilen, die dieser
  // Editor selbst nicht zeigt. Damit stimmt die Zeilennummer, über die
  // Nutzer und KI-Agent sprechen, mit der echten Datei überein statt immer
  // bei 1 zu beginnen (der Agent liest die rohe Datei, nicht diesen
  // extrahierten Ausschnitt).
  firstLineOffset?: number;
  // Nur für die Ausformulierung: an jeder Trennlinie (`---`) ein Knopf, der
  // die Szene dort teilen lässt (siehe lib/sceneSplit). Beim Mount festgelegt.
  onSplitMarker?: (index: number, wordsAfter: number, prose: string) => void;
  // Only for a scene's text: shows the beats in it as lines of their own kind
  // (see lib/beatLines). Keep the object stable; a new one rebuilds them.
  beats?: BeatConfig;
  // The scene whose text this is: marks the paragraph being read aloud.
  readingScene?: string;
  // Only for a scene's text: what was marked in it on the tablet. Keep the list stable.
  remarks?: readonly Remark[];
}

const CodeMirrorEditor = forwardRef<CodeMirrorEditorHandle, Props>(function CodeMirrorEditor({
  value,
  onChange,
  placeholder,
  autoFocus,
  className,
  compact = false,
  autoHeight = false,
  initialScrollAnchor,
  onScrollAnchorChange,
  localSearch,
  onSearchOpenChange,
  initialSelection,
  onSelectionChange,
  firstLineOffset = 0,
  onSplitMarker,
  beats,
  readingScene,
  remarks,
}, ref) {
  const { t, i18n } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);

  useImperativeHandle(ref, () => ({
    openSearch: () => {
      if (viewRef.current) openSearchPanel(viewRef.current);
    },
    closeSearch: () => {
      const view = viewRef.current;
      if (!view || !searchPanelOpen(view.state)) return;
      closeSearchPanel(view);
      view.focus();
    },
    getSearch: () => {
      const state = viewRef.current?.state;
      if (!state || !searchPanelOpen(state)) return;
      const query = getSearchQuery(state);
      if (!query.search) return;
      const selection = state.selection.main;
      if (!query.valid || selection.empty) return { query };
      const cursor = query.getCursor(state);
      for (let occurrence = 0, match = cursor.next(); !match.done; occurrence++, match = cursor.next()) {
        if (match.value.from === selection.from && match.value.to === selection.to) return { query, occurrence };
        if (match.value.from > selection.from) break;
      }
      return { query };
    },
    getSelection: () => {
      const main = viewRef.current?.state.selection.main;
      return main && { anchor: main.anchor, head: main.head };
    },
    insertBeat: () => { if (viewRef.current) insertBeat(viewRef.current); },
    showLine: (line) => {
      const view = viewRef.current;
      if (!view) return;
      const at = view.state.doc.line(Math.min(line + 1, view.state.doc.lines)).from;
      view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 24 }) });
      view.focus();
    },
  }), []);
  const beatsCompartmentRef = useRef(new Compartment());
  const shownBeatsRef = useRef<BeatConfig>();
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
  const onScrollAnchorChangeRef = useRef(onScrollAnchorChange);
  onScrollAnchorChangeRef.current = onScrollAnchorChange;
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const onSearchOpenChangeRef = useRef(onSearchOpenChange);
  onSearchOpenChangeRef.current = onSearchOpenChange;
  const onSplitMarkerRef = useRef(onSplitMarker);
  onSplitMarkerRef.current = onSplitMarker;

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
    shownBeatsRef.current = beats;
    const state = EditorState.create({
      doc: value,
      selection: clampedSelection,
      extensions: [
        ...(compact
          ? []
          : [lineNumberCompartment.of(lineNumbers({ formatNumber: (n) => String(n + firstLineOffset) }))]),
        history(),
        // Findet/springt innerhalb dieses einen Editors (Mod-f öffnen, F3/
        // Shift-F3 bzw. Mod-g/Shift-Mod-g weiter/zurück, Escape schließt nur
        // die Suchleiste) — siehe useEscapeKey für den zugehörigen
        // defaultPrevented-Guard, der ein umgebendes Modal davon abhält, bei
        // genau diesem Escape mitzuschließen.
        EditorState.phrases.of(codeMirrorPhrases[i18n.resolvedLanguage ?? ""] ?? {}),
        search({ top: true }),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        EditorView.lineWrapping,
        // Erlaubt, über das Dateiende hinaus zu scrollen (wie VS Codes
        // "editor.scrollBeyondLastLine") -- ohne das lag der letzte Absatz
        // beim Weiterschreiben immer ganz unten am Fensterrand. Ergibt bei
        // autoHeight keinen Sinn (es gibt keinen festen Viewport, über dessen
        // Ende hinaus man scrollen könnte) und würde dort nur unten
        // zusätzlichen Leerraum in Höhe des aktuellen Inhalts anhängen.
        ...(autoHeight ? [] : [scrollPastEnd()]),
        ...(onSplitMarker ? [splitMarkerButtons(
          (index, words, prose) => onSplitMarkerRef.current?.(index, words, prose),
          (count) => t("editor.splitHere", {
            words: t("story.words", { count, formatted: count.toLocaleString(i18n.resolvedLanguage) }),
          }),
          t("editor.splitHereTip"),
        )] : []),
        beatsCompartmentRef.current.of(beats ? beatLines(beats) : []),
        readingLine,
        ...(remarks ? [remarkMarks] : []),
        ...(placeholder ? [placeholderExt(placeholder)] : []),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
          if (update.selectionSet) {
            const { anchor, head } = update.state.selection.main;
            onSelectionChangeRef.current?.({ anchor, head });
          }
          const searchOpen = searchPanelOpen(update.state);
          if (searchOpen !== searchPanelOpen(update.startState)) onSearchOpenChangeRef.current?.(searchOpen);
        }),
        EditorView.domEventHandlers({
          scroll: (_event, view) => {
            onScrollAnchorChangeRef.current?.(topAnchor(view));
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
            // The writing font from the settings (lib/editorFont.ts).
            fontFamily: "var(--editor-font, ui-monospace, monospace)",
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
          // Suchleiste (@codemirror/search) — ohne diese Regeln wäre sie
          // unstyled Browser-Default-Chrome statt im Look des restlichen Apps.
          ".cm-panels": { backgroundColor: "var(--surface-1)", color: "var(--ink)" },
          ".cm-panels-top": { borderBottom: "1px solid var(--line)" },
          // position:relative -- Anker für den absolut positionierten
          // Schließen-Button (siehe unten); flexWrap + die br-Regel darunter
          // erzwingen eine eigene Zeile für Ersetzen/Alle ersetzen, statt dass
          // sie bei schmalen Editoren direkt neben dem Schließen-Button landen
          // (war leicht ausversehen anklickbar statt "×").
          // Match CodeMirror’s panel selector so its default padding cannot
          // override the space reserved for the close button.
          ".cm-panel.cm-search": {
            position: "relative",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "0.375rem 0.5rem",
            padding: "0.375rem 2rem 0.375rem 0.5rem",
            fontSize: "0.8125rem",
          },
          ".cm-panel.cm-search > input.cm-textfield": { minWidth: 0, maxWidth: "100%" },
          ".cm-search br": { flexBasis: "100%", height: 0 },
          ".cm-search label": { display: "inline-flex", alignItems: "center", gap: "0.25rem" },
          ".cm-textfield": {
            backgroundColor: "var(--surface-0)",
            color: "var(--ink)",
            border: "1px solid var(--line-strong)",
            borderRadius: "0.25rem",
            padding: "0.125rem 0.375rem",
          },
          ".cm-button": {
            backgroundColor: "var(--surface-2)",
            color: "var(--ink-secondary)",
            border: "1px solid var(--line-strong)",
            borderRadius: "0.25rem",
            padding: "0.125rem 0.5rem",
            backgroundImage: "none",
          },
          ".cm-button:hover": { color: "var(--ink)" },
          // Der Schließen-Button ("×") kommt von CodeMirror ohne eigene Klasse
          // -- hier per Attribut-Selektor rausgelöst aus dem Flex-Fluss und in
          // die obere rechte Ecke gesetzt, klar getrennt von "Ersetzen"/"Alle
          // ersetzen" (die sonst als Nachbarn im Fluss direkt daneben landen).
          ".cm-search > button[name='close']": {
            position: "absolute",
            top: "0.25rem",
            right: "0.375rem",
            width: "1.25rem",
            height: "1.25rem",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            background: "transparent",
            border: "none",
            color: "var(--ink-faint)",
            fontSize: "1rem",
            lineHeight: 1,
            cursor: "pointer",
          },
          ".cm-search > button[name='close']:hover": { color: "var(--ink)" },
          // Deutlich sichtbare Treffer-Markierung statt der vorherigen, in der
          // Editor-Palette (Schwarz/Weiß/Grau) kaum erkennbaren grauen Variante
          // -- Bernstein/Orange wie schon in der CommandPalette-Treffervorschau.
          ".cm-searchMatch": {
            backgroundColor: "rgba(251, 191, 36, 0.4)",
            outline: "1px solid rgba(251, 191, 36, 0.7)",
          },
          ".cm-searchMatch-selected": {
            backgroundColor: "#f59e0b",
            color: "#18181b",
            outline: "1px solid rgba(249, 115, 22, 0.9)",
          },
          // Keep the search range for next/previous without painting a second
          // selection color over it while focus is outside the document.
          ".cm-content:not(:focus) .cm-searchMatch-selected::selection": {
            backgroundColor: "transparent",
            color: "inherit",
          },
        }),
      ],
    });
    const view = new EditorView({ state, parent: containerRef.current });
    viewRef.current = view;
    if (autoFocus) view.focus();
    // Erst nach einem vollen Layout-Durchlauf (doppeltes rAF), dann die
    // gemerkte Textstelle an den oberen Rand holen. scrollIntoView misst die
    // Zeilen dabei selbst aus, statt sich auf geschätzte Höhen zu verlassen.
    if (initialScrollAnchor && !localSearch) {
      const targetView = view;
      const pos = Math.min(initialScrollAnchor, view.state.doc.length);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (viewRef.current === targetView) {
            targetView.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 0 }) });
          }
        });
      });
    }
    return () => {
      if (searchPanelOpen(view.state)) onSearchOpenChangeRef.current?.(false);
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

  useEffect(() => {
    if (shownBeatsRef.current === beats) return;
    shownBeatsRef.current = beats;
    viewRef.current?.dispatch({ effects: beatsCompartmentRef.current.reconfigure(beats ? beatLines(beats) : []) });
  }, [beats]);

  useEffect(() => {
    if (viewRef.current && remarks) showRemarks(viewRef.current, remarks);
  }, [remarks]);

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

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !localSearch) return;
    openSearchPanel(view);
    view.dispatch({ effects: setSearchQuery.of(localSearch.query) });
    if (!localSearch.query.valid || localSearch.occurrence === undefined) return;
    const cursor = localSearch.query.getCursor(view.state);
    for (let occurrence = 0, match = cursor.next(); !match.done; occurrence++, match = cursor.next()) {
      if (occurrence !== localSearch.occurrence) continue;
      view.dispatch({
        selection: { anchor: match.value.from, head: match.value.to },
        effects: EditorView.scrollIntoView(match.value.from, { y: "center" }),
      });
      break;
    }
  }, [localSearch]);

  // Follows the reading as long as the paragraph before was in sight.
  const place = usePlace(readingScene);
  const settledRef = useRef(false);
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const follow = isReadingVisible(view);
    markReading(view, place);
    if (!place) {
      settledRef.current = true;
      return;
    }
    if (follow) scrollToReading(view);
    const showRequested = () => {
      if (viewRef.current === view && takeShowRequest()) scrollToReading(view);
    };
    let frame = 0;
    if (settledRef.current) showRequested();
    else {
      // Later than the return to the last place on mount (two frames).
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => { settledRef.current = true; showRequested(); });
        });
      });
    }
    const stop = onShowRequest(place, showRequested);
    return () => { cancelAnimationFrame(frame); stop(); };
  }, [place]);

  return <div ref={containerRef} className={className} />;
});

export default CodeMirrorEditor;

// Textstelle am oberen Rand des sichtbaren Bereichs (Anfang der dort
// angeschnittenen Bildschirmzeile).
function topAnchor(view: EditorView): number {
  const scroller = view.scrollDOM.getBoundingClientRect();
  const content = view.contentDOM.getBoundingClientRect();
  return view.posAtCoords({ x: content.left + 1, y: Math.max(scroller.top, content.top) + 1 }, false);
}

// Knopf am Ende jeder Trennlinie. Zeigt die Länge des folgenden Abschnitts,
// damit man vor dem Teilen sieht, wie groß das neue Stück würde.
class SplitMarkerWidget extends WidgetType {
  constructor(
    readonly index: number,
    readonly words: number,
    readonly label: string,
    readonly title: string,
    readonly onSplit: (index: number, words: number, prose: string) => void,
  ) { super(); }
  eq(other: SplitMarkerWidget) { return other.index === this.index && other.words === this.words && other.label === this.label; }
  toDOM(view: EditorView) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ml-3 px-1.5 rounded text-[11px] font-sans text-ink-faint hover:text-ink-secondary hover:bg-surface-1";
    button.textContent = this.label;
    button.title = this.title;
    button.addEventListener("mousedown", (e) => e.preventDefault());
    button.addEventListener("click", (e) => {
      e.preventDefault();
      this.onSplit(this.index, this.words, view.state.doc.toString());
    });
    return button;
  }
  ignoreEvent() { return true; }
}

function splitMarkerButtons(onSplit: (index: number, words: number, prose: string) => void, label: (words: number) => string, title: string) {
  const build = (view: EditorView): DecorationSet => {
    const builder = new RangeSetBuilder<Decoration>();
    for (const marker of splitMarkers(view.state.doc.toString())) {
      const line = view.state.doc.line(marker.line + 1);
      builder.add(line.to, line.to, Decoration.widget({
        widget: new SplitMarkerWidget(marker.index, marker.wordsAfter, label(marker.wordsAfter), title, onSplit),
        side: 1,
      }));
    }
    return builder.finish();
  };
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = build(view); }
    update(update: ViewUpdate) { if (update.docChanged) this.decorations = build(update.view); }
  }, { decorations: (plugin) => plugin.decorations });
}
