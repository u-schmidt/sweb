import type { LocalSearchState, SearchField, TextMatchTarget } from "../lib/textSearch";
import { useTranslation } from "react-i18next";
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
import { SearchQuery } from "@codemirror/search";
import { AlertCircle, Check, Eye, Loader2, StickyNote, Pencil, RefreshCw, Scissors, Search, LayoutList } from "lucide-react";
import { renderMarkdown } from "../lib/markdown";
import { editorDraftStore, type DraftStatus } from "../lib/draftStore";
import { editorDraftKey } from "../lib/editorDraft";
import { CommandError, draftErrorMessage } from "../lib/commandError";
import { resolveEditorEntity } from "../lib/editorEntity";
import { editableSceneVersionParts, editableSceneVersionLineOffsets, replaceSceneVersionField, sceneVersionFieldRanges } from "../lib/sceneVersion";
import CodeMirrorEditor, { type CodeMirrorEditorHandle, type Selection } from "./CodeMirrorEditor";
import SceneVersionFields from "./SceneVersionFields";
import { useSceneContextRailTabs } from "./SceneContextRail";
import SceneNotesTab from "./SceneNotesTab";
import EntityOverview from "./EntityOverview";
import ReadingSearch, { type ReadingSearchHandle } from "./ReadingSearch";
import { storedEditorMode, storeEditorMode, type EditorMode } from "../lib/editorMode";
import { splitSceneId } from "../lib/outlineMove";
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
  textMatchTarget?: TextMatchTarget;
  onTextMatchConsumed?: () => void;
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
  textMatchTarget,
  onTextMatchConsumed,
  initialSelection,
  onSelectionChange,
}: Props) {
  const { entity, displayTitle, bodyKey } = resolveEditorEntity(entities, entityId);
  const { t, i18n } = useTranslation();
  const initialRevision = revisions[bodyKey] ?? null;
  const initialBody = entity ? bodies[bodyKey] ?? "" : "";
  const entityFrontmatterLines = entity ? frontmatterLines[bodyKey] ?? 0 : 0;

  const [draft] = useState(() => editorDraftStore.open(storyPath, entityId, initialBody, initialRevision));
  const [snapshot, setSnapshot] = useState(() => draft.snapshot());
  const { body, status, error, externalChange, recoveryError } = snapshot;
  // The blank line that conventionally follows the frontmatter is file layout,
  // not text: the plain editor hides it and puts it back on every change, so
  // documents don't open with an empty first line and the file stays as it was.
  const hiddenLead = body.startsWith("\r\n") ? "\r\n" : body.startsWith("\n") ? "\n" : "";
  const structuredResetKey = snapshot.resetVersion;
  // Remembered across texts (see lib/editorMode.ts).
  const [mode, setModeState] = useState<EditorMode>(() => storedEditorMode());
  const [localSearch, setLocalSearch] = useState<LocalSearchState>();
  const globalSearch = useMemo<LocalSearchState | undefined>(() => textMatchTarget && ({
    query: new SearchQuery({ search: textMatchTarget.query, literal: true }),
    occurrence: textMatchTarget.occurrence,
  }), [textMatchTarget]);
  const searchToOpen = globalSearch ?? localSearch;
  const [readingSearchOpen, setReadingSearchOpen] = useState(false);
  const [readingSearchFocus, setReadingSearchFocus] = useState(0);
  const plainEditorRef = useRef<CodeMirrorEditorHandle>(null);
  const proseSearchRef = useRef<CodeMirrorEditorHandle>(null);
  const beatsSearchRef = useRef<CodeMirrorEditorHandle>(null);
  const lastSearchField = useRef<"beats" | "prose">("prose");
  const readingSearchRef = useRef<ReadingSearchHandle>(null);
  // Which editors currently show their search bar; scenes have two (Beats, Ausformulierung).
  const [editorSearchOpen, setEditorSearchOpen] = useState<Partial<Record<SearchField, boolean>>>({});
  const searchOpen = mode === "edit" ? Object.values(editorSearchOpen).some(Boolean) : readingSearchOpen;

  const setMode = (next: EditorMode) => {
    if (next === mode) return;
    if (mode === "edit") {
      const bodySearch = plainEditorRef.current?.getSearch();
      const prose = proseSearchRef.current?.getSearch();
      const beats = beatsSearchRef.current?.getSearch();
      const search: LocalSearchState | undefined = bodySearch ? { ...bodySearch, field: "body" }
        : beats && (!prose || lastSearchField.current === "beats") ? { ...beats, field: "beats" }
        : prose ? { ...prose, field: "prose" } : undefined;
      setLocalSearch(search);
      setReadingSearchOpen(!!search);
    } else if (next === "edit") {
      setLocalSearch(readingSearchRef.current?.getSearch());
    }
    setModeState(next);
    storeEditorMode(next);
  };
  function openReadingSearch() {
    setReadingSearchOpen(true);
    setReadingSearchFocus((current) => current + 1);
  }
  function closeReadingSearch() {
    setReadingSearchOpen(false);
    setLocalSearch(undefined);
  }
  function reportEditorSearch(field: SearchField, open: boolean) {
    setEditorSearchOpen((current) => ({ ...current, [field]: open }));
  }
  // One search button for all three modes. In a scene it opens the search of the
  // field used last, or of the prose while the beats are folded away.
  function toggleSearch() {
    if (mode !== "edit") {
      if (readingSearchOpen) closeReadingSearch();
      else openReadingSearch();
      return;
    }
    const beatsLast = lastSearchField.current === "beats";
    if (searchOpen) {
      setLocalSearch(undefined);
      // The field used last closes last, so it ends up with the cursor.
      const fields = beatsLast ? [proseSearchRef, beatsSearchRef] : [beatsSearchRef, proseSearchRef];
      for (const ref of [plainEditorRef, ...fields]) ref.current?.closeSearch();
      return;
    }
    const field = beatsLast && beatsSearchRef.current ? beatsSearchRef : proseSearchRef;
    (plainEditorRef.current ?? field.current)?.openSearch();
  }
  useEffect(() => {
    if (mode === "edit" || !entity) return;
    function handleSearchKey(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        openReadingSearch();
      } else if (event.key === "Escape" && readingSearchOpen) {
        closeReadingSearch();
      }
    }
    window.addEventListener("keydown", handleSearchKey);
    return () => window.removeEventListener("keydown", handleSearchKey);
  }, [mode, entity, readingSearchOpen]);
  useEffect(() => {
    if (!globalSearch) return;
    setLocalSearch(globalSearch);
    if (mode !== "edit") setReadingSearchOpen(true);
    onTextMatchConsumed?.();
  }, [mode, globalSearch, onTextMatchConsumed]);
  const [refreshing, setRefreshing] = useState(false);
  // Offenes "Szene teilen" an einer Trennlinie (siehe startSplit/confirmSplit).
  const [split, setSplit] = useState<{
    marker: number; words: number; sourceBody: string; revision: string | null;
    title: string; focus: string; busy: boolean; error: string | null;
  } | null>(null);

  useEffect(() => {
    const update = () => setSnapshot(draft.snapshot());
    const unsubscribe = draft.subscribe(update);
    update();
    return unsubscribe;
  }, [draft]);

  useEffect(() => {
    draft.configure(async (currentBody, expectedRevision) => {
      if (!entity) throw { code: "entity_not_found", id: entityId };
      if (!expectedRevision) throw { code: "revision_missing" };
      const receipt = await invoke<{ modified_at: string; revision: string }>("update_entity_body", { path: storyPath, entity, body: currentBody, expectedRevision });
      onContentSaved(storyPath, bodyKey, currentBody, receipt.modified_at, receipt.revision);
      return receipt.revision;
    });
  }, [draft, entity, entityId, storyPath, bodyKey, onContentSaved]);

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
  // erkannter Struktur. Beide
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
    ? [...railTabs, { id: "notes", label: t("editor.notes"), icon: StickyNote, render: () => <SceneNotesTab draft={draft} frontmatterLines={entityFrontmatterLines} /> }]
    : railTabs,
  [hasSceneFields, railTabs, draft, entityFrontmatterLines, t]);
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

  function startSplit(marker: number, words: number, prose: string) {
    if (split?.busy || draft.snapshot().body !== body
        || sceneVersionParts?.prose.replace(/\r\n?/g, "\n") !== prose) return;
    setSplit({
      marker, words, sourceBody: body, revision: draft.savedRevisionFor(body),
      title: "", focus: parentScene?.focus ?? "", busy: false, error: null,
    });
  }

  // Teilen ersetzt Dateien: erst den Text sichern, dann einen Sicherungspunkt;
  // scheitert eins davon, wird nichts geteilt.
  async function confirmSplit() {
    if (!split || !entity || !parentScene || !split.title.trim() || split.busy) return;
    setSplit({ ...split, busy: true, error: null });
    try {
      if (draft.snapshot().body !== split.sourceBody) throw new Error(t("editor.splitSourceChanged"));
      if (!await draft.flush()) throw new Error(t("editor.splitFailed"));
      const expectedRevision = draft.savedRevisionFor(split.sourceBody);
      if (!expectedRevision || (split.revision !== null && split.revision !== expectedRevision)) {
        throw new Error(t("editor.splitSourceChanged"));
      }
      try {
        await invoke("git_checkpoint", { path: storyPath, message: `Vor dem Teilen der Szene „${parentScene.title}“` });
      } catch (e) {
        throw new Error(t("editor.splitCheckpointFailed", { detail: String(e) }));
      }
      if (draft.savedRevisionFor(split.sourceBody) !== expectedRevision) throw new Error(t("editor.splitSourceChanged"));
      const newId = splitSceneId(parentScene.id, split.title, entities.map((e) => e.id));
      await invoke("split_scene", {
        path: storyPath, sceneId: parentScene.id, versionId: entity.id, marker: split.marker,
        expectedRevision, newId, title: split.title.trim(), focus: split.focus,
      });
      setSplit(null);
      await onReload();
    } catch (e) {
      const error = e instanceof CommandError && e.failure.code === "file_changed"
        ? t("editor.splitSourceChanged")
        : e instanceof Error ? e.message : String(e);
      setSplit((current) => current && { ...current, busy: false, error });
    }
  }

  if (!entity) {
    return (
      <div className="flex-1 min-h-0 p-6 text-ink-muted text-sm">
        {t("editor.missingNamedEntity", { id: entityId })}
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Header: Titel + Modus + Suchen + Neu-laden. Zurück/Übersicht sitzen jetzt im
          globalen App-Header (siehe Datei-Kommentar oben). */}
      <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-line shrink-0">
        <div className="min-w-0 w-full">
          <h2 className="text-sm font-semibold text-ink break-words" title={displayTitle}>{displayTitle}</h2>
          <SaveStatusLine status={status} />
        </div>
        <button
          onClick={() => void flushSave()}
          disabled={status === "saved" || status === "conflict" || snapshot.isSaving}
          title={t("editor.saveTip")}
          className="text-xs px-2 py-1 rounded border border-line text-ink-secondary disabled:opacity-40"
        >{t("settings.save")}</button>
        <div className="flex items-center border border-line-strong rounded overflow-hidden shrink-0">
          <button
            onClick={() => setMode("edit")}
            title={t(entity?.type === "scene-version" ? "nav.editor" : "markdownEditor.edit")}
            aria-pressed={mode === "edit"}
            className={`px-2 py-1 text-xs inline-flex items-center gap-1 ${
              mode === "edit" ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary"
            }`}
          >
            <Pencil size={11} /> {t(entity?.type === "scene-version" ? "nav.editor" : "markdownEditor.edit")}
          </button>
          <button
            onClick={() => setMode("preview")}
            title={t("markdownEditor.preview")}
            aria-pressed={mode === "preview"}
            className={`px-2 py-1 text-xs inline-flex items-center gap-1 ${
              mode === "preview" ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary"
            }`}
          >
            <Eye size={11} /> {t("markdownEditor.preview")}
          </button>
          <button
            onClick={() => setMode("overview")}
            title={t("overview.tip")}
            aria-pressed={mode === "overview"}
            className={`px-2 py-1 text-xs inline-flex items-center gap-1 ${
              mode === "overview" ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary"
            }`}
          >
            <LayoutList size={11} /> {t("overview.label")}
          </button>
        </div>
        <button
          onClick={toggleSearch}
          title={t("editor.searchTip")}
          aria-label={t("editor.search")}
          aria-pressed={searchOpen}
          className={`w-7 h-7 rounded inline-flex items-center justify-center shrink-0 ${
            searchOpen ? "text-ink bg-surface-1" : "text-ink-muted hover:text-ink hover:bg-surface-1"
          }`}
        >
          <Search size={15} />
        </button>
        <button
          onClick={manualRefresh}
          disabled={refreshing}
          title={t("editor.reloadTip")}
          aria-label={t("app.reload")}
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
          <span className="text-ink-secondary">{t("editor.splitHint", { words: t("story.words", { count: split.words, formatted: split.words.toLocaleString(i18n.resolvedLanguage) }) })}</span>
          <input
            autoFocus
            value={split.title}
            onChange={(e) => setSplit({ ...split, title: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Escape" && !split.busy) setSplit(null); }}
            disabled={split.busy}
            placeholder={t("writing.newSceneTitle")}
            aria-label={t("writing.newSceneTitle")}
            className="min-w-48 flex-1 rounded border border-line bg-surface-0 px-2 py-1 text-ink"
          />
          <label className="flex items-center gap-1 text-ink-muted">
            {t("editor.focus")}
            <select
              value={split.focus}
              disabled={split.busy}
              onChange={(e) => setSplit({ ...split, focus: e.target.value })}
              className="rounded border border-line bg-surface-0 px-1 py-1 text-ink"
            >
              <option value="">{t("editor.sameFocus")}</option>
              {characters.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </label>
          <button type="submit" disabled={!split.title.trim() || split.busy} className="rounded border border-line-strong px-2 py-1 text-ink disabled:opacity-40">
            {t(split.busy ? "editor.splitting" : "editor.split")}
          </button>
          <button type="button" onClick={() => setSplit(null)} disabled={split.busy} className="text-ink-muted hover:text-ink-secondary">{t("app.cancel")}</button>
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
            {t("editor.externalChange")}
          </span>
          <button
            disabled={snapshot.isSaving}
            onClick={adoptExternalChange}
            className="text-amber-200 hover:text-amber-100 underline underline-offset-2 shrink-0"
          >
            {t("draft.useExternal")}
          </button>
          <button
            disabled={snapshot.isSaving}
            onClick={dismissExternalChange}
            className="text-ink-muted hover:text-ink-secondary underline underline-offset-2 shrink-0"
          >
            {t("draft.keepLocal")}
          </button>
        </div>
      )}

      {externalChange !== null && (
        <details className="text-xs px-4 py-2 border-b border-line shrink-0">
          <summary className="cursor-pointer text-amber-300">{t("draft.viewExternal")}</summary>
          <pre className="whitespace-pre-wrap max-h-48 overflow-auto mt-2 text-ink-secondary">{externalChange || t("draft.emptyText")}</pre>
          <p className="text-ink-muted mt-2">{t("editor.externalChoices")}</p>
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
                  localSearch={searchToOpen}
                  beatsSearchRef={beatsSearchRef}
                  proseSearchRef={proseSearchRef}
                  onSearchFieldFocus={(field) => { lastSearchField.current = field; }}
                  onSearchOpenChange={reportEditorSearch}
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
                  onSearchOpenChange={(open) => reportEditorSearch("body", open)}
                  value={body.slice(hiddenLead.length)}
                  onChange={(value) => handleChange(hiddenLead + value)}
                  autoFocus
                  className="h-full w-full"
                  placeholder={t("markdownEditor.placeholder")}
                  initialScrollAnchor={initialScrollAnchor}
                  onScrollAnchorChange={onScrollAnchorChange}
                  localSearch={searchToOpen}
                  initialSelection={initialSelection}
                  onSelectionChange={onSelectionChange}
                  firstLineOffset={entityFrontmatterLines + (hiddenLead ? 1 : 0)}
                />
              )}
            </div>
          </div>
        </div>
      ) : (
        <ReadingSearch
          open={readingSearchOpen}
          onClose={closeReadingSearch}
          focusRequest={readingSearchFocus}
          localSearch={searchToOpen}
          searchRef={readingSearchRef}
          view={mode}
          className={`flex-1 min-h-0 w-full overflow-auto p-6 ${mode === "preview" ? "bg-surface-0 text-sm text-ink-secondary" : ""}`}
        >
          <div key={mode} className="max-w-3xl mx-auto">
            {mode === "overview" ? <EntityOverview
              entity={entity}
              entities={entities}
              edges={edges}
              bodies={bodies}
              revisions={revisions}
              storyPath={storyPath}
              onReload={onReload}
              onNavigateToEntity={onNavigateToEntity}
              versionBody={body}
              versionParts={sceneVersionParts}
            /> : body.trim() ? <VersionPreview body={body} structured={!!sceneVersionParts} /> : <p className="text-ink-faint">{t("markdownEditor.emptyPreview")}</p>}
          </div>
        </ReadingSearch>
      )}

      {recoveryError && (
        <div className="text-amber-400 text-xs px-4 py-2 border-t border-line">
          {t("draft.recoveryError", { detail: recoveryError })}
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 text-red-400 text-xs px-4 py-2 border-t border-line">
          <AlertCircle size={12} className="shrink-0" />
          <span className="flex-1">{t("editor.saveError", { detail: draftErrorMessage(error, t) })}</span>
          <button
            onClick={() => flushSave()}
            className="text-ink-secondary hover:text-ink underline underline-offset-2 shrink-0"
          >
            {t("draft.retry")}
          </button>
        </div>
      )}
    </div>
  );
}

function VersionPreview({ body, structured }: { body: string; structured: boolean }) {
  const fields = structured ? sceneVersionFieldRanges(body) : null;
  if (!fields) return <div data-search-field="body">{renderMarkdown(body)}</div>;
  const { beats, prose } = fields;
  return (
    <>
      {renderMarkdown(body.slice(0, beats.start))}
      <div data-search-field="beats">{renderMarkdown(body.slice(beats.start, beats.end))}</div>
      {renderMarkdown(body.slice(beats.end, prose.start))}
      <div data-search-field="prose">{renderMarkdown(body.slice(prose.start, prose.end))}</div>
      {renderMarkdown(body.slice(prose.end))}
    </>
  );
}

function SaveStatusLine({ status }: { status: DraftStatus }) {
  const { t } = useTranslation();
  const label = t(status === "error" ? "editor.unsaved" : `draft.${status}`);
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
