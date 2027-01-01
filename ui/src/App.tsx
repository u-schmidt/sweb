import type { TextMatchTarget } from "./lib/textSearch";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke, listen, isMacTauriWindow } from "./runtime/tauri";
import { editorDraftStore } from "./lib/draftStore";
import { editorDraftKey, patchDraftSave, StoryLoadScope, type StorySnapshot } from "./lib/editorDraft";
import { resolveEditorEntity } from "./lib/editorEntity";
import { isOutlineText, openSideTexts } from "./lib/deskEntry";
import { draftTexts, needsMigration, parseScenePart, withSceneTextIds } from "./lib/sceneText";
import { requestSidePanelTab } from "./lib/sidePanel";
import { FolderOpen, Plus, Loader2, RefreshCw, Search, X, PanelRight } from "lucide-react";
import NavHistoryButtons from "./components/NavHistoryButtons";
import { EMPTY_HISTORY, pushStation, stepBack, stepForward, type NavEntry, type NavHistory } from "./lib/navHistory";
import Sidebar from "./components/Sidebar";
import SidePanel from "./components/SidePanel";
import CommandPalette from "./components/CommandPalette";
import StoryPage from "./components/StoryPage";
import TimelinePage from "./components/TimelinePage";
import CharactersPage from "./components/CharactersPage";
import LocationsPage from "./components/LocationsPage";
import ManuscriptView from "./components/ManuscriptView";
import ConceptsPage from "./components/ConceptsPage";
import GlossaryPage from "./components/GlossaryPage";
import SettingsPage from "./components/SettingsPage";
import { TabletIndicator } from "./components/TabletSettingsSection";
import { SceneTitlesContext } from "./components/chat/EntityDiffView";
import HistoryPage from "./components/HistoryPage";
import MigrationPage from "./components/MigrationPage";
import ImagesPage from "./components/ImagesPage";
import { ImageUsageContext } from "./hooks/useImageUsage";
import { ImageFramesContext, useStoryImageFrames } from "./hooks/useImageFrames";
import { ImagePoolContext, OpenImageInBilderContext } from "./hooks/imagePoolContext";
import { buildImageUsage } from "./lib/imageUsage";
import EditorView from "./components/EditorView";
import { ReadingBar } from "./components/ReadAloud";
import { reader, setPronunciation } from "./lib/readAloud";
import WritingDesk, { firstDeskTarget } from "./components/WritingDesk";
import type { Selection } from "./components/CodeMirrorEditor";
import type { Settings, StoryData } from "./types";
import { imageContextSummary, imageContextText, type ChatImage } from "./lib/chatImageContext";
import { useCullUsageSync } from "./hooks/useCullUsageSync";
import { storedEditorMode, storeEditorMode } from "./lib/editorMode";

// Menschenlesbare Labels für den Chat-Kontext ("Ansicht: …") — die internen
// View-Keys (siehe Sidebar.tsx NAV_ITEMS) sind für den Agenten-Kontext sonst
// kryptisch ("characters" statt "Charaktere").
// Kleiner Helfer für die vier Seitenleisten-Layout-Booleans unten (sichtbar/
// eingeklappt fürs ganze Panel + je Sektion) — alle vier folgen demselben
// Muster (useState + Schreiben in localStorage bei jeder Änderung), das
// railOpen vorher schon einzeln hatte; hier nur einmal geschrieben statt
// vier Mal dupliziert.
function usePersistedBoolean(key: string, defaultValue: boolean): [boolean, () => void] {
  const [value, setValue] = useState<boolean>(() => {
    const raw = window.localStorage.getItem(key);
    return raw === null ? defaultValue : raw === "1";
  });
  function toggle() {
    setValue((prev) => {
      const next = !prev;
      window.localStorage.setItem(key, next ? "1" : "0");
      return next;
    });
  }
  return [value, toggle];
}

const VIEW_LABELS: Record<string, string> = {
  story: "Story",
  manuscript: "Manuskript",
  timeline: "Timeline",
  locations: "Orte",
  characters: "Charaktere",
  concepts: "Konzepte",
  glossary: "Glossar",
  images: "Bilder",
  settings: "Einstellungen",
  history: "Verlauf",
  editor: "Schreiben",
};

const DESK_RESUME_KEY = "sweb.deskLastText:";

// Einmal beim Modul-Laden ermittelt (ändert sich nicht zur Laufzeit): reserviert
// in der Kopfzeile Platz für die nativen macOS-Traffic-Lights, die dank
// titleBarStyle "Overlay" (tauri.conf.json) über dem Inhalt schweben.
const RESERVE_TRAFFIC_LIGHTS = isMacTauriWindow();

function App({ startupSettings }: { startupSettings: Settings | null }) {
  const { t } = useTranslation();
  const viewLabel = (view: string) => t(`nav.${view}`, { defaultValue: view });
  const [loadedStory, setLoadedStory] = useState<StorySnapshot | null>(null);
  const [storyPath, setStoryPath] = useState<string | null>(null);
  const [, setDraftRevision] = useState(0);
  useEffect(() => editorDraftStore.subscribe(() => setDraftRevision((n) => n + 1)), []);
  const unsavedDrafts = editorDraftStore.unsaved(storyPath ?? "");
  useEffect(() => {
    const saveNow = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s" && storyPath) {
        event.preventDefault();
        void editorDraftStore.flushStory(storyPath);
      }
    };
    window.addEventListener("keydown", saveNow);
    return () => window.removeEventListener("keydown", saveNow);
  }, [storyPath]);
  const loadScope = useRef(new StoryLoadScope());
  // Never pair a newly selected root with entities/bodies from the previous story.
  const story = loadedStory?.path === storyPath ? loadedStory.data : null;
  function selectStory(path: string) {
    loadScope.current.select(path);
    setStoryPath(path);
  }

  useEffect(() => {
    if (loadedStory?.path !== storyPath) return;
    const texts = draftTexts(loadedStory.data);
    editorDraftStore.restoreStory(loadedStory.path, texts.bodies, texts.revisions);
  }, [loadedStory, storyPath]);
  // Der Story-Pfad in der Sicht des Agenten (Container-Pfad, über die
  // konfigurierten agent_path_mappings umgerechnet). Wird bei jeder
  // storyPath-Änderung neu geladen; ohne Mappings = identisch zu storyPath.
  const [agentStoryPath, setAgentStoryPath] = useState<string | null>(null);
  // The image selected on the Bilder page, reported by ImagesPage.
  const [chatImage, setChatImage] = useState<ChatImage | null>(null);
  // Rechnet den Story-Pfad in den Agenten-Pfad um (Docker-Mount-Mapping).
  useEffect(() => {
    if (!storyPath) {
      setAgentStoryPath(null);
      return;
    }
    invoke<string>("resolve_agent_story_path", { path: storyPath })
      .then(setAgentStoryPath)
      .catch(() => setAgentStoryPath(storyPath));
  }, [storyPath]);
  // Git-Sicherheitsnetz: einmal pro Story-Öffnen sicherstellen, dass ein
  // lokales Git-Repo existiert (idempotent, siehe versioning::ensure_repo).
  // Fire-and-forget — blockiert das Öffnen der Story nicht; ob die Funktion
  // überhaupt aktiv ist (git_versioning_enabled), entscheidet das Backend
  // selbst, damit hier keine zusätzliche Settings-Ladelogik nötig ist.
  useEffect(() => {
    if (!storyPath) return;
    invoke("git_init_story", { path: storyPath }).catch((e) => console.warn("git_init_story fehlgeschlagen:", e));
  }, [storyPath]);
  const [imagePoolPath, setImagePoolPath] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [currentView, setCurrentView] = useState("story");
  // Globale Suche (Cmd/Ctrl+K) — siehe CommandPalette.tsx.
  const [paletteOpen, setPaletteOpen] = useState(false);
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  // Globaler Ladezustand für den Header-Indikator (null = nichts lädt).
  const [loading, setLoading] = useState<
    { key: "app.loadingStory" } | { text: string } | null
  >(null);
  const setImagePoolLoading = useCallback((text: string | null) => {
    setLoading(text === null ? null : { text });
  }, []);
  const [refreshing, setRefreshing] = useState(false);
  // Zählt bei jedem manuellen Refresh hoch -- Views mit einem eigenen,
  // von `entities`/`bodies` entkoppelten Fetch (aktuell nur TimelinePage,
  // siehe full_timeline dort) hängen ihren Lade-Effect zusätzlich an diesen
  // Wert, um auch bei einem reinen Prop-Refresh neu zu laden.
  const [reloadSignal, setReloadSignal] = useState(0);
  // Modal für "Neue Story": fragt den Titel ab, danach Ordner wählen + anlegen.
  const [newStoryOpen, setNewStoryOpen] = useState(false);
  // Seitenleiste (siehe SidePanel.tsx) — EIN Panel, EINE Spalte, zeigt immer
  // nur einen Tab (Chat oder einen von der aktiven Sicht beigesteuerten,
  // siehe lib/sidePanel.ts). Frühere Versionen stapelten Rail und Chat
  // gleichzeitig sichtbar übereinander bzw. hatten mehrere verschachtelte
  // Ein-/Ausklapp-Ebenen —
  // auf kleinen Bildschirmen war dafür zu wenig Platz, und die vielen
  // Zustände waren verwirrend. Jetzt genau EIN Sichtbarkeits-Boolean für
  // das ganze Panel; welcher Tab gezeigt wird, entscheidet SidePanel selbst.
  const [sidePanelOpen, toggleSidePanelOpen] = usePersistedBoolean("sweb.sidePanelOpen", true);
  // Chat-Sessions (Verlauf, Umschalten, Persistenz) leben vollständig in
  // ChatPanel selbst — pro Story gespeichert (siehe list_chat_sessions in
  // src-tauri/src/lib.rs), braucht deshalb keinen Zustand mehr hier oben.
  // Current focus belongs to its view; a scene must not leak into manuscript
  // or story context after navigation. Views report selection and clearing.
  const [focusedByView, setFocusedByView] = useState<Record<string, string | null>>({});

  // Zuletzt gewählte Entität PRO Sicht (view -> id), damit die Auswahl beim
  // Zurückwechseln zu einer Sicht erhalten bleibt statt auf das erste Element
  // zurückzufallen. Wird über dasselbe onFocusChange gefüllt wie oben.
  const [lastSelectedByView, setLastSelectedByView] = useState<Record<string, string>>({});

  // Cross-View-Deep-Link: eine Sicht will zu einer Entität in einer ANDEREN
  // Sicht springen (z.B. Orte-Detail -> eine dort verknüpfte Szene). Wechselt
  // die Sicht und reicht die Ziel-ID durch; die Zielseite konsumiert sie
  // (useEntityCrud/focusRequestId) und ruft onConsumeFocusRequest, um sie
  // wieder zu löschen.
  const [focusRequest, setFocusRequest] = useState<{ view: string; id: string } | null>(null);

  // Verlauf wie im Browser (siehe lib/navHistory.ts): jeder Sprung — Sidebar,
  // Link zu einer Entität, Editor öffnen — ist eine Station; Zurück/Vor gehen
  // sie ab. "editor" ist dabei nur eine View wie jede andere; die im Editor
  // offenen Entitäten stehen separat in `openEntityIds`/`activeEntityId`.
  // Gilt pro geöffneter Story.
  const [navHistory, setNavHistory] = useState<NavHistory>(EMPTY_HISTORY);
  useEffect(() => setNavHistory(EMPTY_HISTORY), [storyPath]);
  // Mehrere gleichzeitig offene Editor-Entitäten (Einfügereihenfolge, kein
  // Limit) plus die aktuell sichtbare davon. Getrennt vom Verlauf, weil ein
  // "Zurück" nicht zwangsläufig einen Tab schließt — es wechselt nur, welcher
  // gerade aktiv ist.
  const [openEntityIds, setOpenEntityIds] = useState<string[]>([]);
  const [activeEntityId, setActiveEntityId] = useState<string | null>(null);
  const [textMatch, setTextMatch] = useState<{ editorKey: string; target: TextMatchTarget } | null>(null);
  const clearTextMatch = useCallback(() => setTextMatch(null), []);
  const activeEditorKey = editorDraftKey(storyPath ?? "", activeEntityId ?? "");
  // "Schreiben" setzt bei der zuletzt offenen Szene bzw. dem zuletzt offenen
  // Kapitel dieser Story wieder an. Andere Texte (Charaktere, Orte, …) zählen
  // nicht, sie haben ihren eigenen Eintrag in der Sidebar (siehe deskEntry.ts).
  useEffect(() => {
    if (storyPath && story && activeEntityId && isOutlineText(story.entities, activeEntityId)) {
      window.localStorage.setItem(DESK_RESUME_KEY + storyPath, activeEntityId);
    }
  }, [storyPath, story, activeEntityId]);
  function deskResumeTarget(): string | null {
    if (!story) return null;
    // Older entries name a version file behind the scene.
    const stored = window.localStorage.getItem(DESK_RESUME_KEY + (storyPath ?? ""))?.split("::")[0];
    return stored && isOutlineText(story.entities, stored) ? stored : firstDeskTarget(story.entities);
  }

  // Die Entität, die in der aktuell sichtbaren Sicht gerade ausgewählt/offen
  // ist — wird beim Drilldown auf den Stack gelegt, damit "Zurück" genau dorthin
  // zurückspringen kann (nicht nur zur View, sondern zur selben Auswahl).
  function currentEntityId(): string | null {
    if (currentView === "editor") return activeEntityId;
    return lastSelectedByView[currentView] ?? null;
  }

  // Die aktuelle Station: Sicht plus die dort gerade gewählte Entität.
  function here(): NavEntry {
    return { view: currentView, entityId: currentEntityId() };
  }
  function recordJump(target: NavEntry) {
    setNavHistory((h) => pushStation(h, here(), target));
  }

  // Opening something in a certain mode. The count tells an editor that already
  // shows it to switch as well.
  const [modeRequest, setModeRequest] = useState(0);
  function requestEditorMode(...args: Parameters<typeof storeEditorMode>) {
    storeEditorMode(...args);
    setModeRequest((n) => n + 1);
  }

  function goToEntity(view: string, id: string) {
    // Scenes and chapters are looked at in Schreiben: a link to one opens its
    // overview there. One that no longer exists has no page to fall back to.
    if (view === "scenes" || view === "chapters") {
      const type = view === "scenes" ? "scene" : "chapter";
      if (!story?.entities.some((e) => e.type === type && e.id === id)) return;
      requestEditorMode("overview", type);
      openEditor(id);
      return;
    }
    recordJump({ view, entityId: id });
    setFocusRequest({ view, id });
    setCurrentView(view);
  }

  // Öffnet den Editor für eine Entität und merkt sich den aktuellen Stand im
  // Verlauf (auch wenn man schon im Editor ist und zu einer weiteren
  // Entität weiterspringt, z.B. Szene -> Fokus-Charakter -> Location). Bereits
  // offene Entitäten werden nur aktiviert, nicht dupliziert; neue kommen ans
  // Ende der Tab-Leiste (Einfügereihenfolge). Beats, Notizen und die
  // Zusammenfassung einer Szene öffnen die Szene und zeigen sie dort.
  function openEditor(key: string) {
    const scenePart = parseScenePart(key);
    const entityId = scenePart?.sceneId ?? key;
    if (scenePart?.part === "summary") requestEditorMode("overview");
    else if (scenePart) requestSidePanelTab(scenePart.part);
    recordJump({ view: "editor", entityId });
    setOpenEntityIds((prev) => (prev.includes(entityId) ? prev : [...prev, entityId]));
    setActiveEntityId(entityId);
    setCurrentView("editor");
  }

  // Textwechsel innerhalb des Schreibtischs (Gliederung):
  // keine Station im Verlauf — Szene für Szene durchzugehen soll keine
  // Zurück-Kette aufbauen.
  function switchDeskEntity(entityId: string | null) {
    if (entityId) setOpenEntityIds((prev) => (prev.includes(entityId) ? prev : [...prev, entityId]));
    setActiveEntityId(entityId);
  }

  // Aktiviert einen bereits offenen Editor-Tab (Sidebar-Klick auf einen der
  // offenen Einträge) — anders als openEditor fügt es nichts Neues hinzu.
  function activateEntity(id: string) {
    recordJump({ view: "editor", entityId: id });
    setActiveEntityId(id);
    setCurrentView("editor");
  }

  // Schließt einen offenen Nebentext (× in der Sidebar). War er gerade aktiv,
  // übernimmt wieder die zuletzt offene Szene bzw. das Kapitel.
  function closeEntity(id: string) {
    setOpenEntityIds((prev) => prev.filter((eid) => eid !== id));
    if (activeEntityId === id) setActiveEntityId(deskResumeTarget());
  }

  // Manche Views haben ungespeicherte, debounced Änderungen (aktuell nur der
  // Editor, siehe EditorView) — die müssen VOR einem Sicht-Wechsel raus,
  // sonst gewinnt beim Unmount ein Race zwischen dem Autosave-Timeout und dem
  // Reload der Zielsicht. Statt dass jede View das selbst wissen muss, trägt
  // die aktuell aktive View hier optional eine Flush-Funktion ein; goBack/
  // goForward warten (generisch, ohne View-Sonderfall) darauf, bevor sie
  // navigieren. Views ohne ungespeicherten Zustand registrieren nichts.
  const beforeNavigateRef = useRef<(() => Promise<void>) | null>(null);
  function registerBeforeNavigate(fn: (() => Promise<void>) | null) {
    beforeNavigateRef.current = fn;
  }

  // Setzt beim Zurückspringen die aktive Editor-Entität wieder — falls sie
  // zwischenzeitlich per × in der Sidebar geschlossen wurde, kommt sie an das
  // Ende der Tab-Leiste zurück statt verloren zu bleiben.
  function restoreEditorEntity(id: string | null) {
    if (id) {
      setOpenEntityIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    }
    setActiveEntityId(id);
  }

  // Stellt eine Station wieder her: Sicht wechseln plus (falls vorhanden) die
  // dort gewählte Entität erneut fokussieren bzw. im Editor öffnen.
  function restoreStation(entry: NavEntry) {
    if (entry.view === "editor") {
      restoreEditorEntity(entry.entityId);
    } else if (entry.entityId) {
      setFocusRequest({ view: entry.view, id: entry.entityId });
    }
    setCurrentView(entry.view);
  }

  // Zurück/Vor um `steps` Stationen (die Liste am Knopf springt mehrere auf
  // einmal). Ungespeicherte Änderungen gehen vorher raus.
  async function goBack(steps = 1) {
    await beforeNavigateRef.current?.();
    const moved = stepBack(navHistory, here(), steps);
    if (!moved) return;
    setNavHistory(moved.history);
    restoreStation(moved.target);
  }
  async function goForward(steps = 1) {
    await beforeNavigateRef.current?.();
    const moved = stepForward(navHistory, here(), steps);
    if (!moved) return;
    setNavHistory(moved.history);
    restoreStation(moved.target);
  }

  // Wechsel der Top-Level-Sicht (Sidebar-Klick etc.): ebenfalls eine Station,
  // Zurück führt also wieder dorthin, wo man vorher war.
  function navigateToView(view: string) {
    let editorTarget = activeEntityId;
    if (view === "editor" && story && !(activeEntityId && isOutlineText(story.entities, activeEntityId))) {
      editorTarget = deskResumeTarget();
      switchDeskEntity(editorTarget);
    }
    recordJump({ view, entityId: view === "editor" ? editorTarget : lastSelectedByView[view] ?? null });
    setCurrentView(view);
  }

  // How a station is named in the back/forward tooltips and lists.
  function stationLabel(entry: NavEntry): string {
    const view = viewLabel(entry.view);
    if (!entry.entityId || !story) return view;
    const title = entry.view === "editor"
      ? resolveEditorEntity(story.entities, entry.entityId).displayTitle
      : story.entities.find((e) => e.id === entry.entityId)?.title;
    return title ? `${view}: ${title}` : view;
  }

  // ⌘[ / ⌘] and the mouse's back/forward buttons. In text fields and the
  // editor ⌘[ / ⌘] keep their own meaning (indent), so they are left alone there.
  const historyKeysRef = useRef({ goBack, goForward });
  historyKeysRef.current = { goBack, goForward };
  useEffect(() => {
    const editable = (target: EventTarget | null) =>
      target instanceof HTMLElement
      && (target.isContentEditable || target.closest("input, textarea, select, .cm-editor") !== null);
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey || editable(e.target)) return;
      if (e.key === "[") { e.preventDefault(); void historyKeysRef.current.goBack(); }
      if (e.key === "]") { e.preventDefault(); void historyKeysRef.current.goForward(); }
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) { e.preventDefault(); void historyKeysRef.current.goBack(); }
      if (e.button === 4) { e.preventDefault(); void historyKeysRef.current.goForward(); }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onMouse);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onMouse);
    };
  }, []);

  // Scroll- und Cursor-Position je Editor-Entität, damit "Zurück zum Editor"
  // (Sidebar) nicht nur zur richtigen Datei, sondern auch an dieselbe Stelle
  // zurückspringt. Ref statt State: die Editor-View liest sie nur beim
  // (Wieder-)Mounten, ein Re-Render pro Scroll-/Cursor-Event wäre reine
  // Verschwendung.
  const editorScrollRef = useRef<Record<string, number>>({});
  const editorSelectionRef = useRef<Record<string, Selection>>({});

  // Dieselbe Ref-statt-State-Begründung wie oben, für ManuscriptView (das
  // ganze Buch als EIN durchgehender Lesefluss, siehe dort) — EIN
  // Scroll-Wert, weil hier nur ein einziger Scroll-Bereich existiert.
  const manuscriptScrollRef = useRef<number>(0);
  // null = noch nie angefasst (seedet die erste Szene beim ersten Mount);
  // ein leeres Set ist ein eigener, gültiger Zustand ("alles zugeklappt"),
  // siehe die ausführliche Begründung in ManuscriptView.tsx.
  const manuscriptExpandedScenesRef = useRef<Set<string> | null>(null);

  // Auf das "story-changed"-Event hören: Wenn der Watcher eine .md-Änderung
  // meldet (z.B. der Agent hat im Hintergrund etwas geändert), die Story
  // automatisch neu laden. So wird die App live. reloadSignal muss hier
  // genauso hochgezählt werden wie beim manuellen Refresh (siehe refresh()
  // unten) -- sonst bleibt Views mit eigenem, von entities/bodies
  // entkoppeltem Fetch (aktuell nur TimelinePage/full_timeline) die
  // automatische Erkennung verwehrt, und nur der manuelle Button hilft.
  useEffect(() => {
    const unlisten = listen("story-changed", () => {
      if (storyPath) {
        loadStory(storyPath).then(() => setReloadSignal((s) => s + 1));
      }
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [storyPath]);

  // Die zuletzt geöffnete Story wiederherstellen, falls ein Pfad gespeichert ist.
  useEffect(() => {
    if (startupSettings?.image_pool_path) setImagePoolPath(startupSettings.image_pool_path);
    if (startupSettings?.last_story_path) {
      selectStory(startupSettings.last_story_path);
      void loadStory(startupSettings.last_story_path);
    }
  }, [startupSettings]);

  // Öffnet den nativen Ordner-Dialog und lädt die gewählte Story.
  async function openStory() {
    try {
      setError(null);
      const path = await invoke<string | null>("open_story");
      if (path) {
        selectStory(path);
        await loadStory(path);
      }
    } catch (e) {
      setError(String(e));
    }
  }

  async function createStory(title: string, path: string) {
    await invoke("create_story", { title, path });
    setNewStoryOpen(false);
    selectStory(path);
    await loadStory(path);
  }

  async function loadStory(path: string) {
    const generation = loadScope.current.begin(path);
    if (generation === null) return;
    setLoading({ key: "app.loadingStory" });
    try {
      setError(null);
      const result = await invoke<StoryData>("load_story", { path });
      if (loadScope.current.isCurrent(path, generation)) setLoadedStory({ path, data: withSceneTextIds(result) });
    } catch (e) {
      if (loadScope.current.isCurrent(path, generation)) setError(String(e));
    } finally {
      if (loadScope.current.isCurrent(path, generation)) setLoading(null);
    }
  }

  // Gegenstück zum kompletten `loadStory()`-Reload für einen reinen
  // Inhalts-Save (siehe EditorView.flushSave/onContentSaved): update_entity_body
  // hat bereits genau EINE Datei geschrieben und dabei bestätigt, dass sich
  // kein Referenz-Feld geändert hat (sonst hätte die Autosave-Quelle
  // EditorView es gar nicht anders senden können — sie editiert nur den Body,
  // nie die Entity-Felder). `entities`/`edges` bleiben deshalb unverändert;
  // nur `bodies`/`modified_at`/Revision für genau diesen einen Key werden gepatcht,
  // statt die ganze Story neu vom Backend zu lesen.
  function patchSavedBody(path: string, bodyKey: string, newBody: string, modifiedAt: string, revision: string) {
    setLoadedStory((prev) => patchDraftSave(prev, path, bodyKey, newBody, modifiedAt, revision));
  }

  // Manueller Refresh (Header-Button): lädt die Story neu, ohne dass der
  // Nutzer dafür die Sicht wechseln muss (bisher der einzige verlässliche
  // Weg, z.B. eine vom Agenten neu angelegte Szene in der aktuellen Sicht
  // zu sehen -- ein Sicht-Wechsel unmountet/remountet die Zielkomponente,
  // was ihre Daten ohnehin neu lädt). Der Datei-Watcher deckt die meisten
  // Fälle schon automatisch ab; dieser Button ist das manuelle Sicherheitsnetz
  // dafür (z.B. bei einer verpassten/verzögerten Watcher-Benachrichtigung).
  async function refresh() {
    if (!storyPath || refreshing) return;
    setRefreshing(true);
    try {
      await loadStory(storyPath);
      setReloadSignal((s) => s + 1);
    } finally {
      setRefreshing(false);
    }
  }

  // Öffnet den Datei-Dialog für den Bild-Pool und aktualisiert den Pfad.
  async function pickImagePool() {
    try {
      setError(null);
      const path = await invoke<string | null>("pick_image_pool");
      if (path) setImagePoolPath(path);
    } catch (e) {
      setError(String(e));
    }
  }

  // Gemeinsame Props für alle Master-Detail-Views (Szenen, Charaktere, Orte,
  // Kapitel, Konzepte). Vermeidet duplizierte Prop-Zeilen.
  const storyEntity = story?.entities.find((e) => e.type === "story");
  // Rückwärts-Index Bild -> Einträge, für die Bilder-Seite und den Picker
  // (siehe hooks/useImageUsage.ts).
  const storyEntities = story?.entities;
  const imageUsage = useMemo(() => buildImageUsage(storyEntities ?? []), [storyEntities]);
  const imageFrames = useStoryImageFrames(storyPath, reloadSignal);
  const imagePoolContext = useMemo(
    () => ({ imagePoolPath, onPickPool: pickImagePool, onLoading: setImagePoolLoading }),
    // pickImagePool is recreated every render but only reads current state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [imagePoolPath],
  );
  // Tell cull which images this story uses (only while cull runs).
  const cullUsage = useCullUsageSync(story ? storyEntity?.title ?? null : null, imageUsage);
  const storySlug = storyEntity?.slug ?? "";
  const entityViewProps = story
    ? {
        entities: story.entities,
        bodies: story.bodies,
        revisions: story.revisions,
        storyPath: storyPath ?? "",
        imagePoolPath,
        onPickImagePool: pickImagePool,
        onImagePoolLoading: setImagePoolLoading,
        onReload: () => loadStory(storyPath ?? ""),
        onFocusChange: (id: string | null) => {
          setFocusedByView(prev => ({ ...prev, [currentView]: id }));
          if (id) setLastSelectedByView((prev) => ({ ...prev, [currentView]: id }));
        },
        onNavigateToEntity: goToEntity,
        onOpenEditor: openEditor,
        focusRequestId: focusRequest && focusRequest.view === currentView ? focusRequest.id : undefined,
        onConsumeFocusRequest: () => setFocusRequest(null),
        initialSelectedId: lastSelectedByView[currentView] ?? null,
      }
    : null;

  // Der Kontext, den der Agent im Chat-Panel erhält: welche Sicht gerade aktiv
  // ist + welche Entität der Nutzer fokussiert hat. So weiß der Agent, woran
  // der Nutzer gerade arbeitet. Im Editor-View ist das die offene Editor-Datei
  // (letzter Stack-Eintrag), nicht die in der Hauptansicht fokussierte Entität.
  const focusedKey = focusedByView[currentView];
  const focused = focusedKey && story ? resolveEditorEntity(story.entities, focusedKey).entity : null;
  const editorResolution = currentView === "editor" && activeEntityId && story
    ? resolveEditorEntity(story.entities, activeEntityId) : null;
  const editorEntity = editorResolution?.entity;
  // Unabhängig von currentView (anders als editorEntity oben): die
  // Sidebar-Einträge der offenen Nebentexte sollen auch sichtbar bleiben,
  // während man gerade eine ANDERE Sicht durchsucht — genau dafür sind sie da.
  // Szenen und Kapitel stehen in der Gliederung und nicht hier.
  const openEditorEntities = story
    ? openSideTexts(story.entities, openEntityIds).map((text) => ({
        ...text,
        active: currentView === "editor" && text.id === activeEntityId,
      }))
    : [];
  // The image selected on the Bilder page goes with every chat message while
  // that page is open (see lib/chatImageContext.ts).
  const shownChatImage = currentView === "images" ? chatImage : null;
  const chatContextLine = [
    `Ansicht: ${VIEW_LABELS[currentView] ?? (currentView === "editor" ? "Schreiben" : currentView)}`,
    storyEntity ? `Story: ${storyEntity.title}` : null,
    // Der Story-Pfad, den der Agent sehen kann (Container-Pfad, über die
    // konfigurierten agent_path_mappings umgerechnet). So muss der Agent
    // nicht mehr raten, wo die Story liegt.
    storyPath ? `Story-Pfad: ${agentStoryPath ?? storyPath}` : null,
    editorEntity
      ? `Offene Datei: ${editorEntity.type} "${editorResolution?.displayTitle}" (${editorEntity.id})`
      : focused
        ? `Fokussierte Entität: ${focused.type} "${focused.title}" (${focused.id})`
        : null,
  ]
    .filter(Boolean)
    .join(" | ");
  const chatContext = shownChatImage ? `${chatContextLine}\n\n${imageContextText(shownChatImage)}` : chatContextLine;

  const chatContextSummary = [
    t("app.viewContext", { view: viewLabel(currentView) }),
    storyEntity ? `Story: ${storyEntity.title}` : null,
    editorEntity ? t("app.textContext", { title: editorResolution?.displayTitle }) : focused ? t("app.selectionContext", { title: focused.title }) : null,
    shownChatImage ? t("app.imageContext", { image: imageContextSummary(shownChatImage) }) : null,
  ].filter((line): line is string => line !== null);
  const chatContextDetails = [
    t("app.viewContext", { view: viewLabel(currentView) }),
    storyEntity ? `Story: ${storyEntity.title}` : null,
    storyPath ? t("chat.storyPath", { path: agentStoryPath ?? storyPath }) : null,
    editorEntity
      ? t("chat.openFile", { type: editorEntity.type, title: editorResolution?.displayTitle, id: editorEntity.id })
      : focused
        ? t("chat.focusedEntry", { type: focused.type, title: focused.title, id: focused.id })
        : null,
  ].filter(Boolean).join(" | ") + (shownChatImage ? `\n\n${imageContextText(shownChatImage)}` : "");

  const sceneTitles = useMemo(
    () => new Map((story?.entities ?? []).flatMap((e) => (e.type === "scene" ? [[e.id, e.title] as const] : []))),
    [story?.entities],
  );

  // What is being read belongs to the story that was open.
  useEffect(() => () => reader.stop(), [storyPath]);
  const pronunciation = storyEntities?.find((e) => e.type === "story")?.pronunciation;
  useEffect(() => setPronunciation(pronunciation), [pronunciation]);

  // Scenes in the earlier format can be read and converted, nothing else. The
  // history and the settings do not depend on the format.
  const migrating = story !== null && needsMigration(story.entities);
  const showMigration = migrating && currentView !== "settings" && currentView !== "history";

  return (
    <div className="h-screen overflow-hidden flex flex-col bg-surface-0 text-ink">
      {/* Kopfzeile — eine einzige, schlanke Reihe (macOS: Traffic-Lights
          schweben darüber, siehe trafficLightPosition in tauri.conf.json;
          data-tauri-drag-region macht sie ziehbar). Zeigt nur den Story-Titel
          statt des vollen Pfads (der bleibt als Tooltip erhalten), und die
          rechten Aktionen sind bewusst unauffällig (ghost-Buttons, Chat nur
          als Icon) statt gleichwertig neben dem Markenlogo zu stehen. */}
      <header
        data-tauri-drag-region
        className={`h-10 shrink-0 border-b border-line flex items-center gap-2 pr-4 ${
          RESERVE_TRAFFIC_LIGHTS ? "pl-20" : "pl-4"
        }`}
      >
        {/* Zurück/Vor wie im Browser (siehe lib/navHistory.ts); Rechtsklick
            oder langes Drücken zeigt die Stationen zum direkten Springen. */}
        <NavHistoryButtons
          back={[...navHistory.back].reverse().map(stationLabel)}
          forward={[...navHistory.forward].reverse().map(stationLabel)}
          onBack={(steps) => void goBack(steps)}
          onForward={(steps) => void goForward(steps)}
        />
        <img src="/favicon.svg" alt="" aria-hidden="true" draggable={false} className="w-6 h-6 shrink-0" />
        <span className="text-sm font-semibold tracking-tight">Sweb</span>
        <span className="text-ink-faint text-[10px]">Story-Web</span>
        <div data-tauri-drag-region className="flex-1" />

        {storyEntity && (
          <span className="text-ink-muted text-xs truncate max-w-[200px]" title={storyPath ?? undefined}>
            {storyEntity.title}
          </span>
        )}

        {unsavedDrafts.length > 0 && (
          <button
            onClick={() => openEditor(unsavedDrafts.find((entry) => entry.snapshot.error || entry.snapshot.externalChange !== null)?.entityKey ?? unsavedDrafts[0].entityKey)}
            title={t("app.openDraft")}
            className="text-xs text-amber-400 px-2 py-1 rounded hover:bg-surface-1"
          >
            {t("app.unsavedDrafts", { count: unsavedDrafts.length })}
          </button>
        )}

        <TabletIndicator onClick={() => navigateToView("settings")} />

        {loading && (
          <span className="text-xs text-ink-secondary inline-flex items-center gap-2">
            <Loader2 size={12} className="animate-spin" />
            {"key" in loading ? t(loading.key) : loading.text}
          </span>
        )}

        <button
          className="text-xs px-1.5 py-1 rounded inline-flex items-center gap-1 text-ink-muted hover:text-ink hover:bg-surface-1"
          onClick={() => setNewStoryOpen(true)}
        >
          <Plus size={13} />
          {t("app.new")}
        </button>
        <button
          className="text-xs px-1.5 py-1 rounded inline-flex items-center gap-1 text-ink-muted hover:text-ink hover:bg-surface-1"
          onClick={openStory}
        >
          <FolderOpen size={13} />
          {t("app.open")}
        </button>
        {story && (
          <button
            title={t("app.searchTip")}
            aria-label={t("app.searchStory")}
            className="w-7 h-7 rounded inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-1"
            onClick={() => setPaletteOpen(true)}
          >
            <Search size={14} />
          </button>
        )}
        {story && (
          <button
            title={t("app.reloadTip")}
            aria-label={t("app.reload")}
            disabled={refreshing}
            className="w-7 h-7 rounded inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-1 disabled:opacity-40"
            onClick={refresh}
          >
            <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
          </button>
        )}
        <button
          title={t("app.sidePanel")}
          aria-label={t("app.sidePanel")}
          className={`w-7 h-7 rounded inline-flex items-center justify-center ${
            sidePanelOpen ? "text-ink bg-surface-1" : "text-ink-muted hover:text-ink hover:bg-surface-1"
          }`}
          onClick={toggleSidePanelOpen}
        >
          <PanelRight size={14} />
        </button>
      </header>

      {/* Content area: sidebar + main content */}
      <div key={storyPath ?? "no-story"} className="relative flex flex-1 min-h-0">
        <Sidebar
          currentView={currentView}
          onNavigate={navigateToView}
          openEntities={openEditorEntities}
          onSelectEntity={activateEntity}
          onCloseEntity={closeEntity}
          onOpenSearch={() => setPaletteOpen(true)}
          storyPath={storyPath}
          storyRefreshKey={story}
        />

        <SceneTitlesContext.Provider value={sceneTitles}>
        <ImageUsageContext.Provider value={imageUsage}>
        <ImageFramesContext.Provider value={imageFrames}>
        <ImagePoolContext.Provider value={imagePoolContext}>
        <OpenImageInBilderContext.Provider value={(hash) => goToEntity("images", hash)}>
        <div className="flex-1 min-w-0 min-h-0 overflow-auto">
          {error && <p className="text-red-400 text-sm p-6">{t("app.error", { detail: error })}</p>}

          {!story && !error && (
            <div className="p-6 text-ink-muted">
              {t("app.empty")}
            </div>
          )}

          {story && showMigration && (
            <MigrationPage
              key={storyPath}
              storyPath={storyPath ?? ""}
              story={story}
              onReload={() => loadStory(storyPath ?? "")}
              onOpenSettings={() => navigateToView("settings")}
            />
          )}

          {!showMigration && <>
          {story && currentView === "story" && (
            <StoryPage
              entities={story.entities}
              bodies={story.bodies}
              revisions={story.revisions}
              modifiedAt={story.modified_at}
              storyPath={storyPath ?? ""}
              imagePoolPath={imagePoolPath}
              onPickImagePool={pickImagePool}
              onImagePoolLoading={setImagePoolLoading}
              onReload={() => loadStory(storyPath ?? "")}
              onNavigate={navigateToView}
              onNavigateToEntity={goToEntity}
              onOpenEditor={openEditor}
            />
          )}

          {story && currentView === "timeline" && entityViewProps && (
            <TimelinePage {...entityViewProps} storySlug={storySlug} reloadSignal={reloadSignal} edges={story.edges} />
          )}

          {story && currentView === "characters" && entityViewProps && (
            <CharactersPage {...entityViewProps} storySlug={storySlug} edges={story.edges} />
          )}

          {story && currentView === "locations" && entityViewProps && (
            <LocationsPage {...entityViewProps} storySlug={storySlug} edges={story.edges} />
          )}

          {story && currentView === "concepts" && entityViewProps && (
            <ConceptsPage {...entityViewProps} storySlug={storySlug} />
          )}

          {story && currentView === "glossary" && entityViewProps && (
            <GlossaryPage {...entityViewProps} storySlug={storySlug} />
          )}

          {story && currentView === "manuscript" && (
            <ManuscriptView
              entities={story.entities}
              bodies={story.bodies}
              revisions={story.revisions}
              storyPath={storyPath ?? ""}
              storySlug={storySlug}
              onReload={() => loadStory(storyPath ?? "")}
              onNavigateToEntity={goToEntity}
              onOpenEditor={openEditor}
              expandedScenesRef={manuscriptExpandedScenesRef}
              scrollTopRef={manuscriptScrollRef}
            />
          )}

          {story && currentView === "editor" && (
            <WritingDesk
              entities={story.entities}
              edges={story.edges}
              bodies={story.bodies}
              storyPath={storyPath ?? ""}
              storySlug={storySlug}
              activeEntityId={activeEntityId}
              onOpen={switchDeskEntity}
              onReload={() => loadStory(storyPath ?? "")}
            >
              {activeEntityId ? (
                <EditorView
                  entities={story.entities}
                  edges={story.edges}
                  bodies={story.bodies}
                  revisions={story.revisions}
                  frontmatterLines={story.frontmatter_lines}
                  storyPath={storyPath ?? ""}
                  entityId={activeEntityId}
                  onReload={() => loadStory(storyPath ?? "")}
                  onContentSaved={patchSavedBody}
                  registerBeforeNavigate={registerBeforeNavigate}
                  onNavigateToEntity={goToEntity}
                  onWrite={(id) => { requestEditorMode("edit"); openEditor(id); }}
                  modeRequest={modeRequest}
                  textMatchTarget={textMatch?.editorKey === activeEditorKey ? textMatch.target : undefined}
                  onTextMatchConsumed={clearTextMatch}
                  initialScrollAnchor={editorScrollRef.current[activeEditorKey]}
                  onScrollAnchorChange={(pos) => {
                    editorScrollRef.current[activeEditorKey] = pos;
                  }}
                  initialSelection={editorSelectionRef.current[activeEditorKey]}
                  onSelectionChange={(selection) => {
                    editorSelectionRef.current[activeEditorKey] = selection;
                  }}
                />
              ) : null}
            </WritingDesk>
          )}

          {story && currentView === "images" && (
            <ImagesPage
              imagePoolPath={imagePoolPath}
              storyPath={storyPath ?? ""}
              reloadSignal={reloadSignal}
              onPickImagePool={pickImagePool}
              onImagePoolLoading={setImagePoolLoading}
              onNavigate={navigateToView}
              onNavigateToEntity={goToEntity}
              entities={story.entities}
              onReload={() => loadStory(storyPath ?? "")}
              focusRequestId={focusRequest?.view === "images" ? focusRequest.id : undefined}
              onConsumeFocusRequest={() => setFocusRequest(null)}
              onChatImageChange={setChatImage}
              cullUsage={cullUsage}
            />
          )}

          {currentView === "settings" && <SettingsPage />}

          {story && storyPath && currentView === "history" && <HistoryPage storyPath={storyPath} refreshKey={story} />}

          {story && currentView !== "story" && currentView !== "timeline" && currentView !== "manuscript" && currentView !== "characters" && currentView !== "locations" && currentView !== "concepts" && currentView !== "glossary" && currentView !== "images" && currentView !== "settings" && currentView !== "history" && currentView !== "editor" && (
            <div className="p-6 text-ink-muted">
              {t("app.notImplemented", { view: currentView })}
            </div>
          )}
          </>}
        </div>

        {/* Globale Seitenleiste (siehe SidePanel.tsx; innerhalb der
            Bild-Kontexte, weil das Kontext-Panel Bilder zeigt) — eine Spalte, zeigt
            immer nur einen Tab (Chat oder einen von der aktiven Sicht
            beigesteuerten, siehe lib/sidePanel.ts). */}
        <SidePanel
          onClose={toggleSidePanelOpen}
          onOpen={toggleSidePanelOpen}
          open={sidePanelOpen}
          viewId={currentView}
          chatContextSummary={chatContextSummary}
          chatContextDetails={chatContextDetails}
          chatContext={chatContext}
          chatStoryPath={storyPath ?? ""}
          chatBlocked={migrating ? t("migration.chatBlocked") : null}
        />
        </OpenImageInBilderContext.Provider>
        </ImagePoolContext.Provider>
        </ImageFramesContext.Provider>
        </ImageUsageContext.Provider>
        </SceneTitlesContext.Provider>
      </div>

      <ReadingBar
        onOpenScene={(scene) => {
          if (!story?.entities.some((e) => e.type === "scene" && e.id === scene)) return;
          // The overview does not have the text.
          if (storedEditorMode("scene") === "overview") requestEditorMode("preview", "scene");
          openEditor(scene);
        }}
      />

      {/* Globale Suche (Cmd/Ctrl+K) — siehe CommandPalette.tsx */}
      {story && !migrating && (
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          entities={story.entities}
          bodies={story.bodies}
          onOpenEditor={openEditor}
          onOpenTextMatch={(id, target) => {
            setTextMatch({ editorKey: editorDraftKey(storyPath ?? "", id), target });
            openEditor(id);
          }}
          onNavigate={goToEntity}
        />
      )}

      {newStoryOpen && (
        <NewStoryModal
          onCancel={() => setNewStoryOpen(false)}
          onCreate={createStory}
        />
      )}
    </div>
  );
}

function NewStoryModal({
  onCancel,
  onCreate,
}: {
  onCancel: () => void;
  onCreate: (title: string, path: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  const [path, setPath] = useState<string | null>(null);
  const [busy, setBusy] = useState<"folder" | "create" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function chooseFolder() {
    setBusy("folder");
    setError(null);
    try {
      const selected = await invoke<string | null>("pick_folder", { forStory: true });
      if (selected) setPath(selected);
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(null);
    }
  }

  async function submit() {
    if (!title.trim() || !path || busy) return;
    setBusy("create");
    setError(null);
    try {
      await onCreate(title.trim(), path);
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70">
      <div className="w-[26rem] max-w-[90vw] border border-line-strong bg-surface-1 rounded-lg shadow-xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-ink">{t("app.newStory")}</h3>
          <button onClick={onCancel} disabled={busy !== null} aria-label={t("app.close")} className="text-ink-muted hover:text-ink">
            <X size={16} />
          </button>
        </div>
        <label htmlFor="new-story-title" className="block text-xs text-ink-muted mb-1">{t("app.title")}</label>
        <input
          id="new-story-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          autoFocus
          disabled={busy !== null}
          placeholder={t("app.titleExample")}
          className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
        />
        <div className="mt-4" role="group" aria-labelledby="new-story-folder-label">
          <p className="text-xs text-ink-muted mb-1" id="new-story-folder-label">{t("app.storyFolder")}</p>
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-sm text-ink-secondary" title={path ?? undefined}>
              {path ?? t("app.noStoryFolder")}
            </p>
            <button
              onClick={chooseFolder}
              disabled={busy !== null}
              aria-describedby="new-story-folder-help"
              className="shrink-0 rounded border border-line-strong px-2 py-1.5 text-xs text-ink hover:bg-surface-0 disabled:opacity-50"
            >
              {t("app.chooseStoryFolder")}
            </button>
          </div>
          <p className="mt-1 text-xs text-ink-muted" id="new-story-folder-help">{t("app.storyFolderHelp")}</p>
        </div>
        {error && <p role="alert" className="mt-3 break-words text-xs text-red-400">{error}</p>}
        <div className="flex items-center justify-end gap-2 mt-5">
          <button
            onClick={onCancel}
            disabled={busy !== null}
            className="text-xs text-ink-muted hover:text-ink-secondary px-3 py-1.5 rounded"
          >
            {t("app.cancel")}
          </button>
          <button
            onClick={submit}
            disabled={!title.trim() || !path || busy !== null}
            className="text-xs bg-zinc-200 hover:bg-white text-zinc-900 px-3 py-1.5 rounded font-medium disabled:opacity-50"
          >
            {t(busy === "create" ? "app.creating" : "app.create")}
          </button>
        </div>
      </div>
    </div>
  );
}

export default App;
