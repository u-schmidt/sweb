import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

// Die Typen, die der Rust-Command `load_story` zurückgibt.
// Das sind die echten Sweb-Modell-Structs (siehe src/model.rs), serialisiert
// als flaches JSON. `type` kommt vom Entity-Enum (serde tag), die übrigen
// Felder von den Structs (serde flatten).
interface Entity {
  type: string;
  id: string;
  title: string;
  story?: string;
  created?: string;
  // Scene-spezifisch
  focus?: string;
  characters?: string[];
  location?: string;
  chapter?: string;
  timeline_after?: string;
  event?: string;
  storylines?: string[];
  images?: string[];
  // Character-spezifisch
  role?: string;
  kind?: string;
  aliases?: string[];
}

interface Edge {
  from: string;
  to: string;
  kind: string;
}

interface StoryData {
  entities: Entity[];
  edges: Edge[];
}

// Der Pfad zum Beispiel-Story-Ordner (auf dem Mac).
const STORY_PATH = "/path/to/story";

function App() {
  const [story, setStory] = useState<StoryData | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Beim Start die Story laden.
  useEffect(() => {
    loadStory();
  }, []);

  // Auf das "story-changed"-Event hören: Wenn der Watcher eine .md-Änderung
  // meldet, den Graph automatisch neu laden. So wird die App live.
  useEffect(() => {
    const unlisten = listen("story-changed", () => {
      loadStory();
    });
    // Beim Unmount aufräumen (Listener abmelden).
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  async function loadStory() {
    try {
      setError(null);
      const result = await invoke<StoryData>("load_story", { path: STORY_PATH });
      setStory(result);
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <div style={{ fontFamily: "sans-serif", padding: "2rem" }}>
      <h1>Sweb — Story-Web</h1>
      <button onClick={loadStory}>Neu laden</button>

      {error && <p style={{ color: "red" }}>Fehler: {error}</p>}

      {story && (
        <>
          <p>
            {story.entities.length} Entitäten, {story.edges.length} Kanten
          </p>

          <h2>Entitäten</h2>
          <ul>
            {story.entities.map((e) => (
              <li key={e.id}>
                <strong>{e.title}</strong> ({e.type}, {e.id})
                {e.focus && <span> — Fokus: {e.focus}</span>}
                {e.location && <span> — Ort: {e.location}</span>}
                {e.chapter && <span> — Kapitel: {e.chapter}</span>}
              </li>
            ))}
          </ul>

          <h2>Kanten</h2>
          <ul>
            {story.edges.map((edge, i) => (
              <li key={i}>
                {edge.from} --{edge.kind}--&gt; {edge.to}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export default App;
