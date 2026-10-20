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
 *  ausstehende Änderungen sofort. Bei Fehlern bleibt der Entwurf im Store erhalten.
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
import { AlertCircle, Check, Eye, Loader2, StickyNote, Pencil, RefreshCw, Scissors, Search } from "lucide-react";
import { renderMarkdown } from "../lib/markdown";
import { editorDraftStore, type DraftStatus } from "../lib/draftStore";
import { editorDraftKey } from "../lib/editorDraft";
import { resolveEditorEntity } from "../lib/editorEntity";
import { editableSceneVersionParts, editableSceneVersionLineOffsets, replaceSceneVersionField } from "../lib/sceneVersion";
import CodeMirrorEditor, { type CodeMirrorEditorHandle, type Selection } from "./CodeMirrorEditor";
import SceneVersionFields from "./SceneVersionFields";
import { useSceneContextRailTabs } from "./SceneContextRail";
import SceneNotesTab from "./SceneNotesTab";
import { splitSceneId } from "../lib/outlineMove";
import { formatWordCount } from "../lib/sceneVersion";
import { requestSidePanelTab, usePublishSidePanelTabs, type SidePanelTab } from "../lib/sidePanel";
import type { Entity, Edge } from "../types";

interface Props {
  entities: Entity[];
  edges: Edge[];
  bodies: Record<string, string>;
  revisions: Record<string, string>;
  // Anzahl Frontmatter-Zeilen pro Entität, gleiches Key-Schema wie `bodies`
  // — für Zeilennummern im Editor, die mit der echten Datei übereinstimmen
  // (siehe CodeMirrorEditor firstLineOffset). Fehlender Eintrag = 0.
  frontmatterLines: Record<string, number>;
  storyPath: string;
  entityId: string;
  onReload: () => Promise<void>;
  // Gegenstück zu onReload für einen reinen Inhalts-Save (siehe flushSave
  // unten): patcht nur `bodies`/`modified_at`/Revision für DIESE Entität in App.tsx'
  // Story-Zustand, statt die komplette Story neu zu laden. EditorView ändert
  // hier nie Entity-Felder (nur `body`, siehe Datei-Kommentar oben) — ein
  // Autosave kann die Referenz-Kanten also nie betreffen, ein voller Reload
  // holt dafür nichts nach, was hier nicht schon lokal bekannt wäre.
  onContentSaved: (storyPath: string, bodyKey: string, newBody: string, modifiedAt: string, revision: string) => void;
  // Trägt die Autosave-Flush-Funktion in App.tsx ein/aus, damit die globalen
  // Zurück/Übersicht-Buttons dort ausstehende Änderungen vor dem Navigieren
  // abwarten können — siehe Datei-Kommentar oben.
  registerBeforeNavigate?: (fn: (() => Promise<void>) | null) => void;
  onNavigateToEntity?: (view: string, id: string) => void;
  // Scroll- und Cursor-Position im Editor-Inhalt (nur Bearbeiten-Modus) über
  // Mounts hinweg erhalten — z.B. für den Sidebar-Sprung "Zurück zum Editor"
  // nach dem Wegnavigieren, siehe App.tsx.
  initialScrollAnchor?: number;
  onScrollAnchorChange?: (pos: number) => void;
  initialSelection?: Selection;
  onSelectionChange?: (selection: Selection) => void;
}


// Identity boundary: refs, timers and structured fields belong to one story/entity.
// Keying here also protects callers other than App from reusing a draft for another target.
export default function EditorView(props: Props) {
  return <BoundEditorView key={editorDraftKey(props.storyPath, props.entityId)} {...props} />;
}

function BoundEditorView({
  entities,
  edges,
  bodies,
  revisions,
  frontmatterLines,
  storyPath,
  entityId,
  onReload,
  onContentSaved,
  registerBeforeNavigate,
  onNavigateToEntity,
  initialScrollAnchor,
  onScrollAnchorChange,
  initialSelection,
  onSelectionChange,
}: Props) {
  const { entity, displayTitle, bodyKey } = resolveEditorEntity(entities, entityId);
  const initialRevision = revisions[bodyKey] ?? null;
  const initialBody = entity ? bodies[bodyKey] ?? "" : "";
  const entityFrontmatterLines = entity ? frontmatterLines[bodyKey] ?? 0 : 0;

  const [draft] = useState(() => editorDraftStore.open(storyPath, entityId, initialBody, initialRevision));
  const [snapshot, setSnapshot] = useState(() => draft.snapshot());
  const { body, status, error, externalChange, recoveryError } = snapshot;
  const structuredResetKey = snapshot.resetVersion;
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [refreshing, setRefreshing] = useState(false);
  const plainEditorRef = useRef<CodeMirrorEditorHandle>(null);
  // Offenes "Szene teilen" an einer Trennlinie (siehe startSplit/confirmSplit).
  const [split, setSplit] = useState<{ marker: number; words: number; title: string; focus: string; busy: boolean; error: string | null } | null>(null);

  useEffect(() => {
    const update = () => setSnapshot(draft.snapshot());
    const unsubscribe = draft.subscribe(update);
    update();
    return unsubscribe;
  }, [draft]);

  useEffect(() => {
    draft.configure(async (currentBody, expectedRevision) => {
      if (!entity) throw new Error("Entität nicht gefunden");
      if (!expectedRevision) throw new Error("Dateirevision fehlt — bitte Story neu laden");
      const receipt = await invoke<{ modified_at: string; revision: string }>("update_entity_body", { path: storyPath, entity, body: currentBody, expectedRevision });
      onContentSaved(storyPath, bodyKey, currentBody, receipt.modified_at, receipt.revision);
      return receipt.revision;
    });
  }, [draft, entity, storyPath, bodyKey, onContentSaved]);

  useEffect(() => { draft.observe(initialBody, initialRevision); }, [draft, initialBody, initialRevision]);

  function handleChange(value: string) { draft.edit(value); }
  function flushSave() { return draft.flush(); }
  function adoptExternalChange() { draft.adoptExternal(); }
  function dismissExternalChange() { draft.keepLocal(); }

  useEffect(() => {
    registerBeforeNavigate?.(async () => { await draft.flush(); });
    // The store owns outstanding work and errors after this view leaves.
    // Failure can no longer discard text by unmounting the component.
    return () => {
      registerBeforeNavigate?.(null);
      void draft.flush();
    };
    // registerBeforeNavigate writes the same App ref; it changes identity on parent renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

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
  // Beats/Ausformulierung(/Notizen)-Struktur folgt. Felder zeigen den gemeinsamen
  // Entwurf, einschließlich Änderungen aus anderen Ansichten.
  const sceneVersionParts = useMemo(() => {
    if (!entity || entity.type !== "scene-version") return null;
    return editableSceneVersionParts(body);
  }, [body, entity?.type]);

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
    revisions,
    storyPath,
    onReload,
    onNavigateToEntity,
  });
  // Notizen leben neben der Prosa in der Seitenleiste, nicht mehr darunter.
  const hasSceneFields = sceneVersionParts !== null;
  const panelTabs = useMemo<SidePanelTab[]>(() => hasSceneFields
    ? [...railTabs, { id: "notes", label: "Notizen", icon: StickyNote, render: () => <SceneNotesTab draft={draft} frontmatterLines={entityFrontmatterLines} /> }]
    : railTabs,
  [hasSceneFields, railTabs, draft, entityFrontmatterLines]);
  usePublishSidePanelTabs("editor-scene-context", panelTabs);

  // "Neu schreiben": der bisherige Text bleibt in der Ausformulierung zum
  // Umschreiben und Kürzen stehen; eine unveränderte Kopie kommt oben in die
  // Notizen und wird daneben gezeigt. Nichts geht verloren.
  function startRewrite() {
    const current = draft.snapshot().body;
    const parts = editableSceneVersionParts(current);
    if (!parts || !parts.prose.trim()) return;
    const date = new Date().toLocaleDateString("de-DE");
    const oldVersion = `### Alte Fassung (${date})\n\n${parts.prose.trim()}`;
    const notes = parts.notes.trim() ? `${oldVersion}\n\n${parts.notes}` : oldVersion;
    const next = replaceSceneVersionField(current, "notes", notes);
    if (next === null) return;
    draft.edit(next);
    requestSidePanelTab("notes");
  }

  const parentScene = entity?.type === "scene-version" ? entities.find((e) => e.type === "scene" && e.id === entity.scene) : undefined;
  const characters = entities.filter((e) => e.type === "character");

  function startSplit(marker: number, words: number) {
    setSplit({ marker, words, title: "", focus: parentScene?.focus ?? "", busy: false, error: null });
  }

  // Teilen ersetzt Dateien: erst den Text sichern, dann einen Sicherungspunkt;
  // scheitert eins davon, wird nichts geteilt.
  async function confirmSplit() {
    if (!split || !entity || !parentScene || !split.title.trim() || split.busy) return;
    setSplit({ ...split, busy: true, error: null });
    try {
      if (!await draft.flush()) throw new Error("Text konnte nicht gespeichert werden; nichts geteilt.");
      try {
        await invoke("git_checkpoint", { path: storyPath, message: `Vor dem Teilen der Szene „${parentScene.title}“` });
      } catch (e) {
        throw new Error(`Sicherungspunkt fehlgeschlagen, nichts geteilt: ${e}`);
      }
      const newId = splitSceneId(parentScene.id, split.title, entities.map((e) => e.id));
      await invoke("split_scene", { path: storyPath, sceneId: parentScene.id, versionId: entity.id, marker: split.marker, newId, title: split.title.trim(), focus: split.focus });
      setSplit(null);
      await onReload();
    } catch (e) {
      setSplit((current) => current && { ...current, busy: false, error: String(e instanceof Error ? e.message : e) });
    }
  }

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
      <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-line shrink-0">
        <div className="min-w-0 w-full">
          <h2 className="text-sm font-semibold text-ink break-words" title={displayTitle}>{displayTitle}</h2>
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
        <button
          onClick={() => void flushSave()}
          disabled={status === "saved" || status === "conflict" || snapshot.isSaving}
          title="Jetzt speichern (Strg/⌘+S)"
          className="text-xs px-2 py-1 rounded border border-line text-ink-secondary disabled:opacity-40"
        >Speichern</button>
        <div className="flex items-center border border-line-strong rounded overflow-hidden shrink-0">
          <button
            onClick={() => setMode("edit")}
            title={entity?.type === "scene-version" ? "Schreiben" : "Bearbeiten"}
            aria-pressed={mode === "edit"}
            className={`px-2 py-1 text-xs inline-flex items-center gap-1 ${
              mode === "edit" ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary"
            }`}
          >
            <Pencil size={11} /> {entity?.type === "scene-version" ? "Schreiben" : "Bearbeiten"}
          </button>
          <button
            onClick={() => setMode("preview")}
            title="Vorschau"
            aria-pressed={mode === "preview"}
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

      {split && (
        <form
          onSubmit={(e) => { e.preventDefault(); void confirmSplit(); }}
          className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-1 px-4 py-2 text-xs shrink-0"
        >
          <Scissors size={12} className="text-ink-muted shrink-0" />
          <span className="text-ink-secondary">Ab dieser Linie wird eine neue Szene direkt danach ({formatWordCount(split.words)} Wörter bis zur nächsten Linie). Notizen bleiben hier.</span>
          <input
            autoFocus
            value={split.title}
            onChange={(e) => setSplit({ ...split, title: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Escape") setSplit(null); }}
            placeholder="Titel der neuen Szene"
            aria-label="Titel der neuen Szene"
            className="min-w-48 flex-1 rounded border border-line bg-surface-0 px-2 py-1 text-ink"
          />
          <label className="flex items-center gap-1 text-ink-muted">
            Fokus
            <select
              value={split.focus}
              onChange={(e) => setSplit({ ...split, focus: e.target.value })}
              className="rounded border border-line bg-surface-0 px-1 py-1 text-ink"
            >
              <option value="">wie bisher</option>
              {characters.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </label>
          <button type="submit" disabled={!split.title.trim() || split.busy} className="rounded border border-line-strong px-2 py-1 text-ink disabled:opacity-40">
            {split.busy ? "Teilt…" : "Teilen"}
          </button>
          <button type="button" onClick={() => setSplit(null)} disabled={split.busy} className="text-ink-muted hover:text-ink-secondary">Abbrechen</button>
          {split.error && <p role="alert" className="basis-full text-red-400">{split.error}</p>}
        </form>
      )}

      {/* Extern geänderte Version (z.B. vom Agenten) trotz eigener
          ungespeicherter Änderungen — siehe Effect oben. Nur hier, wenn ein
          echter Konflikt vorliegt; der konfliktfreie Fall übernimmt sich
          automatisch, ohne diesen Banner zu zeigen. */}
      {externalChange !== null && (
        <div className="flex items-center gap-2 text-amber-300 bg-amber-950/40 border-b border-amber-800 text-xs px-4 py-2 shrink-0">
          <AlertCircle size={12} className="shrink-0" />
          <span className="flex-1">
            Die Datei oder ihre Metadaten wurden extern geändert. Dein Entwurf bleibt erhalten; automatisches Speichern ist pausiert.
          </span>
          <button
            disabled={snapshot.isSaving}
            onClick={adoptExternalChange}
            className="text-amber-200 hover:text-amber-100 underline underline-offset-2 shrink-0"
          >
            Externe Version übernehmen
          </button>
          <button
            disabled={snapshot.isSaving}
            onClick={dismissExternalChange}
            className="text-ink-muted hover:text-ink-secondary underline underline-offset-2 shrink-0"
          >
            Eigenen Text speichern
          </button>
        </div>
      )}

      {externalChange !== null && (
        <details className="text-xs px-4 py-2 border-b border-line shrink-0">
          <summary className="cursor-pointer text-amber-300">Externe Textversion ansehen</summary>
          <pre className="whitespace-pre-wrap max-h-48 overflow-auto mt-2 text-ink-secondary">{externalChange || "(Leerer Text)"}</pre>
          <p className="text-ink-muted mt-2">„Externe Version übernehmen“ ersetzt deinen Entwurf. „Eigenen Text speichern“ schreibt deinen Text mit den aktuellen Metadaten der Datei.</p>
        </details>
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
                  onFieldChange={(field, value) => {
                    const next = replaceSceneVersionField(draft.snapshot().body, field, value);
                    if (next !== null) draft.edit(next);
                  }}
                  initialScrollAnchor={initialScrollAnchor}
                  onScrollAnchorChange={onScrollAnchorChange}
                  initialSelection={initialSelection}
                  onSelectionChange={onSelectionChange}
                  frontmatterLines={entityFrontmatterLines}
                  onRewrite={startRewrite}
                  onSplitMarker={parentScene ? startSplit : undefined}
                  lineOffsets={editableSceneVersionLineOffsets(body) ?? undefined}
                />
              ) : (
                <CodeMirrorEditor
                  ref={plainEditorRef}
                  value={body}
                  onChange={handleChange}
                  autoFocus
                  className="h-full w-full font-mono"
                  placeholder="## Physical Appearance&#10;...&#10;&#10;## History&#10;..."
                  initialScrollAnchor={initialScrollAnchor}
                  onScrollAnchorChange={onScrollAnchorChange}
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

      {recoveryError && (
        <div className="text-amber-400 text-xs px-4 py-2 border-t border-line">
          Die lokale Wiederherstellungskopie konnte nicht gespeichert werden. Der Entwurf bleibt in dieser Sitzung erhalten: {recoveryError}
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 text-red-400 text-xs px-4 py-2 border-t border-line">
          <AlertCircle size={12} className="shrink-0" />
          <span className="flex-1">Speichern fehlgeschlagen — Entwurf erhalten: {error}</span>
          <button
            onClick={() => flushSave()}
            className="text-ink-secondary hover:text-ink underline underline-offset-2 shrink-0"
          >
            Erneut versuchen
          </button>
        </div>
      )}
    </div>
  );
}

function SaveStatusLine({ status }: { status: DraftStatus }) {
  const label = status === "pending" ? "Änderungen ausstehend"
    : status === "conflict" ? "Extern geändert — Entwurf erhalten"
    : status === "saving" ? "Speichert…"
    : status === "error" ? "Nicht gespeichert" : "Gespeichert";
  const color = status === "pending" || status === "conflict" ? "text-amber-400"
    : status === "error" ? "text-red-400"
    : status === "saving" ? "text-ink-muted" : "text-ink-faint";
  // One fixed-height block for every state: inline-flex otherwise adds baseline space
  // that the plain pending paragraph does not have, moving the editor on each autosave.
  return (
    <p className={`h-5 flex items-center gap-1 text-[11px] leading-5 min-w-0 ${color}`} title={label}>
      <span className="w-2.5 shrink-0 flex items-center justify-center" aria-hidden="true">
        {status === "saving" ? <Loader2 size={10} className="animate-spin" />
          : status === "error" || status === "conflict" ? <AlertCircle size={10} />
          : status === "saved" ? <Check size={10} /> : null}
      </span>
      <span className="truncate">{label}</span>
    </p>
  );
}
