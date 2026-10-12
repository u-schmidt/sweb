import { useEffect, useRef, useState } from "react";
import { invoke, listen, isMacTauriWindow } from "./runtime/tauri";
import { applyTheme } from "./lib/theme";
import { editorDraftStore } from "./lib/draftStore";
import { editorDraftKey, patchDraftSave, StoryLoadScope, type StorySnapshot } from "./lib/editorDraft";
import { resolveEditorEntity } from "./lib/editorEntity";
import { ArrowLeft, FolderOpen, Home, Plus, Loader2, RefreshCw, Search, X, PanelRight } from "lucide-react";
import Sidebar from "./components/Sidebar";
import SidePanel from "./components/SidePanel";
import CommandPalette from "./components/CommandPalette";
import StoryPage from "./components/StoryPage";
import TimelinePage from "./components/TimelinePage";
import ScenesView from "./components/ScenesView";
import CharactersPage from "./components/CharactersPage";
import LocationsPage from "./components/LocationsPage";
import ChaptersPage from "./components/ChaptersPage";
import ManuscriptView from "./components/ManuscriptView";
import ConceptsPage from "./components/ConceptsPage";
import GlossaryPage from "./components/GlossaryPage";
import SettingsPage from "./components/SettingsPage";
import GraphView from "./components/graph/GraphView";
import EditorView from "./components/EditorView";
import WritingDesk, { firstDeskTarget } from "./components/WritingDesk";
import type { Selection } from "./components/CodeMirrorEditor";
import type { StoryData } from "./types";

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
  scenes: "Szenen",
  manuscript: "Manuskript",
  timeline: "Timeline",
  graph: "Graph",
  chapters: "Kapitel",
  locations: "Orte",
  characters: "Charaktere",
  concepts: "Konzepte",
  glossary: "Glossar",
  settings: "Einstellungen",
  editor: "Schreiben",
};

// "Welt" in der Sidebar: vier Nachschlage-Sichten hinter einer Tab-Leiste.
// Die View-IDs bleiben einzeln bestehen, damit Deep-Links (goToEntity) und die
// pro Sicht gemerkte Auswahl unverändert funktionieren.
const WORLD_VIEWS = ["characters", "locations", "concepts", "glossary"];
const DESK_RESUME_KEY = "sweb.deskLastText:";

// Einmal beim Modul-Laden ermittelt (ändert sich nicht zur Laufzeit): reserviert
// in der Kopfzeile Platz für die nativen macOS-Traffic-Lights, die dank
// titleBarStyle "Overlay" (tauri.conf.json) über dem Inhalt schweben.
const RESERVE_TRAFFIC_LIGHTS = isMacTauriWindow();

function App() {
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
    if (loadedStory?.path === storyPath) editorDraftStore.restoreStory(loadedStory.path, loadedStory.data.bodies, loadedStory.data.revisions);
  }, [loadedStory, storyPath]);
  // Der Story-Pfad in der Sicht des Agenten (Container-Pfad, über die
  // konfigurierten agent_path_mappings umgerechnet). Wird bei jeder
  // storyPath-Änderung neu geladen; ohne Mappings = identisch zu storyPath.
  const [agentStoryPath, setAgentStoryPath] = useState<string | null>(null);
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
  const [loading, setLoading] = useState<string | null>(null);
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
  // Ein-/Ausklapp-Ebenen (siehe docs/ux-workflow-notes.md, Problem C #8) —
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

  // Navigations-Stack: EINE gemeinsame Historie für jeden "Drilldown" — egal
  // ob Cross-View-Deep-Link (goToEntity) oder Editor öffnen (openEditor). Jeder
  // Eintrag ist der Zustand, zu dem "Zurück" zurückkehren soll: { view, entityId }.
  // "editor" ist dabei nur eine View wie jede andere; die im Editor offenen
  // Entitäten stehen separat in `openEntityIds`/`activeEntityId` (kein eigener
  // Mini-Stack mehr für den Editor — der ist jetzt im navStack mit aufgehoben).
  const [navStack, setNavStack] = useState<{ view: string; entityId: string | null }[]>([]);
  // Mehrere gleichzeitig offene Editor-Entitäten (Einfügereihenfolge, kein
  // Limit) plus die aktuell sichtbare davon. Getrennt von `navStack`, weil ein
  // "Zurück" nicht zwangsläufig einen Tab schließt — es wechselt nur, welcher
  // gerade aktiv ist.
  const [openEntityIds, setOpenEntityIds] = useState<string[]>([]);
  const [activeEntityId, setActiveEntityId] = useState<string | null>(null);
  const activeEditorKey = editorDraftKey(storyPath ?? "", activeEntityId ?? "");
  const [lastWorldView, setLastWorldView] = useState("characters");
  useEffect(() => {
    if (WORLD_VIEWS.includes(currentView)) setLastWorldView(currentView);
  }, [currentView]);
  // "Schreiben" setzt beim zuletzt bearbeiteten Text dieser Story wieder an.
  useEffect(() => {
    if (storyPath && activeEntityId) window.localStorage.setItem(DESK_RESUME_KEY + storyPath, activeEntityId);
  }, [storyPath, activeEntityId]);

  // Die Entität, die in der aktuell sichtbaren Sicht gerade ausgewählt/offen
  // ist — wird beim Drilldown auf den Stack gelegt, damit "Zurück" genau dorthin
  // zurückspringen kann (nicht nur zur View, sondern zur selben Auswahl).
  function currentEntityId(): string | null {
    if (currentView === "editor") return activeEntityId;
    return lastSelectedByView[currentView] ?? null;
  }

  function goToEntity(view: string, id: string) {
    setNavStack((prev) => [...prev, { view: currentView, entityId: currentEntityId() }]);
    setFocusRequest({ view, id });
    setCurrentView(view);
  }

  // Öffnet den Editor für eine Entität und merkt sich den aktuellen Stand auf
  // dem navStack (auch wenn man schon im Editor ist und zu einer weiteren
  // Entität weiterspringt, z.B. Szene -> Fokus-Charakter -> Location). Bereits
  // offene Entitäten werden nur aktiviert, nicht dupliziert; neue kommen ans
  // Ende der Tab-Leiste (Einfügereihenfolge).
  function openEditor(entityId: string) {
    setNavStack((prev) => [...prev, { view: currentView, entityId: currentEntityId() }]);
    setOpenEntityIds((prev) => (prev.includes(entityId) ? prev : [...prev, entityId]));
    setActiveEntityId(entityId);
    setCurrentView("editor");
  }

  // Textwechsel innerhalb des Schreibtischs (Gliederung, Versionsumschalter):
  // kein navStack-Eintrag — Szene für Szene durchzugehen soll keine
  // Zurück-Kette aufbauen.
  function switchDeskEntity(entityId: string) {
    setOpenEntityIds((prev) => (prev.includes(entityId) ? prev : [...prev, entityId]));
    setActiveEntityId(entityId);
  }

  // Aktiviert einen bereits offenen Editor-Tab (Sidebar-Klick auf einen der
  // offenen Einträge) — anders als openEditor fügt es nichts Neues hinzu.
  function activateEntity(id: string) {
    setNavStack((prev) => [...prev, { view: currentView, entityId: currentEntityId() }]);
    setActiveEntityId(id);
    setCurrentView("editor");
  }

  // Schließt einen offenen Editor-Tab (× in der Sidebar). War er gerade aktiv,
  // übernimmt ein Nachbar-Tab (erst der nächste, sonst der vorherige) wie bei
  // Browser-Tabs; bleibt keiner übrig und man ist gerade im Editor, geht es
  // zurück zur Story-Startseite.
  function closeEntity(id: string) {
    const idx = openEntityIds.indexOf(id);
    if (idx === -1) return;
    const next = openEntityIds.filter((eid) => eid !== id);
    setOpenEntityIds(next);
    if (activeEntityId === id) {
      const neighbor = next[idx] ?? next[idx - 1] ?? null;
      setActiveEntityId(neighbor);
      if (currentView === "editor" && !neighbor) setCurrentView("story");
    }
  }

  // Manche Views haben ungespeicherte, debounced Änderungen (aktuell nur der
  // Editor, siehe EditorView) — die müssen VOR einem Sicht-Wechsel raus,
  // sonst gewinnt beim Unmount ein Race zwischen dem Autosave-Timeout und dem
  // Reload der Zielsicht. Statt dass jede View das selbst wissen muss, trägt
  // die aktuell aktive View hier optional eine Flush-Funktion ein; goBack/
  // goToRoot warten (generisch, ohne View-Sonderfall) darauf, bevor sie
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

  // Zurück: poppt den letzten Stack-Eintrag und stellt ihn wieder her — View
  // wechseln plus (falls vorhanden) die dort ausgewählte Entität erneut fokussieren.
  async function goBack() {
    await beforeNavigateRef.current?.();
    setNavStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      if (last.view === "editor") {
        restoreEditorEntity(last.entityId);
      } else if (last.entityId) {
        setFocusRequest({ view: last.view, id: last.entityId });
      }
      setCurrentView(last.view);
      return prev.slice(0, -1);
    });
  }

  // Zurück zur Übersicht: springt in einem Schritt zum Boden des Stacks (der
  // Sicht, von der aus der aktuelle Drilldown ursprünglich begann) und leert ihn.
  async function goToRoot() {
    await beforeNavigateRef.current?.();
    setNavStack((prev) => {
      if (prev.length === 0) return prev;
      const first = prev[0];
      if (first.view === "editor") {
        restoreEditorEntity(first.entityId);
      } else if (first.entityId) {
        setFocusRequest({ view: first.view, id: first.entityId });
      }
      setCurrentView(first.view);
      return [];
    });
  }

  // Bewusster Wechsel der Top-Level-Sicht (Sidebar-Klick etc.) statt eines
  // Drilldowns zu einer verwandten Entität: leert den navStack, weil ein
  // manueller Sidebar-Klick keine Rückkehr zur vorherigen Auswahlkette
  // erwarten lässt.
  function navigateToView(view: string) {
    setNavStack([]);
    if (view === "editor" && story && !(activeEntityId && resolveEditorEntity(story.entities, activeEntityId).entity)) {
      const stored = window.localStorage.getItem(DESK_RESUME_KEY + (storyPath ?? ""));
      const resume = stored && resolveEditorEntity(story.entities, stored).entity ? stored : firstDeskTarget(story.entities);
      if (resume) switchDeskEntity(resume);
      else setActiveEntityId(null);
    }
    setCurrentView(view === "world" ? lastWorldView : view);
  }

  // Scroll- und Cursor-Position je Editor-Entität, damit "Zurück zum Editor"
  // (Sidebar) nicht nur zur richtigen Datei, sondern auch an dieselbe Stelle
  // zurückspringt. Ref statt State: die Editor-View liest sie nur beim
  // (Wieder-)Mounten, ein Re-Render pro Scroll-/Cursor-Event wäre reine
  // Verschwendung.
  const editorScrollRef = useRef<Record<string, number>>({});
  const editorSelectionRef = useRef<Record<string, Selection>>({});

  // Scroll-Position (je Kapitel) und eingeklappte Manuskript-Szenen fürs
  // Kapitel-Manuskript — dieselbe Ref-statt-State-Begründung wie oben: beide
  // überleben so den Unmount/Remount von ChaptersPage beim Sicht-Wechsel
  // (siehe docs/ux-workflow-notes.md, Problem C #9/#10), ohne ein Re-Render
  // pro Scroll-Event zu erzwingen.
  const chaptersScrollRef = useRef<Record<string, number>>({});
  const chaptersCollapsedRef = useRef<Set<string>>(new Set());

  // Dieselbe Ref-statt-State-Begründung wie oben, für ManuscriptView (das
  // ganze Buch als EIN durchgehender Lesefluss, siehe dort) — EIN
  // Scroll-Wert statt einer Kapitel-Map, weil hier nur ein einziger
  // Scroll-Bereich existiert, und ein eigenes, von chaptersCollapsedRef
  // getrenntes Set: das ganze Buch lesen und an EINEM Kapitel strukturell
  // arbeiten sind unterschiedliche Sitzungen, die sich nicht gegenseitig
  // beim Ein-/Ausklappen beeinflussen sollen.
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

  // Beim Start: die gespeicherten Settings laden und die letzte Story
  // automatisch öffnen, wenn der Pfad noch existiert. Sonst bleibt die App
  // leer und der Nutzer öffnet manuell.
  useEffect(() => {
    (async () => {
      try {
        const settings = await invoke<{ last_story_path: string | null; image_pool_path: string | null; theme?: string | null }>("load_settings");
        applyTheme(settings.theme);
        if (settings.image_pool_path) setImagePoolPath(settings.image_pool_path);
        if (settings.last_story_path) {
          selectStory(settings.last_story_path);
          await loadStory(settings.last_story_path);
        }
      } catch (e) {
        // Settings sind optional — kein Fehler, wenn sie fehlen/kaputt sind.
        console.warn("Settings konnten nicht geladen werden:", e);
      }
    })();
  }, []);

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

  // Legt eine neue Story an: fragt den Titel ab, öffnet den Ordner-Dialog,
  // erstellt die Story-Datei und lädt sie.
  async function createStory(title: string) {
    try {
      setError(null);
      setLoading("Lege Story an…");
      const path = await invoke<string | null>("create_story", { title });
      if (path) {
        selectStory(path);
        await loadStory(path);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(null);
    }
  }

  async function loadStory(path: string) {
    const generation = loadScope.current.begin(path);
    if (generation === null) return;
    setLoading("Lade Story…");
    try {
      setError(null);
      const result = await invoke<StoryData>("load_story", { path });
      if (loadScope.current.isCurrent(path, generation)) setLoadedStory({ path, data: result });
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
  const storySlug = storyEntity?.slug ?? "";
  const entityViewProps = story
    ? {
        entities: story.entities,
        bodies: story.bodies,
        revisions: story.revisions,
        storyPath: storyPath ?? "",
        imagePoolPath,
        onPickImagePool: pickImagePool,
        onImagePoolLoading: setLoading,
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
  // Sidebar-Einträge "offene Editor-Tabs" sollen auch sichtbar bleiben,
  // während man gerade eine ANDERE Sicht durchsucht — genau dafür sind sie da.
  const openEditorEntities = story
    ? openEntityIds.filter((id) => !id.includes("::")).map((id) => ({
        id,
        title: resolveEditorEntity(story.entities, id).displayTitle || id,
        active: currentView === "editor" && id === activeEntityId,
      }))
    : [];
  const chatContext = [
    `Ansicht: ${VIEW_LABELS[currentView] ?? (currentView === "editor" ? "Schreiben" : currentView)}`,
    storyEntity ? `Story: ${storyEntity.title}` : null,
    // Der Story-Pfad, den der Agent sehen kann (Container-Pfad, über die
    // konfigurierten agent_path_mappings umgerechnet). So muss der Agent
    // nicht mehr raten, wo die Story liegt.
    storyPath ? `Story-Pfad: ${agentStoryPath ?? storyPath}` : null,
    editorEntity
      ? `Offene Datei: ${editorEntity.type} "${editorResolution?.displayTitle}" (${editorResolution?.bodyKey})`
      : focused
        ? `Fokussierte Entität: ${focused.type} "${focused.title}" (${focused.id})`
        : null,
  ]
    .filter(Boolean)
    .join(" | ");

  const chatContextSummary = [
    `Ansicht: ${VIEW_LABELS[currentView] ?? (currentView === "editor" ? "Schreiben" : currentView)}`,
    storyEntity ? `Story: ${storyEntity.title}` : null,
    editorEntity ? `Text: ${editorResolution?.displayTitle}` : focused ? `Auswahl: ${focused.title}` : null,
  ].filter((line): line is string => line !== null);

  return (
    <div className="h-screen flex flex-col bg-surface-0 text-ink">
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
        {/* Globale Zurück/Übersicht-Buttons: sichtbar sobald der navStack einen
            Eintrag hat, unabhängig von der aktuellen Sicht (Deep-Link zu einer
            verwandten Entität oder Editor geöffnet) — EINE Navigation für
            jeden Drilldown statt eines pro View gebauten Sonderfalls. Vor dem
            eigentlichen Sprung räumt goBack/goToRoot erst ausstehende
            ungespeicherte Änderungen weg (siehe registerBeforeNavigate). */}
        {navStack.length > 0 && (
          <button
            title={`Zurück zu ${VIEW_LABELS[navStack[navStack.length - 1].view] ?? navStack[navStack.length - 1].view}`}
            aria-label="Zurück"
            className="w-7 h-7 rounded inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-1 shrink-0"
            onClick={goBack}
          >
            <ArrowLeft size={14} />
          </button>
        )}
        {navStack.length > 1 && (
          <button
            title={`Zurück zur Übersicht (${VIEW_LABELS[navStack[0].view] ?? navStack[0].view})`}
            aria-label="Zurück zur Übersicht"
            className="w-7 h-7 rounded inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-1 shrink-0"
            onClick={goToRoot}
          >
            <Home size={14} />
          </button>
        )}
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
            title="Erhaltenen Entwurf öffnen"
            className="text-xs text-amber-400 px-2 py-1 rounded hover:bg-surface-1"
          >
            {unsavedDrafts.length} {unsavedDrafts.length === 1 ? "Entwurf nicht gespeichert" : "Entwürfe nicht gespeichert"}
          </button>
        )}

        {loading && (
          <span className="text-xs text-ink-secondary inline-flex items-center gap-2">
            <Loader2 size={12} className="animate-spin" />
            {loading}
          </span>
        )}

        <button
          className="text-xs px-1.5 py-1 rounded inline-flex items-center gap-1 text-ink-muted hover:text-ink hover:bg-surface-1"
          onClick={() => setNewStoryOpen(true)}
        >
          <Plus size={13} />
          Neu
        </button>
        <button
          className="text-xs px-1.5 py-1 rounded inline-flex items-center gap-1 text-ink-muted hover:text-ink hover:bg-surface-1"
          onClick={openStory}
        >
          <FolderOpen size={13} />
          Öffnen
        </button>
        {story && (
          <button
            title="Story durchsuchen (Strg/⌘+K)"
            aria-label="Story durchsuchen"
            className="w-7 h-7 rounded inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-1"
            onClick={() => setPaletteOpen(true)}
          >
            <Search size={14} />
          </button>
        )}
        {story && (
          <button
            title="Aktuelle Sicht neu laden (z.B. wenn der Agent im Hintergrund etwas geändert hat)"
            aria-label="Neu laden"
            disabled={refreshing}
            className="w-7 h-7 rounded inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-1 disabled:opacity-40"
            onClick={refresh}
          >
            <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
          </button>
        )}
        <button
          title="Seitenleiste"
          aria-label="Seitenleiste"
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
        />

        <div className="flex-1 min-w-0 min-h-0 overflow-auto">
          {error && <p className="text-red-400 text-sm p-6">Fehler: {error}</p>}

          {!story && !error && (
            <div className="p-6 text-ink-muted">
              Wähle einen Story-Ordner, um den Graph zu sehen.
            </div>
          )}

          {story && currentView === "story" && (
            <StoryPage
              entities={story.entities}
              bodies={story.bodies}
              revisions={story.revisions}
              modifiedAt={story.modified_at}
              storyPath={storyPath ?? ""}
              imagePoolPath={imagePoolPath}
              onPickImagePool={pickImagePool}
              onImagePoolLoading={setLoading}
              onReload={() => loadStory(storyPath ?? "")}
              onNavigate={navigateToView}
              onNavigateToEntity={goToEntity}
              onOpenEditor={openEditor}
            />
          )}

          {story && currentView === "timeline" && entityViewProps && (
            <TimelinePage {...entityViewProps} storySlug={storySlug} reloadSignal={reloadSignal} edges={story.edges} />
          )}

          {story && currentView === "graph" && (
            <GraphView
              entities={story.entities}
              edges={story.edges}
              onNavigate={navigateToView}
              onNavigateToEntity={goToEntity}
            />
          )}

          {story && currentView === "scenes" && entityViewProps && (
            <ScenesView {...entityViewProps} storySlug={storySlug} />
          )}

          {story && currentView === "chapters" && entityViewProps && (
            <ChaptersPage
              {...entityViewProps}
              storySlug={storySlug}
              scrollPositionsRef={chaptersScrollRef}
              collapsedScenesRef={chaptersCollapsedRef}
            />
          )}

          {story && WORLD_VIEWS.includes(currentView) && entityViewProps && (
            <div className="h-full flex flex-col">
              <div role="tablist" aria-label="Welt" className="flex items-center gap-1 px-3 py-1.5 border-b border-line shrink-0">
                {WORLD_VIEWS.map((view) => (
                  <button
                    key={view}
                    role="tab"
                    aria-selected={view === currentView}
                    onClick={() => navigateToView(view)}
                    className={`px-2.5 py-1 rounded text-xs font-medium ${
                      view === currentView ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary hover:bg-surface-1"
                    }`}
                  >
                    {VIEW_LABELS[view]}
                  </button>
                ))}
              </div>
              <div className="flex-1 min-h-0">
                {currentView === "characters" && <CharactersPage {...entityViewProps} storySlug={storySlug} edges={story.edges} />}
                {currentView === "locations" && <LocationsPage {...entityViewProps} storySlug={storySlug} />}
                {currentView === "concepts" && <ConceptsPage {...entityViewProps} storySlug={storySlug} />}
                {currentView === "glossary" && <GlossaryPage {...entityViewProps} storySlug={storySlug} />}
              </div>
            </div>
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
              onNavigateToEntity={goToEntity}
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
                  initialScrollTop={editorScrollRef.current[activeEditorKey]}
                  onScrollChange={(top) => {
                    editorScrollRef.current[activeEditorKey] = top;
                  }}
                  initialSelection={editorSelectionRef.current[activeEditorKey]}
                  onSelectionChange={(selection) => {
                    editorSelectionRef.current[activeEditorKey] = selection;
                  }}
                />
              ) : null}
            </WritingDesk>
          )}

          {currentView === "settings" && <SettingsPage />}

          {story && currentView !== "story" && currentView !== "timeline" && currentView !== "graph" && currentView !== "scenes" && currentView !== "manuscript" && currentView !== "characters" && currentView !== "locations" && currentView !== "chapters" && currentView !== "concepts" && currentView !== "glossary" && currentView !== "settings" && currentView !== "editor" && (
            <div className="p-6 text-ink-muted">
              Sicht "{currentView}" kommt noch.
            </div>
          )}
        </div>

        {/* Globale Seitenleiste (siehe SidePanel.tsx) — eine Spalte, zeigt
            immer nur einen Tab (Chat oder einen von der aktiven Sicht
            beigesteuerten, siehe lib/sidePanel.ts), siehe
            docs/ux-workflow-notes.md Problem C #8. */}
        <SidePanel
          onClose={toggleSidePanelOpen}
          open={sidePanelOpen}
          viewId={currentView}
          chatContextSummary={chatContextSummary}
          chatContext={chatContext}
          chatStoryPath={storyPath ?? ""}
        />
      </div>

      {/* Globale Suche (Cmd/Ctrl+K) — siehe CommandPalette.tsx */}
      {story && (
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          entities={story.entities}
          bodies={story.bodies}
          onOpenEditor={openEditor}
          onNavigate={goToEntity}
        />
      )}

      {/* Neue-Story-Modal: Titel abfragen, dann Ordner wählen + anlegen */}
      {newStoryOpen && (
        <NewStoryModal
          onCancel={() => setNewStoryOpen(false)}
          onCreate={async (title) => {
            setNewStoryOpen(false);
            await createStory(title);
          }}
        />
      )}
    </div>
  );
}

// Modal, das den Titel einer neuen Story abfragt. Nach "Anlegen" wird der
// Ordner-Dialog geöffnet (im Backend) und die Story erstellt.
function NewStoryModal({
  onCancel,
  onCreate,
}: {
  onCancel: () => void;
  onCreate: (title: string) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      await onCreate(title.trim());
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70">
      <div className="w-[26rem] max-w-[90vw] border border-line-strong bg-surface-1 rounded-lg shadow-xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-ink">Neue Story</h3>
          <button onClick={onCancel} className="text-ink-muted hover:text-ink">
            <X size={16} />
          </button>
        </div>
        <label className="block text-xs text-ink-muted mb-1">Titel</label>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          autoFocus
          placeholder="z.B. Beispielstory"
          className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
        />
        <div className="flex items-center justify-end gap-2 mt-5">
          <button
            onClick={onCancel}
            className="text-xs text-ink-muted hover:text-ink-secondary px-3 py-1.5 rounded"
          >
            Abbrechen
          </button>
          <button
            onClick={submit}
            disabled={!title.trim() || busy}
            className="text-xs bg-zinc-200 hover:bg-white text-zinc-900 px-3 py-1.5 rounded font-medium disabled:opacity-50"
          >
            {busy ? "Anlegen…" : "Anlegen"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default App;
