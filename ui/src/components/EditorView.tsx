/** EditorView — eingebettete Editor-Sicht (ersetzt den Hauptbereich), damit das
 *  globale Chat-Panel rechts sichtbar bleibt. Bearbeitet generisch den Body
 *  einer Entität (Character/Location/Concept/Chapter-Notizen/world-lore) als
 *  einen rohen Text-Block — AUSSER bei Scene-Versionen mit erkennbarer
 *  Beats/Ausformulierung/Notizen-Struktur: dafür rendert SceneVersionFields
 *  drei eigene Boxen (siehe dort). Body/Autosave/Speicher-Status bleiben in
 *  beiden Fällen identisch — nur die Editier-Oberfläche unterscheidet sich.
 *
 *  Autosave, Obsidian-Stil (wie MarkdownEditor): Änderungen werden nach einer
 *  kurzen Schreibpause automatisch gespeichert; Schließen/Zurück speichert
 *  ausstehende Änderungen sofort statt sie zu verwerfen.
 *
 *  Navigation: Zurück/"Zurück zur Übersicht" leben als generische Buttons im
 *  globalen Header (App.tsx, navStack-getrieben) statt hier — der Editor
 *  registriert nur seine Autosave-Flush-Funktion über registerBeforeNavigate,
 *  damit goBack/goToRoot ausstehende Änderungen wegräumen, bevor sie
 *  navigieren (siehe App.tsx-Kommentar bei beforeNavigateRef). Die
 *  Herkunfts-View stellt ihre Auswahl über lastSelectedByView selbst wieder her.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "../runtime/tauri";
import { AlertCircle, Check, Eye, Loader2, Pencil, RefreshCw, Search } from "lucide-react";
import { renderMarkdown } from "../lib/markdown";
import { resolveEditorEntity } from "../lib/editorEntity";
import { splitSceneVersionBody } from "../lib/sceneVersion";
import CodeMirrorEditor, { type CodeMirrorEditorHandle, type Selection } from "./CodeMirrorEditor";
import SceneVersionFields from "./SceneVersionFields";
import { useSceneContextRailTabs } from "./SceneContextRail";
import { usePublishSidePanelTabs } from "../lib/sidePanel";
import type { Entity, Edge } from "../types";

interface Props {
  entities: Entity[];
  edges: Edge[];
  bodies: Record<string, string>;
  // Anzahl Frontmatter-Zeilen pro Entität, gleiches Key-Schema wie `bodies`
  // — für Zeilennummern im Editor, die mit der echten Datei übereinstimmen
  // (siehe CodeMirrorEditor firstLineOffset). Fehlender Eintrag = 0.
  frontmatterLines: Record<string, number>;
  storyPath: string;
  entityId: string;
  onReload: () => Promise<void>;
  // Gegenstück zu onReload für einen reinen Inhalts-Save (siehe flushSave
  // unten): patcht nur `bodies`/`modified_at` für DIESE Entität in App.tsx'
  // Story-Zustand, statt die komplette Story neu zu laden. EditorView ändert
  // hier nie Entity-Felder (nur `body`, siehe Datei-Kommentar oben) — ein
  // Autosave kann die Referenz-Kanten also nie betreffen, ein voller Reload
  // holt dafür nichts nach, was hier nicht schon lokal bekannt wäre.
  onContentSaved: (bodyKey: string, newBody: string, modifiedAt: string) => void;
  // Trägt die Autosave-Flush-Funktion in App.tsx ein/aus, damit die globalen
  // Zurück/Übersicht-Buttons dort ausstehende Änderungen vor dem Navigieren
  // abwarten können — siehe Datei-Kommentar oben.
  registerBeforeNavigate?: (fn: (() => Promise<void>) | null) => void;
  onNavigateToEntity?: (view: string, id: string) => void;
  // Scroll- und Cursor-Position im Editor-Inhalt (nur Bearbeiten-Modus) über
  // Mounts hinweg erhalten — z.B. für den Sidebar-Sprung "Zurück zum Editor"
  // nach dem Wegnavigieren, siehe App.tsx.
  initialScrollTop?: number;
  onScrollChange?: (top: number) => void;
  initialSelection?: Selection;
  onSelectionChange?: (selection: Selection) => void;
}

const AUTOSAVE_DELAY_MS = 800;

type SaveStatus = "saved" | "saving" | "error";

export default function EditorView({
  entities,
  edges,
  bodies,
  frontmatterLines,
  storyPath,
  entityId,
  onReload,
  onContentSaved,
  registerBeforeNavigate,
  onNavigateToEntity,
  initialScrollTop,
  onScrollChange,
  initialSelection,
  onSelectionChange,
}: Props) {
  const { entity, displayTitle, bodyKey } = resolveEditorEntity(entities, entityId);
  const initialBody = entity ? bodies[bodyKey] ?? "" : "";
  const entityFrontmatterLines = entity ? frontmatterLines[bodyKey] ?? 0 : 0;

  const [body, setBody] = useState(initialBody);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [error, setError] = useState<string | null>(null);
  // Extern geänderte Version (z.B. vom Agenten geschrieben), während lokal
  // ungespeicherte Änderungen bestehen — siehe Effect weiter unten. Nicht
  // gesetzt, wenn KEINE lokalen Änderungen anstehen: dann wird automatisch
  // übernommen, ohne den Nutzer zu fragen.
  const [externalChange, setExternalChange] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Nur für den generischen Einzelfeld-Fallback unten relevant (Scene-
  // Versionen mit erkannter Struktur haben ihre eigenen Refs pro Feld, siehe
  // SceneVersionFields).
  const plainEditorRef = useRef<CodeMirrorEditorHandle>(null);

  const lastSavedRef = useRef(initialBody);
  const bodyRef = useRef(initialBody);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generationRef = useRef(0);

  // Erhöht sich genau dann, wenn `body` von AUSSEN neu maßgeblich wird
  // (Entitätswechsel, externe Änderung übernommen) — NICHT bei jeder eigenen
  // Änderung. SceneVersionFields nutzt das, um seinen lokalen
  // Beats/Ausformulierung/Notizen-Zustand aus dem frischen Body neu
  // abzuleiten, ohne bei jedem eigenen Tastendruck zurückgesetzt zu werden
  // (der Body ändert sich dabei ja auch, aber aus dieser Komponente selbst
  // heraus — siehe SceneVersionFields-Kommentar).
  const [structuredResetKey, setStructuredResetKey] = useState(0);

  // Bei Wechsel der offenen Entität (Stack-Push/Pop) den Editor neu seeden.
  // Hängt NUR von entityId ab, NICHT von initialBody: nach einem Autosave
  // ruft flushSave onReload() auf, das die Story neu lädt und bodies neu
  // aufbaut — initialBody ist dann ein neuer String (gleicher Inhalt, neue
  // Referenz). Würde der Effect darauf reagieren, setzte er body zurück und
  // die Textarea verlöre die Cursor-Position (Sprung ans Dateiende). Der
  // lokale Draft bleibt beim Reload unangetastet; nur ein echter
  // Entitätswechsel (neue entityId) reseedet.
  useEffect(() => {
    setBody(initialBody);
    lastSavedRef.current = initialBody;
    bodyRef.current = initialBody;
    setStatus("saved");
    setError(null);
    setExternalChange(null);
    setStructuredResetKey((k) => k + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityId]);

  useEffect(() => {
    bodyRef.current = body;
  }, [body]);

  // Reagiert auf externe Änderungen an der GLEICHEN, bereits offenen Entität
  // (z.B. der Agent hat die Datei währenddessen bearbeitet) — anders als der
  // Effect oben, der nur bei Entitätswechsel reseedet. Zwei Fälle, die wir
  // hier auseinanderhalten müssen:
  //  - initialBody === bodyRef.current: bereits übernommen (u.a. der Fall
  //    direkt nach dem eigenen Autosave-Reload) → nichts zu tun.
  //  - initialBody === lastSavedRef.current: das ist nur das Echo des
  //    eigenen letzten Saves, während lokal schon weitergetippt wurde → auch
  //    nichts zu tun (sonst würde jede eigene Änderung sich selbst fälschlich
  //    als "extern geändert" melden).
  //  - sonst: echte externe Änderung. Ohne lokale ungespeicherte Änderungen
  //    (bodyRef === lastSavedRef) gefahrlos automatisch übernehmen; MIT
  //    ungespeicherten Änderungen NICHT stillschweigend überschreiben,
  //    sondern dem Nutzer die Wahl lassen (Banner unten).
  useEffect(() => {
    if (initialBody === bodyRef.current) return;
    if (initialBody === lastSavedRef.current) return;
    if (bodyRef.current === lastSavedRef.current) {
      setBody(initialBody);
      lastSavedRef.current = initialBody;
      bodyRef.current = initialBody;
      setExternalChange(null);
      // Dieser Zweig aktualisiert `body` (Preview sieht die neue Version
      // dadurch sofort), aber SceneVersionFields hält seinen eigenen
      // Beats/Ausformulierung/Notizen-Zustand und reseedet NUR bei
      // structuredResetKey-Wechsel (siehe dessen Kommentar oben). Ohne diese
      // Zeile blieb die strukturierte Ansicht nach einer externen Änderung
      // (z.B. der Agent schreibt neue Beats) auf dem alten Stand hängen —
      // sichtbar nur im rohen Preview-Modus, nicht im Bearbeiten-Modus. War
      // ein echter Bug, kein Edge-Case: jede stille Auto-Übernahme (kein
      // Konflikt-Banner, siehe Kommentar oben) traf das.
      setStructuredResetKey((k) => k + 1);
    } else {
      setExternalChange(initialBody);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialBody]);

  async function flushSave(currentBody: string) {
    if (!entity) return;
    if (currentBody === lastSavedRef.current) return;
    const generation = ++generationRef.current;
    setStatus("saving");
    setError(null);
    try {
      // Reiner Inhalts-Save (siehe onContentSaved-Kommentar oben): kein
      // update_entities_batch/onReload mehr nötig — modifiedAt kommt direkt
      // vom Backend zurück (ein stat() auf die gerade geschriebene Datei,
      // keine erneute Verzeichnis-Lesung), und der lokale Patch reicht, weil
      // sich weder Entity-Felder noch damit die Graph-Kanten ändern konnten.
      const modifiedAt = await invoke<string>("update_entity", {
        path: storyPath,
        entity,
        body: currentBody,
      });
      onContentSaved(bodyKey, currentBody, modifiedAt);
      if (generation === generationRef.current) {
        lastSavedRef.current = currentBody;
        setStatus("saved");
      }
    } catch (e) {
      if (generation === generationRef.current) {
        setError(String(e));
        setStatus("error");
      }
    }
  }

  function handleChange(value: string) {
    setBody(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => flushSave(value), AUTOSAVE_DELAY_MS);
  }

  // Beim Unmount (Zurück/Übersicht/Sidebar-Wechsel): ausstehende Änderung
  // sofort speichern. Deckt Navigationswege ab, die NICHT über goBack/goToRoot
  // laufen (z.B. ein Sidebar-Klick auf eine andere Top-Level-Sicht) — für die
  // beiden navStack-Wege übernimmt registerBeforeNavigate unten dieselbe
  // Aufgabe bereits VOR dem Unmount (flushSave ist idempotent, siehe Guard
  // dort: ein doppelter Aufruf mit unverändertem Body ist ein No-Op).
  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        flushSave(bodyRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Immer die aktuelle flushSave-Closure hinter einer stabilen Referenz
  // halten, damit die EINMALIG (Mount) registrierte Flush-Funktion nie eine
  // veraltete `entity`/`storyPath`-Bindung aus einem früheren Render benutzt.
  const flushSaveRef = useRef(flushSave);
  useEffect(() => {
    flushSaveRef.current = flushSave;
  });

  useEffect(() => {
    registerBeforeNavigate?.(() => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      return flushSaveRef.current(bodyRef.current);
    });
    return () => registerBeforeNavigate?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function adoptExternalChange() {
    if (externalChange === null) return;
    setBody(externalChange);
    lastSavedRef.current = externalChange;
    bodyRef.current = externalChange;
    setExternalChange(null);
    setStructuredResetKey((k) => k + 1);
  }

  function dismissExternalChange() {
    // Lokale Version behalten — sie überschreibt die externe beim nächsten
    // Autosave ohnehin wieder, hier nur den Banner ausblenden.
    setExternalChange(null);
  }

  // Manueller Refresh-Button: lädt die Story neu (falls der Watcher eine
  // Änderung mal verpasst hat) — die Übernahme läuft danach über denselben
  // Effect wie bei einer automatisch erkannten externen Änderung.
  async function manualRefresh() {
    setRefreshing(true);
    try {
      await onReload();
    } finally {
      setRefreshing(false);
    }
  }

  // Nur für Scene-Versionen relevant: liefert null (→ Fallback auf den
  // rohen Editor unten), wenn der Body nicht der erwarteten
  // Beats/Ausformulierung(/Notizen)-Struktur folgt. Hängt bewusst NUR von
  // structuredResetKey ab, nicht von `body` — siehe dessen Kommentar oben.
  const sceneVersionParts = useMemo(() => {
    if (!entity || entity.type !== "scene-version") return null;
    return splitSceneVersionBody(bodyRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structuredResetKey, entity?.type]);

  // Seitenleisten-Tabs (Kontext/Pfad) nur bei einer Scene-Version mit
  // erkannter Struktur — siehe docs/ux-workflow-notes.md (Problem 1). Beide
  // Hooks müssen unbedingt (vor jedem Return) aufgerufen werden; `sceneId:
  // null` lässt useSceneContextRailTabs bewusst leer zurückkehren.
  const contextSceneId = sceneVersionParts && entity?.scene ? entity.scene : null;
  const railTabs = useSceneContextRailTabs({
    sceneId: contextSceneId,
    entities,
    edges,
    bodies,
    storyPath,
    onReload,
    onNavigateToEntity,
  });
  usePublishSidePanelTabs("editor-scene-context", railTabs);

  if (!entity) {
    return (
      <div className="flex-1 min-h-0 p-6 text-ink-muted text-sm">
        Entität "{entityId}" nicht gefunden.
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Header: Titel + Modus + Neu-laden. Zurück/Übersicht sitzen jetzt im
          globalen App-Header (siehe Datei-Kommentar oben). */}
      <div className="flex items-center gap-2 px-4 py-2 border-b border-line shrink-0">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-ink truncate">{displayTitle}</h2>
          <SaveStatusLine status={status} />
        </div>
        {mode === "edit" && !sceneVersionParts && (
          <button
            onClick={() => plainEditorRef.current?.openSearch()}
            title="Suchen (Strg/⌘+F)"
            aria-label="Suchen"
            className="w-7 h-7 rounded inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-1 shrink-0"
          >
            <Search size={14} />
          </button>
        )}
        <div className="flex items-center border border-line-strong rounded overflow-hidden shrink-0">
          <button
            onClick={() => setMode("edit")}
            title="Bearbeiten"
            className={`px-2 py-1 text-xs inline-flex items-center gap-1 ${
              mode === "edit" ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary"
            }`}
          >
            <Pencil size={11} /> Bearbeiten
          </button>
          <button
            onClick={() => setMode("preview")}
            title="Vorschau"
            className={`px-2 py-1 text-xs inline-flex items-center gap-1 ${
              mode === "preview" ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary"
            }`}
          >
            <Eye size={11} /> Vorschau
          </button>
        </div>
        <button
          onClick={manualRefresh}
          disabled={refreshing}
          title="Neu laden (z.B. wenn der Agent die Datei geändert hat)"
          aria-label="Neu laden"
          className="text-ink-muted hover:text-ink p-1.5 rounded hover:bg-surface-1 shrink-0 disabled:opacity-40"
        >
          <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} />
        </button>
      </div>

      {/* Extern geänderte Version (z.B. vom Agenten) trotz eigener
          ungespeicherter Änderungen — siehe Effect oben. Nur hier, wenn ein
          echter Konflikt vorliegt; der konfliktfreie Fall übernimmt sich
          automatisch, ohne diesen Banner zu zeigen. */}
      {externalChange !== null && (
        <div className="flex items-center gap-2 text-amber-300 bg-amber-950/40 border-b border-amber-800 text-xs px-4 py-2 shrink-0">
          <AlertCircle size={12} className="shrink-0" />
          <span className="flex-1">
            Die Datei wurde extern geändert (z.B. vom Agenten), während du noch ungespeicherte Änderungen hast.
          </span>
          <button
            onClick={adoptExternalChange}
            className="text-amber-200 hover:text-amber-100 underline underline-offset-2 shrink-0"
          >
            Externe Version übernehmen
          </button>
          <button
            onClick={dismissExternalChange}
            className="text-ink-muted hover:text-ink-secondary underline underline-offset-2 shrink-0"
          >
            Meine Version behalten
          </button>
        </div>
      )}

      {/* Inhalt: Textarea oder Vorschau — jeweils auf max-w-3xl begrenzt und
          zentriert, wie die Detail-Spalten der anderen Sichten (Szenen,
          Charaktere, ...). Ohne das lief der Text auf breiten Fenstern über
          die volle Breite, was ihn schwerer lesbar machte als überall sonst.
          `p-6` matcht das Padding der anderen Content-Spalten (siehe z.B.
          CharactersPage) — ohne eigenes Padding klebten die Boxen direkt an
          Sidebar-/Fensterkante, kaum auffällig beim alten Ein-Box-Editor,
          aber deutlich sichtbar seit SceneVersionFields dort umrandete
          Boxen zeigt. */}
      {mode === "edit" ? (
        <div className="flex-1 min-h-0 w-full flex">
          <div className="flex-1 min-h-0 flex p-6">
            <div className="w-full max-w-3xl h-full">
              {sceneVersionParts ? (
                <SceneVersionFields
                  initialParts={sceneVersionParts}
                  resetKey={structuredResetKey}
                  onChange={handleChange}
                  initialScrollTop={initialScrollTop}
                  onScrollChange={onScrollChange}
                  initialSelection={initialSelection}
                  onSelectionChange={onSelectionChange}
                  frontmatterLines={entityFrontmatterLines}
                />
              ) : (
                <CodeMirrorEditor
                  ref={plainEditorRef}
                  value={body}
                  onChange={handleChange}
                  autoFocus
                  className="h-full w-full font-mono"
                  placeholder="## Physical Appearance&#10;...&#10;&#10;## History&#10;..."
                  initialScrollTop={initialScrollTop}
                  onScrollChange={onScrollChange}
                  initialSelection={initialSelection}
                  onSelectionChange={onSelectionChange}
                  firstLineOffset={entityFrontmatterLines}
                />
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 w-full overflow-auto bg-surface-0 p-6 text-sm text-ink-secondary">
          <div className="max-w-3xl mx-auto">
            {body.trim() ? renderMarkdown(body) : <p className="text-ink-faint">Nichts zu zeigen.</p>}
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 text-red-400 text-xs px-4 py-2 border-t border-line">
          <AlertCircle size={12} className="shrink-0" />
          <span className="flex-1">Speichern fehlgeschlagen: {error}</span>
          <button
            onClick={() => flushSave(body)}
            className="text-ink-secondary hover:text-ink underline underline-offset-2 shrink-0"
          >
            Erneut versuchen
          </button>
        </div>
      )}
    </div>
  );
}

function SaveStatusLine({ status }: { status: SaveStatus }) {
  if (status === "saving") {
    return (
      <p className="text-[11px] text-ink-muted inline-flex items-center gap-1">
        <Loader2 size={10} className="animate-spin" /> Speichert…
      </p>
    );
  }
  if (status === "error") {
    return (
      <p className="text-[11px] text-red-400 inline-flex items-center gap-1">
        <AlertCircle size={10} /> Nicht gespeichert
      </p>
    );
  }
  return (
    <p className="text-[11px] text-ink-faint inline-flex items-center gap-1">
      <Check size={10} /> Gespeichert
    </p>
  );
}
