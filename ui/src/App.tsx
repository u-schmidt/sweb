import { useEffect, useState } from "react";
import { invoke, listen, isMacTauriWindow } from "./runtime/tauri";
import { FolderOpen, Plus, Loader2, X, MessageSquare } from "lucide-react";
import Sidebar from "./components/Sidebar";
import ChatPanel, { type Message as ChatMessage } from "./components/ChatPanel";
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
import type { StoryData } from "./types";

// Chat-Session-ID: fest, solange der Nutzer nicht explizit "Neu" klickt. Wird
// (zusammen mit dem Verlauf) persistiert — sonst würde "Neu" einen App-
// Neustart nicht überleben und stillschweigend zur Default-Session zurückfallen.
const DEFAULT_CHAT_SESSION_ID = "sweb-story-chat";

function freshChatSessionId(): string {
  return `sweb-story-${Date.now()}`;
}

// Einmal beim Modul-Laden ermittelt (ändert sich nicht zur Laufzeit): reserviert
// in der Kopfzeile Platz für die nativen macOS-Traffic-Lights, die dank
// titleBarStyle "Overlay" (tauri.conf.json) über dem Inhalt schweben.
const RESERVE_TRAFFIC_LIGHTS = isMacTauriWindow();

function App() {
  const [story, setStory] = useState<StoryData | null>(null);
  const [storyPath, setStoryPath] = useState<string | null>(null);
  const [imagePoolPath, setImagePoolPath] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [currentView, setCurrentView] = useState("story");
  // Globaler Ladezustand für den Header-Indikator (null = nichts lädt).
  const [loading, setLoading] = useState<string | null>(null);
  // Modal für "Neue Story": fragt den Titel ab, danach Ordner wählen + anlegen.
  const [newStoryOpen, setNewStoryOpen] = useState(false);
  // Chat-Sidepanel sichtbar? (global, in allen Sichten)
  const [chatOpen, setChatOpen] = useState(false);
  // Chat-Verlauf + Session-ID (in App.tsx gehalten, damit sie Panel-Close/
  // Open UND App-Neustarts überleben).
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatSessionId, setChatSessionId] = useState<string>(DEFAULT_CHAT_SESSION_ID);
  // Erst TRUE, sobald der initiale Ladevorgang durchgelaufen ist — der Speicher-
  // Effekt darf vorher nicht feuern, sonst überschreibt er die gerade erst zu
  // ladende Datei mit dem leeren Anfangszustand, bevor `load_chat_history`
  // überhaupt geantwortet hat.
  const [chatHistoryLoaded, setChatHistoryLoaded] = useState(false);

  // Stufe C: Chat-Verlauf + Session-ID beim Start aus der Datei laden.
  useEffect(() => {
    invoke<{ session_id: string; messages: ChatMessage[] }>("load_chat_history")
      .then((h) => {
        if (h?.session_id) setChatSessionId(h.session_id);
        if (Array.isArray(h?.messages) && h.messages.length) setChatMessages(h.messages);
      })
      .catch(() => {
        // kein gespeicherter Verlauf — kein Fehler
      })
      .finally(() => setChatHistoryLoaded(true));
  }, []);

  // Stufe C: Chat-Verlauf + Session-ID bei jeder Änderung speichern (auch
  // wenn `chatMessages` durch "Neu" wieder leer wird — sonst "kehrt der alte
  // Verlauf zurück", weil die Datei nie auf den zurückgesetzten Stand gebracht wird).
  useEffect(() => {
    if (!chatHistoryLoaded) return;
    invoke("save_chat_history", { sessionId: chatSessionId, messages: chatMessages }).catch(() => {});
  }, [chatMessages, chatSessionId, chatHistoryLoaded]);

  // "Neu": frische Session-ID + leerer Verlauf. Liegt in App.tsx (nicht in
  // ChatPanel), weil hier auch die Persistenz sitzt.
  function resetChatSession() {
    setChatSessionId(freshChatSessionId());
    setChatMessages([]);
  }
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
        const settings = await invoke<{ last_story_path: string | null; image_pool_path: string | null }>("load_settings");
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
        focusRequestId: focusRequest && focusRequest.view === currentView ? focusRequest.id : undefined,
        onConsumeFocusRequest: () => setFocusRequest(null),
        initialSelectedId: lastSelectedByView[currentView] ?? null,
      }
    : null;

  // Der Kontext, den der Agent im Chat-Panel erhält: welche Sicht gerade aktiv
  // ist + welche Entität der Nutzer fokussiert hat. So weiß der Agent, woran
  // der Nutzer gerade arbeitet.
  const focused = focusedEntity && story
    ? story.entities.find((e) => e.id === focusedEntity)
    : null;
  const chatContext = [
    `Ansicht: ${currentView}`,
    storyPath ? `Story: ${storyPath}` : null,
    focused ? `Fokussierte Entität: ${focused.type} "${focused.title}" (${focused.id})` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  return (
    <div className="h-screen flex flex-col bg-zinc-950 text-zinc-100">
      {/* Kopfzeile — eine einzige, schlanke Reihe (macOS: Traffic-Lights
          schweben darüber, siehe trafficLightPosition in tauri.conf.json;
          data-tauri-drag-region macht sie ziehbar). Zeigt nur den Story-Titel
          statt des vollen Pfads (der bleibt als Tooltip erhalten), und die
          rechten Aktionen sind bewusst unauffällig (ghost-Buttons, Chat nur
          als Icon) statt gleichwertig neben dem Markenlogo zu stehen. */}
      <header
        data-tauri-drag-region
        className={`h-10 shrink-0 border-b border-zinc-800 flex items-center gap-2 pr-4 ${
          RESERVE_TRAFFIC_LIGHTS ? "pl-20" : "pl-4"
        }`}
      >
        <span className="text-sm font-semibold tracking-tight">Sweb</span>
        <span className="text-zinc-600 text-[10px]">Story-Web</span>
        <div data-tauri-drag-region className="flex-1" />

        {storyEntity && (
          <span className="text-zinc-500 text-xs truncate max-w-[200px]" title={storyPath ?? undefined}>
            {storyEntity.title}
          </span>
        )}

        {loading && (
          <span className="text-xs text-zinc-400 inline-flex items-center gap-2">
            <Loader2 size={12} className="animate-spin" />
            {loading}
          </span>
        )}

        <button
          className="text-xs px-1.5 py-1 rounded inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900"
          onClick={() => setNewStoryOpen(true)}
        >
          <Plus size={13} />
          Neu
        </button>
        <button
          className="text-xs px-1.5 py-1 rounded inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900"
          onClick={openStory}
        >
          <FolderOpen size={13} />
          Öffnen
        </button>
        <button
          title="Chat"
          aria-label="Chat"
          className={`w-7 h-7 rounded inline-flex items-center justify-center ${
            chatOpen ? "text-zinc-200 bg-zinc-900" : "text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900"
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
            <div className="p-6 text-zinc-500">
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

          {currentView === "settings" && <SettingsPage />}

          {story && currentView !== "story" && currentView !== "timeline" && currentView !== "graph" && currentView !== "scenes" && currentView !== "characters" && currentView !== "locations" && currentView !== "chapters" && currentView !== "concepts" && currentView !== "storylines" && currentView !== "settings" && (
            <div className="p-6 text-zinc-500">
              Sicht "{currentView}" kommt noch.
            </div>
          )}
        </div>

        {/* Chat-Sidepanel (global, in allen Sichten) */}
        {chatOpen && (
          <ChatPanel
            onClose={() => setChatOpen(false)}
            context={chatContext}
            messages={chatMessages}
            onMessagesChange={setChatMessages}
            sessionId={chatSessionId}
            onResetSession={resetChatSession}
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
      <div className="w-[26rem] max-w-[90vw] border border-zinc-700 bg-zinc-900 rounded-lg shadow-xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-zinc-100">Neue Story</h3>
          <button onClick={onCancel} className="text-zinc-500 hover:text-zinc-200">
            <X size={16} />
          </button>
        </div>
        <label className="block text-xs text-zinc-500 mb-1">Titel</label>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          autoFocus
          placeholder="z.B. Beispielstory"
          className="w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-100 focus:border-zinc-500 outline-none"
        />
        <div className="flex items-center justify-end gap-2 mt-5">
          <button
            onClick={onCancel}
            className="text-xs text-zinc-500 hover:text-zinc-300 px-3 py-1.5 rounded"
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
