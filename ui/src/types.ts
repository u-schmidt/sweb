// Die Typen, die der Rust-Command `load_story` zurückgibt.
// Das sind die echten Sweb-Modell-Structs (siehe src/model.rs), serialisiert
// als flaches JSON. `type` kommt vom Entity-Enum (serde tag), die übrigen
// Felder von den Structs (serde flatten).

export interface Entity {
  type: string;
  id: string;
  title: string;
  story?: string;
  created?: string;
  // Fortschritts-Status, auf jeder Entität verfügbar (siehe Common in
  // src/model.rs). Freier String, aber die UI bietet ein festes Vokabular an.
  status?: string;
  // Freie Schlagwörter (z.B. "Fokus", "Zeit") — siehe Common.tags in
  // src/model.rs. Fehlt, wenn keine gesetzt sind.
  tags?: string[];
  // Scene-spezifisch
  focus?: string;
  characters?: string[];
  location?: string;
  chapter?: string;
  // Rust serialisiert dieses Feld über `#[serde(rename = "...")]`
  // mit Bindestrich (passend zum YAML-Frontmatter, wie bei "world-lore"
  // weiter unten). Das Frontend muss deshalb exakt diese Bindestrich-Keys
  // lesen UND senden — ein Unterstrich-Key wird von serde beim Deserialisieren
  // stillschweigend ignoriert.
  "timeline-after"?: string;
  event?: string;
  images?: string[];
  // Chapter-spezifisch: relativer Vorgänger in der Kapitel-Kette (Lese-Reihenfolge)
  after?: string;
  // Scene-spezifisch: Zusammenfassung. Der Body der Datei ist der Szenentext.
  summary?: string;
  // Beats und Notizen einer Szene (scene-beats, scene-notes), im früheren
  // Format auch scene-version; siehe lib/sceneText.ts.
  scene?: string;
  label?: string;
  // Character-spezifisch
  role?: string;
  kind?: string;
  aliases?: string[];
  // Benannte Beziehungen zu anderen Charakteren (z.B. "Mentor von"). Wird nur
  // auf EINER Seite gespeichert — die UI zeigt sie auf beiden Charakterseiten
  // an (siehe CharactersPage.tsx), egal wer den Eintrag besitzt. `label` gilt
  // aus Sicht des Besitzers (target), `reverse_label` (optional) aus Sicht
  // des Ziels — leer heißt symmetrisch (fällt auf `label` zurück).
  relationships?: { target: string; label: string; reverse_label?: string }[];
  // Location-spezifisch
  parent?: string;
  // Chapter-spezifisch
  order?: string[];
  // Story-spezifisch
  genre?: string;
  slug?: string;
  // Rust serialisiert `world_lore` via `#[serde(rename = "world-lore")]` als
  // "world-lore" (Bindestrich, passend zum YAML-Frontmatter). Das Frontend
  // muss deshalb den Bindestrich-Key lesen, nicht `world_lore`.
  "world-lore"?: string[];
  guidelines?: string[];
  glossary?: string[];
  // For reading aloud, see lib/pronunciation.ts.
  pronunciation?: Pronunciation;
}

// A word, and how it is written so that it sounds right.
export type Pronunciation = Record<string, string>;

export interface Edge {
  from: string;
  to: string;
  kind: string;
  // Freitext-Beschriftung — nur bei "relationship"-Kanten gesetzt (der Wert
  // aus Character.relationships[].label, z.B. "Mentor von"), gilt aus Sicht
  // von `from`. `reverse_label` (optional) gilt aus Sicht von `to`.
  label?: string;
  reverse_label?: string;
}

export interface StoryData {
  entities: Entity[];
  edges: Edge[];
  bodies: Record<string, string>; // id -> Body (Inhalt nach dem Frontmatter)
  revisions: Record<string, string>; // SHA-256 of the exact loaded file bytes
  modified_at: Record<string, string>; // id -> Unix-Timestamp (String)
  frontmatter_lines: Record<string, number>; // id -> Anzahl Frontmatter-Zeilen (für Editor-Zeilennummern)
}

// Ein Eintrag auf der Timeline. Events sind primäre Zeit-Knoten; Szenen hängen
// als Stubs unter dem Event, dem sie per `event:` zugeordnet sind. Szenen ohne
// Event landen im `unassigned_bucket`.
export type TimelineItem =
  | {
      type: "event";
      id: string;
      title: string;
      date: string;
      description: string;
      after: string;
      importance: number; // 1 (klein) bis 5 (zentral), Default 3
      category: string; // freier Tag, "" = keine Kategorie
      status: string; // Fortschritts-Status, siehe lib/statusMeta.ts
      scenes: TimelineSceneStub[];
    }
  | {
      type: "standalone_scene";
      id: string;
      title: string;
      date: string;
      after: string;
      status: string;
    }
  | { type: "unassigned_bucket"; scenes: TimelineSceneStub[] };

export interface TimelineSceneStub {
  id: string;
  title: string;
  date: string;
}

// Ein erkanntes Problem in der "timeline-after"-Verkettung, siehe
// Graph::validate_timeline (src/graph.rs). Rein diagnostisch — ändert nichts an den Dateien.
export type TimelineIssueKind = "fork" | "dangling_predecessor" | "ineffective_predecessor";

export interface TimelineIssue {
  node_id: string;
  node_title: string;
  kind: TimelineIssueKind;
  predecessor_id: string;
  conflicts_with?: string[];
}

// Ein Bild im externen Pool (oder story-lokal kopiert), wie `list_images` /
// `list_story_images` es liefern.
export interface PoolImage {
  hash: string;
  path: string;          // volle Auflösung
  thumb_path: string;    // gecachtes Thumbnail (Fallback: gleich `path`)
  filename: string;
  created_at: number; // Unix-Sekunden; Basis für die Standard-Sortierung
}

// Persistente App-Einstellungen (Settings-Struct im Backend).
export interface Settings {
  last_story_path: string | null;
  image_pool_path: string | null;
  default_story_folder: string | null;
  auto_copy_images: boolean;
  // cull (optional image organizer): read-only ratings, projects, collections.
  cull_enabled: boolean;
  // cull's database; empty = next to the image pool, if it is there.
  cull_db_path: string | null;
  // Where cull's server answers, for handing prompts over; empty = cull's default.
  cull_url: string | null;
  theme: string;
  // Font of the multi-line text fields, see lib/editorFont.ts.
  editor_font: string | null;
  language: string | null;
  api_key: string | null;
  api_base_url: string | null;
  model: string | null;
  chat_session_warning_threshold: number | null;
  // host→container-Pfad-Mappings für den Agenten-Kontext (Docker-Mounts).
  agent_path_mappings: PathMapping[] | null;
  // Zusätzlicher Freitext, an den System-Prompt des Chat-Agenten angehängt.
  agent_instructions_extra: string | null;
  // Reading aloud, see lib/readAloud.ts.
  speech: SpeechSettings;
  // Unsichtbares Git-Sicherheitsnetz: Checkpoint-Commits vor/nach jedem
  // Chat-Turn (siehe src/versioning.rs). Default true.
  git_versioning_enabled: boolean;
}

// Who reads aloud, and how. An empty address means the usual one.
export interface SpeechSettings {
  source: "off" | "service" | "ollama";
  service_url: string;
  service_voice: string;
  ollama_url: string;
  ollama_model: string;
  ollama_voice: string;
}

// A speech model and its voices; the reading service's has no name.
export interface SpeechModel {
  name: string;
  voices: string[];
}

// Ein host→container-Pfad-Mapping (siehe Settings.agent_path_mappings).
export interface PathMapping {
  host: string;
  container: string;
}
