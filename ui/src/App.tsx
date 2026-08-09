import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { FolderOpen, Loader2 } from "lucide-react";
import Sidebar from "./components/Sidebar";
import StoryPage from "./components/StoryPage";
import TimelinePage from "./components/TimelinePage";
import ScenesView from "./components/ScenesView";
import CharactersPage from "./components/CharactersPage";
import LocationsPage from "./components/LocationsPage";
import ChaptersPage from "./components/ChaptersPage";
import ConceptsPage from "./components/ConceptsPage";
import StorylinesPage from "./components/StorylinesPage";
import SettingsPage from "./components/SettingsPage";
import type { StoryData } from "./types";

function App() {
  const [story, setStory] = useState<StoryData | null>(null);
  const [storyPath, setStoryPath] = useState<string | null>(null);
  const [imagePoolPath, setImagePoolPath] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [currentView, setCurrentView] = useState("story");
  // Globaler Ladezustand für den Header-Indikator (null = nichts lädt).
  const [loading, setLoading] = useState<string | null>(null);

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

  return (
    <div className="h-screen flex flex-col bg-zinc-950 text-zinc-100">
      {/* Header */}
      <header className="border-b border-zinc-800 px-6 py-3 flex items-center gap-3 shrink-0">
        <span className="text-xl font-bold tracking-tight">Sweb</span>
        <span className="text-zinc-600 text-xs">Story-Web</span>
        <div className="flex-1" />

        {storyPath && (
          <span className="text-zinc-600 text-xs truncate max-w-[300px]">
            {storyPath}
          </span>
        )}

        {loading && (
          <span className="text-xs text-zinc-400 inline-flex items-center gap-2">
            <Loader2 size={12} className="animate-spin" />
            {loading}
          </span>
        )}

        <button
          className="text-xs border border-zinc-700 hover:border-zinc-500 px-2 py-1 rounded inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200"
          onClick={openStory}
        >
          <FolderOpen size={12} />
          Story öffnen…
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
            />
          )}

          {storyPath && currentView === "timeline" && (
            <TimelinePage
              storyPath={storyPath}
              storySlug={story?.entities.find((e) => e.type === "story")?.slug ?? ""}
              onReload={() => loadStory(storyPath)}
            />
          )}

          {story && currentView === "scenes" && (
            <ScenesView
              entities={story.entities}
              bodies={story.bodies}
              storyPath={storyPath ?? ""}
              imagePoolPath={imagePoolPath}
              onPickImagePool={pickImagePool}
              onImagePoolLoading={setLoading}
              onReload={() => loadStory(storyPath ?? "")}
            />
          )}

          {story && currentView === "characters" && (
            <CharactersPage
              entities={story.entities}
              bodies={story.bodies}
              storyPath={storyPath ?? ""}
              storySlug={story.entities.find((e) => e.type === "story")?.slug ?? ""}
              imagePoolPath={imagePoolPath}
              onPickImagePool={pickImagePool}
              onImagePoolLoading={setLoading}
              onReload={() => loadStory(storyPath ?? "")}
            />
          )}

          {story && currentView === "locations" && (
            <LocationsPage
              entities={story.entities}
              bodies={story.bodies}
              storyPath={storyPath ?? ""}
              storySlug={story.entities.find((e) => e.type === "story")?.slug ?? ""}
              imagePoolPath={imagePoolPath}
              onPickImagePool={pickImagePool}
              onImagePoolLoading={setLoading}
              onReload={() => loadStory(storyPath ?? "")}
            />
          )}

          {story && currentView === "chapters" && (
            <ChaptersPage
              entities={story.entities}
              bodies={story.bodies}
              storyPath={storyPath ?? ""}
              storySlug={story.entities.find((e) => e.type === "story")?.slug ?? ""}
              imagePoolPath={imagePoolPath}
              onPickImagePool={pickImagePool}
              onImagePoolLoading={setLoading}
              onReload={() => loadStory(storyPath ?? "")}
            />
          )}

          {story && currentView === "concepts" && (
            <ConceptsPage
              entities={story.entities}
              bodies={story.bodies}
              storyPath={storyPath ?? ""}
              storySlug={story.entities.find((e) => e.type === "story")?.slug ?? ""}
              imagePoolPath={imagePoolPath}
              onPickImagePool={pickImagePool}
              onImagePoolLoading={setLoading}
              onReload={() => loadStory(storyPath ?? "")}
            />
          )}

          {story && currentView === "storylines" && (
            <StorylinesPage
              entities={story.entities}
              bodies={story.bodies}
              storyPath={storyPath ?? ""}
              storySlug={story.entities.find((e) => e.type === "story")?.slug ?? ""}
              imagePoolPath={imagePoolPath}
              onPickImagePool={pickImagePool}
              onImagePoolLoading={setLoading}
              onReload={() => loadStory(storyPath ?? "")}
            />
          )}

          {currentView === "settings" && <SettingsPage />}

          {story && currentView !== "story" && currentView !== "timeline" && currentView !== "scenes" && currentView !== "characters" && currentView !== "locations" && currentView !== "chapters" && currentView !== "concepts" && currentView !== "storylines" && currentView !== "settings" && (
            <div className="p-6 text-zinc-500">
              Sicht "{currentView}" kommt noch.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default App;
