import type { LocalSearchState, TextMatchTarget } from "../lib/textSearch";
import { useTranslation } from "react-i18next";
/** EditorView — eingebettete Editor-Sicht (ersetzt den Hauptbereich), damit das
 *  globale Chat-Panel rechts sichtbar bleibt. Bearbeitet den Body einer
 *  Entität (Szene, Charakter, Ort, Konzept, Kapitel-Notizen, Dokument) als
 *  einen Text. Eine Szene hat dazu "Neu schreiben" und das Teilen an
 *  Trennlinien (SceneTextEditor) sowie Beats und Notizen als Tabs der
 *  Seitenleiste (SceneFieldTab), die eigene Dateien und Entwürfe haben.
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

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "../runtime/tauri";
import { SearchQuery } from "@codemirror/search";
import { Text } from "@codemirror/state";
import { AlertCircle, AudioLines, Check, Eye, ListOrdered, Loader2, Highlighter, StickyNote, Pencil, RefreshCw, Rows3, Scissors, Search, LayoutList } from "lucide-react";
import { renderMarkdown } from "../lib/markdown";
import type { BeatConfig } from "../lib/beatLines";
import { useCharacterColors } from "../lib/characterColors";
import { beatName, characterNamed, hitWithBeats, hitWithoutBeats, proseOf, sceneFlow } from "../lib/inlineBeats";
import { sceneNeighbours } from "../lib/sceneNeighbours";
import { splitMarkers } from "../lib/sceneSplit";
import { editorDraftStore, type DraftStatus } from "../lib/draftStore";
import { editorDraftKey } from "../lib/editorDraft";
import { CommandError, draftErrorMessage } from "../lib/commandError";
import { resolveEditorEntity } from "../lib/editorEntity";
import { hiddenLead, scenePartKey } from "../lib/sceneText";
import { useSideTextDraft } from "../hooks/useSceneTexts";
import CodeMirrorEditor, { type CodeMirrorEditorHandle, type Selection } from "./CodeMirrorEditor";
import SceneTextEditor from "./SceneTextEditor";
import { ReadAloudButton } from "./ReadAloud";
import ReadingProse from "./ReadingProse";
import { PronunciationForm } from "./Pronunciation";
import { useReadAloudEnabled } from "../lib/readAloud";
import { wordAt } from "../lib/pronunciation";
import { rangeToRead } from "../lib/speech";
import { useSceneContextRailTabs } from "./SceneContextRail";
import RemarksTab, { useRemarks } from "./RemarksTab";
import SceneFieldTab from "./SceneFieldTab";
import SceneFlowTab, { createCursorPlace } from "./SceneFlowTab";
import { usePassageMoves, type SceneTextChange } from "../hooks/usePassageMoves";
import EntityOverview from "./EntityOverview";
import ChapterReading from "./ChapterReading";
import ReadingSearch, { type ReadingSearchHandle } from "./ReadingSearch";
import { storedEditorMode, storeEditorMode, type EditorMode } from "../lib/editorMode";
import { splitSceneId } from "../lib/outlineMove";
import { requestSidePanelTab, usePublishSidePanelTabs, type SidePanelTab } from "../lib/sidePanel";
import type { Entity, Edge } from "../types";

const HIDE_BEATS_KEY = "sweb.hideInlineBeats";

// The reading modes show a scene without its beats, so the same hit has another
// number there. A hit inside a beat exists only in the editor.
function translateHit(search: LocalSearchState, text: string, translate: typeof hitWithBeats): LocalSearchState {
  if (search.occurrence === undefined || !text.includes("%%") || !search.query.valid) return search;
  const hits: number[] = [];
  const cursor = search.query.getCursor(Text.of(text.split("\n")));
  for (let hit = cursor.next(); !hit.done; hit = cursor.next()) hits.push(hit.value.from);
  return { ...search, occurrence: translate(text, hits, search.occurrence) };
}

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
  // Opens a scene's text to write, from a chapter's preview.
  onWrite?: (editorId: string) => void;
  // Changes when App wants the stored mode shown, also for the open entry.
  modeRequest?: number;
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
  onWrite,
  modeRequest,
  initialScrollAnchor,
  onScrollAnchorChange,
  textMatchTarget,
  onTextMatchConsumed,
  initialSelection,
  onSelectionChange,
}: Props) {
  const { entity, displayTitle } = resolveEditorEntity(entities, entityId);
  const scene = entity?.type === "scene" ? entity : null;
  const { t, i18n } = useTranslation();
  const initialRevision = revisions[entityId] ?? null;
  const initialBody = entity ? bodies[entityId] ?? "" : "";
  const entityFrontmatterLines = entity ? frontmatterLines[entityId] ?? 0 : 0;

  const [draft] = useState(() => editorDraftStore.open(storyPath, entityId, initialBody, initialRevision));
  const [snapshot, setSnapshot] = useState(() => draft.snapshot());
  const { body, status, error, externalChange, recoveryError } = snapshot;
  const lead = hiddenLead(body);
  const text = body.slice(lead.length);
  // Remembered across texts (see lib/editorMode.ts).
  const [mode, setModeState] = useState<EditorMode>(() => storedEditorMode(entity?.type));
  const [localSearch, setLocalSearch] = useState<LocalSearchState>();
  const globalSearch = useMemo<LocalSearchState | undefined>(() => textMatchTarget && ({
    query: new SearchQuery({ search: textMatchTarget.query, literal: true }),
    occurrence: textMatchTarget.occurrence,
  }), [textMatchTarget]);
  // Hits from outside count in the text with its beats, as the editor does.
  const globalSearchHere = useMemo(() => globalSearch && scene && mode !== "edit" ? translateHit(globalSearch, text, hitWithoutBeats) : globalSearch,
    // Only for the moment a hit is opened; later edits do not move it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [globalSearch, mode]);
  const searchToOpen = globalSearchHere ?? localSearch;
  const [readingSearchOpen, setReadingSearchOpen] = useState(false);
  const [readingSearchFocus, setReadingSearchFocus] = useState(0);
  // The word whose pronunciation is being corrected; null while none is.
  const [pronouncing, setPronouncing] = useState<string | null>(null);
  const story = entities.find((e) => e.type === "story");
  const readAloud = useReadAloudEnabled();
  const editorRef = useRef<CodeMirrorEditorHandle>(null);
  const readingSearchRef = useRef<ReadingSearchHandle>(null);
  const [editorSearchOpen, setEditorSearchOpen] = useState(false);
  const searchOpen = mode === "edit" ? editorSearchOpen : readingSearchOpen;

  const setMode = (next: EditorMode) => {
    if (next === mode) return;
    if (mode === "edit") {
      const current = editorRef.current?.getSearch();
      const search: LocalSearchState | undefined = current && { ...current, field: scene ? "prose" : "body" };
      setLocalSearch(search && scene ? translateHit(search, text, hitWithoutBeats) : search);
      setReadingSearchOpen(!!search);
    } else if (next === "edit") {
      const search = readingSearchRef.current?.getSearch();
      setLocalSearch(search && scene && search.field === "prose" ? translateHit(search, text, hitWithBeats) : search);
    }
    setModeState(next);
    storeEditorMode(next, entity?.type);
  };
  useEffect(() => {
    setMode(storedEditorMode(entity?.type));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modeRequest]);
  function openReadingSearch() {
    setReadingSearchOpen(true);
    setReadingSearchFocus((current) => current + 1);
  }
  function closeReadingSearch() {
    setReadingSearchOpen(false);
    setLocalSearch(undefined);
  }
  // One search button for all three modes.
  function toggleSearch() {
    if (mode !== "edit") {
      if (readingSearchOpen) closeReadingSearch();
      else openReadingSearch();
    } else if (editorSearchOpen) {
      setLocalSearch(undefined);
      editorRef.current?.closeSearch();
    } else {
      editorRef.current?.openSearch();
    }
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
    const inBeat = globalSearch.occurrence !== undefined && globalSearchHere?.occurrence === undefined;
    setLocalSearch(inBeat ? globalSearch : globalSearchHere);
    if (inBeat) setModeState("edit");
    else if (mode !== "edit") setReadingSearchOpen(true);
    // The match is in the chapter's own text, which its preview leaves out.
    if (entity?.type === "chapter" && mode === "preview") setMode("overview");
    onTextMatchConsumed?.();
  }, [mode, globalSearch, globalSearchHere, onTextMatchConsumed]);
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
      if (expectedRevision === null) throw { code: "revision_missing" };
      const receipt = await invoke<{ modified_at: string; revision: string }>("update_entity_body", { path: storyPath, entity, body: currentBody, expectedRevision });
      onContentSaved(storyPath, entityId, currentBody, receipt.modified_at, receipt.revision);
      return receipt.revision;
    });
  }, [draft, entity, entityId, storyPath, onContentSaved]);

  useEffect(() => { draft.observe(initialBody, initialRevision); }, [draft, initialBody, initialRevision]);

  function handleChange(value: string) { draft.edit(lead + value); }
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

  // Seitenleisten-Tabs (Kontext/Pfad) nur bei einer Szene. Die Hooks müssen
  // unbedingt (vor jedem Return) aufgerufen werden; `sceneId: null` lässt
  // useSceneContextRailTabs bewusst leer zurückkehren.
  const railTabs = useSceneContextRailTabs({
    sceneId: scene?.id ?? null,
    entities,
    edges,
    bodies,
    revisions,
    storyPath,
    onReload,
    onNavigateToEntity,
  });
  // Beats und Notizen leben neben dem Text in der Seitenleiste.
  const sideText = { storyPath, scene, bodies, revisions, onReload, onContentSaved };
  const { draft: beatsDraft } = useSideTextDraft({ ...sideText, part: "beats" });
  const { draft: notesDraft } = useSideTextDraft({ ...sideText, part: "notes" });
  const { draft: remarksDraft } = useSideTextDraft({ ...sideText, part: "remarks" });
  const remarks = useRemarks(remarksDraft);
  const scenes = useMemo(() => entities.filter((e) => e.type === "scene"), [entities]);
  const beatsLines = frontmatterLines[scenePartKey(entityId, "beats")] ?? 0;
  const notesLines = frontmatterLines[scenePartKey(entityId, "notes")] ?? 0;

  // Beats in the text itself, and the overview they make possible.
  const colors = useCharacterColors(entities, edges);
  const characters = useMemo(() => entities.filter((e) => e.type === "character"), [entities]);
  const [beatsHidden, setBeatsHidden] = useState(() => window.localStorage.getItem(HIDE_BEATS_KEY) === "1");
  function hideBeats(hidden: boolean) {
    setBeatsHidden(hidden);
    window.localStorage.setItem(HIDE_BEATS_KEY, hidden ? "1" : "0");
  }
  const sceneFocus = scene?.focus;
  const neighbours = useMemo(() => scene ? sceneNeighbours(entities, scene.id) : {}, [entities, scene]);
  // Moving passages to the neighbouring scenes, from the flow tab or a beat.
  const changeTextsRef = useRef<SceneTextChange>(async () => null);
  const changeTexts = useCallback<SceneTextChange>((ids, change, checkpoint) => changeTextsRef.current(ids, change, checkpoint), []);
  const moves = usePassageMoves(characters, changeTexts);
  // A key that would take several passages along asks first: pressing it again moves them.
  const askedMove = useRef<string | null>(null);
  const moveFromBeatRef = useRef<(index: number, up: boolean, byKey: boolean) => void>(() => {});
  moveFromBeatRef.current = (index, up, byKey) => {
    const target = up ? neighbours.before : neighbours.after;
    if (!scene || !target) return;
    const flow = sceneFlow(text.replace(/\r\n?/g, "\n"), scene.focus, characters);
    const moved = up ? flow.slice(0, index + 1) : flow.slice(index);
    const asked = `${up}:${index}:${flow.length}`;
    if (byKey && moved.length > 1 && askedMove.current !== asked) {
      askedMove.current = asked;
      const words = moved.reduce((sum, entry) => sum + entry.words, 0);
      moves.tell(t(up ? "flow.askUp" : "flow.askDown", { count: moved.length, words, scene: target.title || target.id }));
      return;
    }
    askedMove.current = null;
    moves.move(scene, target, up, index);
  };
  const beforeTitle = neighbours.before ? neighbours.before.title || neighbours.before.id : undefined;
  const afterTitle = neighbours.after ? neighbours.after.title || neighbours.after.id : undefined;
  const beats = useMemo<BeatConfig>(() => ({
    characters: characters.map((c) => ({ id: c.id, title: c.title || c.id, name: beatName(characters, c), color: colors.get(c.id) })),
    resolve: (name) => characterNamed(characters, name)?.id,
    focus: sceneFocus,
    hidden: beatsHidden,
    onShow: () => hideBeats(false),
    labels: { placeholder: t("editor.emptyBeat"), focus: t("editor.beatFocus"), sameFocus: t("editor.beatSameFocus"), remove: t("editor.removeBeat") },
    moves: {
      flow: (shown) => sceneFlow(shown, sceneFocus, characters),
      before: beforeTitle,
      after: afterTitle,
      move: (index, up, byKey) => moveFromBeatRef.current(index, up, byKey),
      title: (up, count, words, scene) => count === 1
        ? t(up ? "flow.moveUpOne" : "flow.moveDownOne", { scene })
        : t(up ? "flow.moveUp" : "flow.moveDown", { count, words, scene }),
    },
  }), [characters, colors, sceneFocus, beatsHidden, beforeTitle, afterTitle, t]);
  // After the beats are shown again, the editor needs a frame to lay them out.
  const afterPaint = (action: () => void) => requestAnimationFrame(() => requestAnimationFrame(action));
  function addBeat() {
    if (!beatsHidden) return editorRef.current?.insertBeat();
    hideBeats(false);
    afterPaint(() => editorRef.current?.insertBeat());
  }
  const [cursor] = useState(() => createCursorPlace(initialSelection?.head));
  function rememberSelection(selection: Selection) {
    cursor.set(selection.head);
    onSelectionChange?.(selection);
  }
  const showLineRef = useRef<(line: number) => void>(() => {});
  showLineRef.current = (line) => {
    if (mode === "edit") return editorRef.current?.showLine(line);
    setMode("edit");
    // Later than the editor's own return to the last place (two frames).
    afterPaint(() => afterPaint(() => editorRef.current?.showLine(line)));
  };
  // Saves everything, makes a checkpoint and writes the new texts of several scenes
  // in one go (see hooks/usePassageMoves).
  changeTextsRef.current = async (ids, change, checkpoint) => {
    if (!await editorDraftStore.flushStory(storyPath)) throw new Error(t("flow.moveUnsaved"));
    const current = ids.map((id) => {
      const open = editorDraftStore.peek(storyPath, id);
      if (!open) return { id, body: bodies[id] ?? "", revision: revisions[id] ?? null };
      const { body } = open.snapshot();
      return { id, body, revision: open.savedRevisionFor(body) };
    });
    if (current.some((text) => !text.revision)) throw new Error(t("flow.moveUnsaved"));
    const earlier = Object.fromEntries(current.map((text) => [text.id, text.body]));
    const texts = change(earlier);
    if (!texts) return null;
    if (checkpoint) {
      try { await invoke("git_checkpoint", { path: storyPath, message: checkpoint }); }
      catch (e) { throw new Error(t("flow.moveCheckpointFailed", { detail: String(e) })); }
    }
    try {
      await invoke("replace_scene_texts", { path: storyPath, texts: current.map((text) => ({ scene: text.id, expectedRevision: text.revision, body: texts[text.id] })) });
    } catch (e) {
      if (e instanceof CommandError && e.failure.code === "file_changed") throw new Error(t("flow.moveChanged"));
      throw e;
    }
    await onReload();
    return earlier;
  };
  const onWriteRef = useRef(onWrite);
  onWriteRef.current = onWrite;

  const panelTabs = useMemo<SidePanelTab[]>(() => scene
    ? [
        ...railTabs,
        { id: "flow", label: t("flow.label"), icon: Rows3, render: () => (
          <SceneFlowTab key={scene.id} scene={scene} {...neighbours} draft={draft} bodies={bodies} characters={characters} colors={colors}
            cursor={cursor} onShowLine={(line) => showLineRef.current(line)} onOpenScene={(id) => onWriteRef.current?.(id)}
            moves={moves} />
        ) },
        { id: "beats", label: t("editor.beats"), icon: ListOrdered, render: () => <SceneFieldTab key="beats" field="beats" draft={beatsDraft} frontmatterLines={beatsLines} /> },
        { id: "notes", label: t("editor.notes"), icon: StickyNote, render: () => <SceneFieldTab key="notes" field="notes" draft={notesDraft} frontmatterLines={notesLines} /> },
        { id: "remarks", label: remarks.length ? `${t("editor.remarks")} ${remarks.length}` : t("editor.remarks"), icon: Highlighter, render: () => (
          <RemarksTab key={scene.id} draft={remarksDraft} textDraft={draft} scenes={scenes} sceneId={scene.id} bodies={bodies}
            onShowLine={(line) => showLineRef.current(line)} onOpenScene={(id) => onWriteRef.current?.(id)} />
        ) },
      ]
    : railTabs,
  [scene, neighbours, draft, bodies, characters, colors, cursor, moves, railTabs, beatsDraft, notesDraft, remarksDraft, remarks.length, scenes, beatsLines, notesLines, t]);
  usePublishSidePanelTabs("editor-scene-context", panelTabs);

  // "Neu schreiben": der bisherige Text bleibt im Editor zum Umschreiben
  // und Kürzen stehen; eine unveränderte Kopie kommt oben in die
  // Notizen und wird daneben gezeigt. Nichts geht verloren.
  function startRewrite() {
    const current = draft.snapshot().body.trim();
    if (!current) return;
    const date = new Date().toLocaleDateString("de-DE");
    const oldVersion = `### Alte Fassung (${date})\n\n${current}`;
    const notes = notesDraft.snapshot().body;
    const lead = hiddenLead(notes);
    notesDraft.edit(lead + (notes.trim() ? `${oldVersion}\n\n${notes.slice(lead.length)}` : oldVersion));
    requestSidePanelTab("notes");
  }

  function startSplit(marker: number, words: number, shownText: string) {
    if (split?.busy || draft.snapshot().body !== body
        || text.replace(/\r\n?/g, "\n") !== shownText) return;
    // The new scene starts with whoever is in focus at the divider.
    const line = splitMarkers(shownText)[marker]?.line ?? 0;
    const next = sceneFlow(shownText, scene?.focus, characters).find((entry) => entry.line > line);
    const focus = characters.some((c) => c.id === next?.focus) ? next!.focus : scene?.focus ?? "";
    setSplit({
      marker, words, sourceBody: body, revision: draft.savedRevisionFor(body),
      title: "", focus, busy: false, error: null,
    });
  }

  // Teilen ersetzt Dateien: erst den Text sichern, dann einen Sicherungspunkt;
  // scheitert eins davon, wird nichts geteilt.
  async function confirmSplit() {
    if (!split || !scene || !split.title.trim() || split.busy) return;
    setSplit({ ...split, busy: true, error: null });
    try {
      if (draft.snapshot().body !== split.sourceBody) throw new Error(t("editor.splitSourceChanged"));
      // The new scene gets a copy of the beats, so they go to disk as well.
      if (!await draft.flush() || !await beatsDraft.flush()) throw new Error(t("editor.splitFailed"));
      const expectedRevision = draft.savedRevisionFor(split.sourceBody);
      if (!expectedRevision || (split.revision !== null && split.revision !== expectedRevision)) {
        throw new Error(t("editor.splitSourceChanged"));
      }
      try {
        await invoke("git_checkpoint", { path: storyPath, message: `Vor dem Teilen der Szene „${scene.title}“` });
      } catch (e) {
        throw new Error(t("editor.splitCheckpointFailed", { detail: String(e) }));
      }
      if (draft.savedRevisionFor(split.sourceBody) !== expectedRevision) throw new Error(t("editor.splitSourceChanged"));
      const newId = splitSceneId(scene.id, split.title, entities.map((e) => e.id));
      await invoke("split_scene", {
        path: storyPath, sceneId: scene.id, marker: split.marker,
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
            title={t(scene ? "nav.editor" : "markdownEditor.edit")}
            aria-pressed={mode === "edit"}
            className={`px-2 py-1 text-xs inline-flex items-center gap-1 ${
              mode === "edit" ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary"
            }`}
          >
            <Pencil size={11} /> {t(scene ? "nav.editor" : "markdownEditor.edit")}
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

      {moves.notice && (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface-1 px-4 py-1.5 text-xs shrink-0">
          <span className={`min-w-0 flex-1 ${moves.notice.isError ? "text-red-400" : "text-ink-secondary"}`}>{moves.notice.message}</span>
          {moves.notice.undo && (
            <button type="button" disabled={moves.busy} onClick={moves.notice.undo} className="text-ink-secondary underline hover:text-ink disabled:opacity-40">{t("flow.undo")}</button>
          )}
          {moves.notice.target && onWrite && (
            <button type="button" onClick={() => onWrite(moves.notice!.target!.id)} className="text-ink-secondary underline hover:text-ink">{t("flow.openTarget")}</button>
          )}
          <button type="button" onClick={moves.dismiss} aria-label={t("flow.dismiss")} className="text-ink-faint hover:text-ink">×</button>
        </div>
      )}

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

      {pronouncing !== null && story && mode === "edit" && (
        <div className="border-b border-line bg-surface-1 px-4 py-2 shrink-0">
          <PronunciationForm key={pronouncing} story={story} storyPath={storyPath} word={pronouncing} onReload={onReload} onClose={() => setPronouncing(null)} />
        </div>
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
          aber deutlich sichtbar an der umrandeten Box von SceneTextEditor. */}
      {mode === "edit" ? (
        <div className="flex-1 min-h-0 w-full flex">
          <div className="flex-1 min-h-0 flex p-6">
            <div className="w-full max-w-3xl h-full">
              {scene ? (
                <SceneTextEditor
                  value={text}
                  onChange={handleChange}
                  initialScrollAnchor={initialScrollAnchor}
                  onScrollAnchorChange={onScrollAnchorChange}
                  localSearch={searchToOpen}
                  editorRef={editorRef}
                  onSearchOpenChange={setEditorSearchOpen}
                  initialSelection={initialSelection}
                  onSelectionChange={rememberSelection}
                  firstLineOffset={entityFrontmatterLines + (lead ? 1 : 0)}
                  beats={beats}
                  onInsertBeat={addBeat}
                  onToggleBeats={() => hideBeats(!beatsHidden)}
                  onRewrite={startRewrite}
                  onSplitMarker={startSplit}
                  sceneId={scene.id}
                  remarks={remarks}
                >
                  {text.trim() && (
                    <ReadAloudButton
                      what={`scene:${scene.id}`}
                      title={t("readAloud.sceneTip")}
                      // The editor counts a line break as one character.
                      sections={() => {
                        const written = text.replace(/\r\n?/g, "\n");
                        return [{ label: scene.title, text: written, scene: scene.id, ...rangeToRead(written, editorRef.current?.getSelection()) }];
                      }}
                    />
                  )}
                  {readAloud && story && text.trim() && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setPronouncing(wordAt(text.replace(/\r\n?/g, "\n"), editorRef.current?.getSelection()))}
                      title={t("pronunciation.tip")}
                      className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-ink-faint hover:text-ink-secondary"
                    >
                      <AudioLines size={11} /> {t("pronunciation.title")}
                    </button>
                  )}
                </SceneTextEditor>
              ) : (
                <CodeMirrorEditor
                  ref={editorRef}
                  onSearchOpenChange={setEditorSearchOpen}
                  value={text}
                  onChange={handleChange}
                  autoFocus
                  className="h-full w-full"
                  placeholder={t("markdownEditor.placeholder")}
                  initialScrollAnchor={initialScrollAnchor}
                  onScrollAnchorChange={onScrollAnchorChange}
                  localSearch={searchToOpen}
                  initialSelection={initialSelection}
                  onSelectionChange={onSelectionChange}
                  firstLineOffset={entityFrontmatterLines + (lead ? 1 : 0)}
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
              sceneTexts={{ text: body, beats: beatsDraft.snapshot().body, notes: notesDraft.snapshot().body }}
            /> : entity.type === "chapter" ? <ChapterReading chapter={entity} entities={entities} bodies={bodies} onWrite={onWrite} />
              : (scene ? proseOf(body) : body).trim() ? <>
                {scene && (
                  <div className="mb-3 flex justify-end">
                    <ReadAloudButton what={`scene:${scene.id}`} sections={() => [{ label: scene.title, text: body, scene: scene.id }]} />
                  </div>
                )}
                {scene
                  ? <ReadingProse scene={scene.id} text={proseOf(body)} />
                  : <div data-search-field="body">{renderMarkdown(body)}</div>}
              </> : <p className="text-ink-faint">{t("markdownEditor.emptyPreview")}</p>}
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
