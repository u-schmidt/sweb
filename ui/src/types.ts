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
  // Scene-spezifisch
  focus?: string;
  characters?: string[];
  location?: string;
  chapter?: string;
  timeline_after?: string;
  event?: string;
  storylines?: string[];
  images?: string[];
  // Scene-Version-spezifisch
  scene?: string;
  label?: string;
  // Character-spezifisch
  role?: string;
  kind?: string;
  aliases?: string[];
  // Location-spezifisch
  parent?: string;
  // Story-spezifisch
  genre?: string;
  slug?: string;
  status?: string;
  world_lore?: string[];
  guidelines?: string[];
}

export interface Edge {
  from: string;
  to: string;
  kind: string;
}

export interface StoryData {
  entities: Entity[];
  edges: Edge[];
  bodies: Record<string, string>; // id -> Body (Inhalt nach dem Frontmatter)
}

// Ein Eintrag auf der gemischten Timeline (Events + Szenen).
// `type` kommt vom serde-tag, `date` ist optional (leer = relativ).
// `after` ist der direkte Vorgänger auf der Timeline (leer = Anfang).
export type TimelineItem =
  | { type: "event"; id: string; title: string; date: string; description: string; after: string }
  | { type: "scene"; id: string; title: string; date: string; after: string };

// Ein Bild im externen Pool, wie `list_images` es liefert.
export interface PoolImage {
  hash: string;
  path: string;
  filename: string;
}
