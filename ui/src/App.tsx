import { useEffect, useState } from "react";
import { invoke, listen, isMacTauriWindow } from "./runtime/tauri";
import { applyTheme } from "./lib/theme";
import { FolderOpen, Plus, Loader2, X, MessageSquare } from "lucide-react";
import Sidebar from "./components/Sidebar";
import ChatPanel from "./components/ChatPanel";
import StoryPage from "./components/StoryPage";
import TimelinePage from "./components/TimelinePage";
import ScenesView from "./components/ScenesView";
import CharactersPage from "./components/CharactersPage";
import LocationsPage from "./components/LocationsPage";
import ChaptersPage from "./components/ChaptersPage";
import ConceptsPage from "./components/ConceptsPage";
import StorylinesPage from "./components/StorylinesPage";
import SettingsPage from "./components/SettingsPage";
import GraphView from "./components/graph/GraphView";
import EditorView from "./components/EditorView";
import type { StoryData } from "./types";

// Menschenlesbare Labels für den Chat-Kontext ("Ansicht: …") — die internen
// View-Keys (siehe Sidebar.tsx NAV_ITEMS) sind für den Agenten-Kontext sonst
// kryptisch ("characters" statt "Charaktere").
const VIEW_LABELS: Record<string, string> = {
  story: "Story",
  scenes: "Szenen",
  timeline: "Timeline",
  graph: "Graph",
  chapters: "Kapitel",
  locations: "Orte",
  characters: "Charaktere",
  concepts: "Konzepte",
  storylines: "Storylines",
  settings: "Einstellungen",
};

// Einmal beim Modul-Laden ermittelt (ändert sich nicht zur Laufzeit): reserviert
// in der Kopfzeile Platz für die nativen macOS-Traffic-Lights, die dank
// titleBarStyle "Overlay" (tauri.conf.json) über dem Inhalt schweben.
const RESERVE_TRAFFIC_LIGHTS = isMacTauriWindow();

function App() {
  const [story, setStory] = useState<StoryData | null>(null);
  const [storyPath, setStoryPath] = useState<string | null>(null);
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
  const [imagePoolPath, setImagePoolPath] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [currentView, setCurrentView] = useState("story");
  // Globaler Ladezustand für den Header-Indikator (null = nichts lädt).
  const [loading, setLoading] = useState<string | null>(null);
  // Modal für "Neue Story": fragt den Titel ab, danach Ordner wählen + anlegen.
  const [newStoryOpen, setNewStoryOpen] = useState(false);
  // Chat-Sidepanel sichtbar? (global, in allen Sichten)
  const [chatOpen, setChatOpen] = useState(false);
  // Chat-Sessions (Verlauf, Umschalten, Persistenz) leben vollständig in
  // ChatPanel selbst — pro Story gespeichert (siehe list_chat_sessions in
  // src-tauri/src/lib.rs), braucht deshalb keinen Zustand mehr hier oben.
  // Die Entität, die der Nutzer gerade in der Hauptansicht fokussiert hat
  // (für den Chat-Kontext). Views melden sie per onFocusChange.
  const [focusedEntity, setFocusedEntity] = useState<string | null>(null);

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
  function goToEntity(view: string, id: string) {
    setFocusRequest({ view, id });
    setCurrentView(view);
  }

  // Editor-Stack: Kette von { view, entityId }-Einträgen, die der Nutzer im
  // Editor durchlaufen hat (z.B. Szene -> Fokus-Charakter -> Location). Der
  // letzte Eintrag ist die Herkunft des aktuell offenen Editors. "Zurück" poppt
  // den letzten Eintrag; "Zurück zur Übersicht" springt zum Stack-Boden.
  // `editorOrigin` ist die View, aus der der Editor ursprünglich geöffnet wurde
  // (der Stack-Boden) — beim Zurück-zur-Übersicht wird dorthin gewechselt.
  const [editorStack, setEditorStack] = useState<{ view: string; entityId: string }[]>([]);
  const [editorOrigin, setEditorOrigin] = useState<string | null>(null);

  // Öffnet den Editor für eine Entität. Beim ersten Öffnen (leerer Stack) wird
  // die aktuelle View als Herkunft gemerkt; danach wird der aktuelle Editor-Stand
  // gepusht und der neue geöffnet.
  function openEditor(entityId: string) {
    setEditorStack((prev) => {
      if (prev.length === 0) {
        setEditorOrigin(currentView);
        return [{ view: currentView, entityId }];
      }
      return [...prev, { view: currentView, entityId }];
    });
    setCurrentView("editor");
  }

  // Zurück: poppt den letzten Stack-Eintrag. Ist der Stack danach leer, zurück
  // zur Herkunfts-View (editorOrigin). Sonst den vorherigen Editor-Stand öffnen.
  function editorBack() {
    setEditorStack((prev) => {
      if (prev.length <= 1) {
        setCurrentView(editorOrigin ?? "story");
        return [];
      }
      const next = prev.slice(0, -1);
      setCurrentView("editor");
      return next;
    });
  }

  // Zurück zur Übersicht: springt zum Stack-Boden (editorOrigin).
  function editorToRoot() {
    setEditorStack([]);
    setCurrentView(editorOrigin ?? "story");
  }

  // Auf das "story-changed"-Event hören: Wenn der Watcher eine .md-Änderung
  // meldet, den Graph automatisch neu laden. So wird die App live.
  useEffect(() => {
    const unlisten = listen("story-changed", () => {
      if (storyPath) {
        loadStory(storyPath);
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
          setStoryPath(settings.last_story_path);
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
        setStoryPath(path);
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
        setStoryPath(path);
        await loadStory(path);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(null);
    }
  }

  async function loadStory(path: string) {
    setLoading("Lade Story…");
    try {
      setError(null);
      const result = await invoke<StoryData>("load_story", { path });
      setStory(result);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(null);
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
  // Kapitel, Konzepte, Storylines). Vermeidet 6× duplizierte Prop-Zeilen.
  const storyEntity = story?.entities.find((e) => e.type === "story");
  const storySlug = storyEntity?.slug ?? "";
  const entityViewProps = story
    ? {
        entities: story.entities,
        bodies: story.bodies,
        storyPath: storyPath ?? "",
        imagePoolPath,
        onPickImagePool: pickImagePool,
        onImagePoolLoading: setLoading,
        onReload: () => loadStory(storyPath ?? ""),
        onFocusChange: (id: string | null) => {
          setFocusedEntity(id);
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
  const focused = focusedEntity && story
    ? story.entities.find((e) => e.id === focusedEntity)
    : null;
  const editorEntityId = currentView === "editor" && editorStack.length > 0
    ? editorStack[editorStack.length - 1].entityId
    : null;
  // Scene-Versionen kommen als `${scene}::${id}` (reine Versions-ID kollidiert
  // über Szenen hinweg) — für den Chat-Kontext in scene + id auflösen.
  const editorEntity = editorEntityId && story
    ? editorEntityId.includes("::")
      ? story.entities.find((e) => {
          const [scene, id] = editorEntityId.split("::");
          return e.type === "scene-version" && e.scene === scene && e.id === id;
        })
      : story.entities.find((e) => e.id === editorEntityId)
    : null;
  const chatContext = [
    `Ansicht: ${VIEW_LABELS[currentView] ?? currentView}`,
    storyEntity ? `Story: ${storyEntity.title}` : null,
    // Der Story-Pfad, den der Agent sehen kann (Container-Pfad, über die
    // konfigurierten agent_path_mappings umgerechnet). So muss der Agent
    // nicht mehr raten, wo die Story liegt.
    storyPath ? `Story-Pfad: ${agentStoryPath}` : null,
    editorEntity
      ? `Offene Datei: ${editorEntity.type} "${editorEntity.title}" (${editorEntity.id})`
      : focused
        ? `Fokussierte Entität: ${focused.type} "${focused.title}" (${focused.id})`
        : null,
  ]
    .filter(Boolean)
    .join(" | ");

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
        <span className="text-sm font-semibold tracking-tight">Sweb</span>
        <span className="text-ink-faint text-[10px]">Story-Web</span>
        <div data-tauri-drag-region className="flex-1" />

        {storyEntity && (
          <span className="text-ink-muted text-xs truncate max-w-[200px]" title={storyPath ?? undefined}>
            {storyEntity.title}
          </span>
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
        <button
          title="Chat"
          aria-label="Chat"
          className={`w-7 h-7 rounded inline-flex items-center justify-center ${
            chatOpen ? "text-ink bg-surface-1" : "text-ink-muted hover:text-ink hover:bg-surface-1"
          }`}
          onClick={() => setChatOpen((v) => !v)}
        >
          <MessageSquare size={14} />
        </button>
      </header>

      {/* Content area: sidebar + main content */}
      <div className="flex flex-1 min-h-0">
        <Sidebar currentView={currentView} onNavigate={setCurrentView} />

        <div className="flex-1 min-h-0 overflow-auto">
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
              modifiedAt={story.modified_at}
              storyPath={storyPath ?? ""}
              imagePoolPath={imagePoolPath}
              onPickImagePool={pickImagePool}
              onImagePoolLoading={setLoading}
              onReload={() => loadStory(storyPath ?? "")}
              onNavigate={setCurrentView}
              onNavigateToEntity={goToEntity}
              onOpenEditor={openEditor}
            />
          )}

          {story && currentView === "timeline" && entityViewProps && (
            <TimelinePage {...entityViewProps} storySlug={storySlug} />
          )}

          {story && currentView === "graph" && (
            <GraphView entities={story.entities} edges={story.edges} onNavigate={setCurrentView} />
          )}

          {story && currentView === "scenes" && entityViewProps && (
            <ScenesView {...entityViewProps} storySlug={storySlug} />
          )}

          {story && currentView === "characters" && entityViewProps && (
            <CharactersPage {...entityViewProps} storySlug={storySlug} />
          )}

          {story && currentView === "locations" && entityViewProps && (
            <LocationsPage {...entityViewProps} storySlug={storySlug} />
          )}

          {story && currentView === "chapters" && entityViewProps && (
            <ChaptersPage {...entityViewProps} storySlug={storySlug} />
          )}

          {story && currentView === "concepts" && entityViewProps && (
            <ConceptsPage {...entityViewProps} storySlug={storySlug} />
          )}

          {story && currentView === "storylines" && entityViewProps && (
            <StorylinesPage {...entityViewProps} storySlug={storySlug} />
          )}

          {story && currentView === "editor" && editorStack.length > 0 && (
            <EditorView
              entities={story.entities}
              bodies={story.bodies}
              storyPath={storyPath ?? ""}
              entityId={editorStack[editorStack.length - 1].entityId}
              onReload={() => loadStory(storyPath ?? "")}
              onBack={editorBack}
              onToRoot={editorToRoot}
            />
          )}

          {currentView === "settings" && <SettingsPage />}

          {story && currentView !== "story" && currentView !== "timeline" && currentView !== "graph" && currentView !== "scenes" && currentView !== "characters" && currentView !== "locations" && currentView !== "chapters" && currentView !== "concepts" && currentView !== "storylines" && currentView !== "settings" && currentView !== "editor" && (
            <div className="p-6 text-ink-muted">
              Sicht "{currentView}" kommt noch.
            </div>
          )}
        </div>

        {/* Chat-Sidepanel (global, in allen Sichten) */}
        {chatOpen && (
          <ChatPanel
            onClose={() => setChatOpen(false)}
            context={chatContext}
            storyPath={storyPath ?? ""}
          />
        )}
      </div>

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
