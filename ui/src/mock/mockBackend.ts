/** mockBackend — In-Memory-Ersatz für die Tauri-IPC-Commands (src-tauri/src/lib.rs),
 *  aktiv NUR, wenn die App außerhalb des echten Tauri-Fensters läuft (siehe
 *  ../runtime/tauri.ts). Dev-/Test-Werkzeug, kein Produktionscode: bewusst locker
 *  typisiert (viel `any`), damit es nicht mit dem strikten Rest der App ringt.
 *
 *  Hält eine Fixture-Story im Speicher (angelehnt an die "beispielstory"-Beispieldaten
 *  aus den Rust-Tests) und bildet die wichtigsten Commands so nach, dass die
 *  komplette UI — Master-Detail-Sichten, Timeline, Bilder (ohne echte Dateien),
 *  Chat (simuliertes Streaming) — in einem gewöhnlichen Browser-Tab klickbar ist.
 *  Zustand lebt nur im Tab-Speicher; ein Reload setzt alles zurück auf die Fixture.
 *
 *  `?scenes=old` in der Adresse startet mit derselben Story im früheren
 *  Szenenformat (Versionsdateien), um die Umstellung auszuprobieren. */

/* eslint-disable @typescript-eslint/no-explicit-any */

type AnyEntity = Record<string, any> & { type: string; id: string; title: string };

// Beats und Notizen führt der Mock unter ihrem Text-Schlüssel als ID; load_story
// liefert sie wie das Backend ohne id und title.
function sideText(scene: string, part: "beats" | "notes" | "remarks"): AnyEntity {
  return { type: `scene-${part}`, id: `${scene}::${part}`, title: "", scene };
}
const isSideText = (e: { type: string }) => ["scene-beats", "scene-notes", "scene-remarks"].includes(e.type);

// ───────────────────────── Fixture-Daten

function freshEntities(): AnyEntity[] {
  return [
    {
      type: "story", id: "beispielstory", title: "Beispielstory", story: null,
      genre: "Science-Fiction", slug: "beispielstory",
      "world-lore": ["Die Erde wird seit Jahrzehnten von einer Vereinigung infiltriert."],
      guidelines: ["Zeige, erzähle nicht.", "Tom bleibt bis Akt 3 ahnungslos."],
      glossary: [],
      images: ["f6a7b8c9d0e1"],
    },
    { type: "character", id: "tom", title: "Tom", role: "Protagonist, Reisender", kind: "human", aliases: ["J."], images: ["a1b2c3d4e5f6", "c3d4e5f6a7b8"] },
    { type: "character", id: "felix", title: "Felix", role: "Ladenbesitzer, moralischer Anker", kind: "human", aliases: [], images: [] },
    { type: "location", id: "hafenbar", title: "Hafenbar", parent: undefined, images: ["c3d4e5f6a7b8"] },
    { type: "location", id: "lager", title: "Bibliothek", parent: "hafenbar", images: [] },
    { type: "chapter", id: "kap-1", title: "Kapitel 1 — Anfang", order: ["scene-104"], images: [] },
    { type: "chapter", id: "kap-2", title: "Kapitel 2 — Streit", order: ["scene-106"], after: "kap-1", images: [] },
    { type: "event", id: "raid", title: "Marktfest", description: "Der Stadtrat durchsucht das Viertel.", date: "2024-05-01", "timeline-after": undefined, images: ["e5f6a7b8c9d0"] },
    { type: "event", id: "stadtrat-treffen", title: "Treffen", description: "Tom wird vom Stadtrat kontaktiert.", date: "2024-05-04", "timeline-after": "raid", images: [] },
    {
      type: "scene", id: "scene-104", title: "Treffen in der Hafenbar",
      focus: "tom", characters: ["tom", "felix"], location: "hafenbar",
      chapter: "kap-1", "timeline-after": undefined, event: "stadtrat-treffen",
      status: "draft", images: [], date: "", summary: "Tom trifft Felix und wird gewarnt, kurz bevor der Stadtrat kommt.",
    },
    sideText("scene-104", "beats"),
    // Unzugeordnete Szene (kein `chapter`).
    {
      type: "scene", id: "scene-105", title: "Felix' Hinweis",
      focus: "felix", characters: ["felix"], location: "lager",
      chapter: undefined, "timeline-after": "scene-104", event: undefined,
      status: "reviewed", images: [], date: "",
    },
    sideText("scene-105", "beats"),
    {
      type: "scene", id: "scene-106", title: "Der Streit",
      focus: "tom", characters: ["tom"], location: "hafenbar",
      chapter: "kap-2", "timeline-after": "scene-105", event: undefined,
      status: "new", images: [], date: "",
    },
    sideText("scene-106", "notes"),
    sideText("scene-104", "remarks"),
    sideText("scene-106", "remarks"),
    { type: "concept", id: "concept-vereinigung", title: "Die Vereinigung", kind: "faction", images: [] },
  ];
}

function freshBodies(): Record<string, string> {
  return {
    beispielstory: "\n# Beispielstory\n\nEin Reisender entdeckt, dass er selbst das Ziel ist.\n",
    tom: "\n## Aussehen\nMitte 30, durchtrainiert, wache Augen.\n\n## Geschichte\nWuchs im Hafenbar-Viertel auf.\n",
    felix: "\n## Aussehen\nÄlter, Bart, wachsamer Blick.\n",
    "hafenbar": "\n# Hafenbar\n\nEine heruntergekommene Hafenbar, Treffpunkt der Szene.\n",
    lager: "",
    "kap-1": "\n# Kapitel 1\n\nDer Anfang in der Stadt.\n",
    "kap-2": "\n# Kapitel 2\n\nTom erfährt die Wahrheit.\n",
    "scene-104": [
      "", "%% Tom betritt die Hafenbar %%", "Der Rauch hing tief über der Theke, als Tom die Tür aufstieß.", "",
      "Niemand sah auf. Nur der Wirt legte das Tuch beiseite.", "", "---", "",
      "%% @Felix: Felix hat ihn längst gesehen %%", "Felix zählte die Schritte bis zu seinem Tisch. Es waren elf.", "",
      "„Setz dich nicht“, sagte er.", "", "%% Der Stadtrat greift zu %%", "",
    ].join("\n"),
    "scene-104::beats": "\n1. Tom betritt die Hafenbar.\n2. Felix warnt ihn.\n3. Der Stadtrat greift zu.\n",
    "scene-105": "\nFelix' Stimme war leiser als sonst.\n",
    "scene-105::beats": "\n1. Felix warnt Tom vor der Vereinigung.\n",
    "scene-106": "\nDas Foto zeigte, was er nicht sehen wollte.\n",
    "scene-104::remarks": "> Niemand sah auf. ==Nur der Wirt== legte das Tuch beiseite.\n\nprüfen: War der Wirt nicht verreist?\n\n> Felix zählte die Schritte bis zu seinem Tisch. Es waren elf.\n\nkürzen\n\n> Draußen fuhr ein Wagen vor, den hier keiner kannte.\n",
    "scene-106::remarks": "> Das Foto zeigte, was ==er nicht sehen wollte==.\n\nholprig\n",
    "scene-106::notes": "\n### Ablauf\n\nErst das Foto, dann der Streit.\n\nDas Foto liegt im Lager.\n",
    "tom-arc": "\n# Tom-Arc\n\nVom ahnungslosen Zivilisten zum Mitwisser.\n",
    "concept-vereinigung": "\n# Die Vereinigung\n\nOperiert seit Jahrzehnten im Verborgenen.\n",
  };
}

// Anzahl Frontmatter-Zeilen pro Entität (echtes Backend berechnet das live in
// extract_body, siehe src/parser.rs) — hier von Hand nachgebildet, grob
// passend zur Feldanzahl je Entität oben, nur damit sich der Offset im
// Browser-Dev-Modus überhaupt testen lässt (keine exakte YAML-Parität nötig).
function freshFrontmatterLines(): Record<string, number> {
  return {
    beispielstory: 14,
    tom: 10,
    felix: 9,
    "hafenbar": 7,
    lager: 8,
    "kap-1": 8,
    "kap-2": 8,
    "scene-104": 16,
    "scene-104::beats": 4,
    "scene-105": 6,
    "scene-105::beats": 4,
    "scene-106": 16,
    "scene-106::notes": 4,
    "scene-104::remarks": 4,
    "scene-106::remarks": 4,
    "tom-arc": 10,
    "concept-vereinigung": 7,
  };
}

// Dieselbe Story im früheren Format: je Szene eine Versionsdatei, deren Text
// Beats, Ausformulierung und Notizen als Abschnitte enthält.
function oldSceneFormat(): { entities: AnyEntity[]; bodies: Record<string, string> } {
  const texts = freshBodies();
  const oldBodies: Record<string, string> = {};
  const list = freshEntities().filter((e) => !isSideText(e)).flatMap((e): AnyEntity[] => {
    oldBodies[e.id] = texts[e.id] ?? "";
    if (e.type !== "scene") return [e];
    const { summary, ...scene } = e;
    const notes = texts[`${e.id}::notes`];
    const rejected = e.id === "scene-106" ? "\n## Rejected\n\nEine frühere Fassung des Streits.\n" : "";
    oldBodies[e.id] = `\n# ${e.id === "scene-105" ? "Ein Hinweis" : e.title}\n\n${summary ?? ""}\n`;
    oldBodies[`${e.id}::v1`] = `\n# Version v1\n\n## Beats\n${texts[`${e.id}::beats`] ?? "\n1. \n"}\n## Ausformulierung\n${texts[e.id]}${rejected}${notes ? `\n## Notizen\n${notes}` : ""}`;
    return [scene as AnyEntity, { type: "scene-version", id: "v1", title: "", scene: e.id, label: "Entwurf", status: "draft" }];
  });
  return { entities: list, bodies: oldBodies };
}

const startsInOldFormat = typeof window !== "undefined" && new URLSearchParams(window.location?.search).get("scenes") === "old";
const initial = startsInOldFormat ? oldSceneFormat() : { entities: freshEntities(), bodies: freshBodies() };

const inOldFormat = () => entities.some((e) => e.type === "scene-version");

// Spiegelt ensure_writable: im früheren Format lehnt jeder schreibende Command ab.
const WRITE_COMMANDS = new Set([
  "update_entity_body", "update_entity", "update_entities_batch", "create_entity", "create_chapter", "delete_entity",
  "create_document", "create_scene", "delete_scene", "rename_scene", "split_scene", "replace_scene_texts", "create_event", "update_event", "delete_event",
]);

function nowTs(): string {
  return Math.floor(Date.now() / 1000).toString();
}

function freshModifiedAt(entities: AnyEntity[]): Record<string, string> {
  const ts = nowTs();
  const out: Record<string, string> = {};
  for (const e of entities) {
    const key = e.type === "scene-version" ? `${e.scene}::${e.id}` : e.id;
    out[key] = ts;
  }
  return out;
}

let entities: AnyEntity[] = initial.entities;
let bodies: Record<string, string> = initial.bodies;
let modifiedAt: Record<string, string> = freshModifiedAt(entities);
// Opaque fixture revision: covers entity metadata and body, like the native byte hash.
function mockRevision(entity: AnyEntity): string {
  return JSON.stringify([entity, bodies[bodyKey(entity)] ?? ""]);
}
// Statisch (kein `let`): ändert sich in der Mock-Session nie, da Entitäts-
// Felder hier nicht wirklich zu YAML re-serialisiert werden.
const frontmatterLines: Record<string, number> = freshFrontmatterLines();
let settings: Record<string, any> = {
  last_story_path: "/mock/story",
  image_pool_path: "/mock/pool",
  default_story_folder: null,
  auto_copy_images: false,
  cull_enabled: false,
  cull_db_path: null,
  cull_url: null,
  git_versioning_enabled: true,
  theme: "dark",
  editor_font: null,
  api_key: null,
  api_base_url: null,
  chat_session_warning_threshold: 20,
};

// Reading aloud in browser mode: a soft tone about as long as the text would sound.
function mockSpeech(text: string): ArrayBuffer {
  const rate = 8000;
  const samples = Math.round(rate * 0.065 * text.length);
  const view = new DataView(new ArrayBuffer(44 + samples * 2));
  const tag = (at: number, name: string) => [...name].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  tag(0, "RIFF"); view.setUint32(4, 36 + samples * 2, true); tag(8, "WAVE");
  tag(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, "data"); view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) view.setInt16(44 + i * 2, 900 * Math.sin((i / rate) * 2 * Math.PI * 220), true);
  return view.buffer;
}
// Prompts "sent" to cull from the chat (send_to_cull), for tests.
export const mockCullHandoffs: unknown[] = [];
// Chat-Sessions, wie im echten Backend PRO STORY-PFAD (siehe chat_sessions_path
// in src-tauri/src/lib.rs) statt in einer einzigen globalen Historie.
type MockChatSession = {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  messages: { role: string; content: string }[];
};
type MockChatStore = { active_session_id: string; sessions: MockChatSession[] };
const chatStores: Record<string, MockChatStore> = {};

function getChatStore(storyPath: string): MockChatStore {
  if (!chatStores[storyPath]) chatStores[storyPath] = { active_session_id: "", sessions: [] };
  return chatStores[storyPath];
}
// Git-Checkpoints (Mock): kein echtes Dateisystem/Git hier — bildet nur genug
// nach, damit der Wiederherstellen-Button in ChatPanel.tsx im Browser-Dev-
// Modus testbar ist. Jeder Checkpoint klont den aktuellen Mock-Story-Zustand;
// git_restore tauscht ihn zurück und feuert "story-changed" — dasselbe
// Event, das im echten Backend der Datei-Watcher auslöst —, damit App.tsx
// ganz normal per loadStory() neu lädt, ohne eigene Mock-spezifische Pfade.
let checkpointCounter = 0;
const checkpoints = new Map<
  string,
  { entities: AnyEntity[]; bodies: Record<string, string>; modifiedAt: Record<string, string> }
>();

// Verlauf (git_log) als einfache Liste, neueste zuletzt.
const mockLog: { id: string; parent: string | null; message: string; timestamp: number; manual: boolean }[] = [];

function mockCheckpoint(message = "Checkpoint", manual = false, at?: number) {
  checkpointCounter += 1;
  const id = checkpointCounter.toString(16).padStart(7, "0").padEnd(40, "f");
  checkpoints.set(id, {
    entities: entities.map((e) => ({ ...e })),
    bodies: { ...bodies },
    modifiedAt: { ...modifiedAt },
  });
  const timestamp = at ?? Math.floor(Date.now() / 1000);
  mockLog.push({ id, parent: mockLog[mockLog.length - 1]?.id ?? null, message, timestamp, manual });
  return { id, short_id: id.slice(0, 10), timestamp };
}

// Ein paar Punkte aus den letzten Tagen, damit die Verlauf-Seite im Browser
// etwas zu zeigen hat: der Startstand mit leicht anderen Werten, dann ein
// eigener und ein paar automatische Punkte. Einmal beim ersten Git-Aufruf.
let mockHistorySeeded = false;
function seedMockHistory() {
  if (mockHistorySeeded) return;
  mockHistorySeeded = true;
  const real = { entities: entities.map((e) => ({ ...e })), bodies: { ...bodies } };
  const now = Math.floor(Date.now() / 1000);
  const day = 86400;
  const character = entities.find((e) => e.type === "character");
  const scene = entities.find((e) => e.type === "scene");
  if (character) entities = entities.map((e) => (e === character ? { ...e, role: "Nebenfigur" } : e));
  if (scene) bodies = { ...bodies, [scene.id]: "\nDer Rauch hing tief.\n" };
  mockCheckpoint("Initial-Checkpoint", false, now - 3 * day);
  entities = real.entities.map((e) => (character && e.id === character.id ? { ...e, role: "Nebenfigur" } : e));
  bodies = { ...real.bodies };
  mockCheckpoint("Vor Agent-Anfrage: Schreib die Hafenszene weiter", false, now - 2 * day);
  mockCheckpoint("Nach Agent-Antwort", false, now - 2 * day + 90);
  entities = real.entities.map((e) => ({ ...e }));
  mockCheckpoint("Hafenszene überarbeitet", true, now - day);
  mockCheckpoint("Vor dem Löschen der Szene „Entwurf“", false, now - 3600);
}

function mockWorktreeDiff() {
  const head = mockLog[mockLog.length - 1];
  if (!head) return { head: null, entities: [], other_files: [] };
  const snap = checkpoints.get(head.id)!;
  return { head: head.id, entities: diffMockEntities(snap.entities, entities, snap.bodies, bodies), other_files: [] };
}

function requireCheckpoint(id: string) {
  if (!/^[a-f\d]{40}$/i.test(id)) throw { code: "git_invalid_checkpoint_id", id };
  const checkpoint = checkpoints.get(id.toLowerCase());
  if (!checkpoint) throw { code: "git_checkpoint_unavailable", id, detail: "Checkpoint missing in browser fixtures" };
  return checkpoint;
}

// Ein kleiner Mock-Pool: farbige SVG-Platzhalter als data:-URIs (der Mock
// hat keinen Asset-Server, convertFileSrc gibt den Pfad unverändert zurück).
// Zwei Paare sehen sich absichtlich ähnlich — genau der Fall, für den die
// große Vorschau vor dem Anhängen da ist.
const MOCK_POOL_IMAGES = [
  ["a1b2c3d4e5f6", "tom-portrait.png", "#b45309", "Tom"],
  ["a1b2c3d4e5f7", "tom-portrait-2.png", "#b45319", "Tom 2"],
  ["b2c3d4e5f6a7", "felix.png", "#1d4ed8", "Felix"],
  ["c3d4e5f6a7b8", "hafenbar.png", "#be123c", "Hafenbar"],
  ["d4e5f6a7b8c9", "lager.png", "#9f1239", "Lager"],
  ["e5f6a7b8c9d0", "marktfest.png", "#047857", "Marktfest"],
  ["f6a7b8c9d0e1", "cover.png", "#4c1d95", "Cover"],
  ["0a1b2c3d4e5f", "skizze-1.png", "#3f3f46", "Skizze 1"],
  ["1a2b3c4d5e6f", "skizze-2.png", "#52525b", "Skizze 2"],
].map(([hash, filename, color, label], i) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1024" viewBox="0 0 768 1024"><rect width="768" height="1024" fill="${color}"/><text x="384" y="540" font-family="sans-serif" font-size="72" fill="white" text-anchor="middle">${label}</text></svg>`;
  const path = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  return { hash, filename, path: path, thumb_path: path, created_at: 1_760_000_000 + i * 3600 };
});

// cull data for most of the mock pool (cull is optional; switch it on in the
// settings to see the filter row). The two sketches are not in cull.
// Image framing of the mock story (image-meta.yaml), kept in memory.
const mockImageFrames: Record<string, { focus: [number, number]; zoom: number }> = {};
const mockImageNotes: Record<string, string> = {};

const MOCK_CULL = {
  projects: ["Demo 01", "Comic", "Examples"],
  collections: ["Favourites", "sweb"],
  images: ([
    ["a1b2c3d4e5f6", "Demo 01", 4, 7, ["sweb"], "portrait of a young man, blue coat"],
    ["a1b2c3d4e5f7", "Demo 01", null, 8, [], "portrait of a young man, blue coat, variant"],
    ["b2c3d4e5f6a7", "Comic", 3, 6, ["sweb", "Favourites"], "comic style portrait, ink lines"],
    ["c3d4e5f6a7b8", "Comic", 5, 9, [], "harbour bar at night, comic style"],
    ["d4e5f6a7b8c9", "Demo 01", 2, 5, [], "harbour, warehouse district"],
    ["e5f6a7b8c9d0", "Examples", null, 4, [], "market festival, lanterns"],
    ["f6a7b8c9d0e1", "Comic", 4, 6, ["Favourites"], "book cover, bold title"],
  ] as const).map(([hash, project, rating, grade, collections, prompt], i) => ({
    hash, cull_id: i + 1, project, rating, grade, collections: [...collections], prompt, model: project === "Comic" ? "flux-dev" : "sdxl",
    critique: i % 3 === 2 ? null : `Prompt match: the key elements are there (${prompt}), but the framing is tighter than asked and one detail is missing. Image quality: clean lines and consistent lighting, slight noise in the shadows. Physical coherence: hands and posture read correctly; the background perspective drifts a little on the left edge, which is noticeable at full size. Overall a usable image that would benefit from a second pass on the composition.`,
    grade_prompt: i % 3 === 2 ? null : Math.max(1, grade - 1),
    grade_quality: i % 3 === 2 ? null : grade,
    grade_coherence: i % 3 === 2 ? null : Math.min(10, grade + 1),
    grade_guidance: i === 0 ? 6 : null,
  })),
};

// Hashes, die per "copy_image_to_story" story-lokal "kopiert" wurden (Mock
// simuliert nur die Verknüpfung, kein echtes Dateisystem).
let storyImageHashes: string[] = [];

// Images added from outside the pool (file dialog, Finder drop). The mock keeps
// them as data URLs, since it has no file system to copy them into.
const importedImages: { hash: string; path: string; thumb_path: string; filename: string; created_at: number }[] = [];

async function importMockImage(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const ext = name.toLowerCase().match(/\.(png|jpe?g|gif|webp|svg)$/)?.[1];
  if (!ext) throw { code: "image_not_supported", name };
  if (bytes.length === 0) throw { code: "image_read_failed", name, detail: "empty file" };
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hash = Array.from(digest.slice(0, 6), (b) => b.toString(16).padStart(2, "0")).join("");
  const existing = importedImages.find((img) => img.hash === hash);
  if (existing) return { ...existing };
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const mime = ext === "svg" ? "image/svg+xml" : ext === "jpg" ? "image/jpeg" : `image/${ext}`;
  const path = `data:${mime};base64,${btoa(binary)}`;
  const img = { hash, path, thumb_path: path, filename: `${hash}.${ext}`, created_at: Math.floor(Date.now() / 1000) };
  importedImages.push(img);
  return { ...img };
}

// The browser stands in for the native dialog with a file input.
function pickMockImage(): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      try {
        resolve(await importMockImage(file.name, new Uint8Array(await file.arrayBuffer())));
      } catch (error) {
        reject(error);
      }
    });
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

function bodyKey(e: AnyEntity): string {
  return e.type === "scene-version" ? `${e.scene}::${e.id}` : e.id;
}

// git_diff_turn (Mock): vergleicht zwei Checkpoint-Snapshots direkt (statt
// echtem git-Tree-Diff) — reicht, um EntityDiffView im Browser mit
// realistischen Daten zu testen; kein Anspruch auf Feld-für-Feld-Parität mit
// sweb::diff::diff_commits (siehe src/diff.rs für die echte Logik).
const MOCK_DIFF_FIELDS: Record<string, { label: string; key: string; list?: boolean }[]> = {
  character: [
    { label: "Rolle", key: "role" },
    { label: "Art", key: "kind" },
    { label: "Aliase", key: "aliases", list: true },
  ],
  scene: [
    { label: "Fokus", key: "focus" },
    { label: "Charaktere", key: "characters", list: true },
    { label: "Ort", key: "location" },
    { label: "Kapitel", key: "chapter" },
  ],
  location: [{ label: "Übergeordneter Ort", key: "parent" }],
  chapter: [{ label: "Reihenfolge", key: "order", list: true }],
  event: [
    { label: "Beschreibung", key: "description" },
    { label: "Kategorie", key: "category" },
  ],
  concept: [{ label: "Art", key: "kind" }],
};

// Leerstring zählt wie null/undefined ("kein Wert") — sonst würde z.B. ein
// Status, der beim Speichern von undefined auf "" normalisiert wird (ohne
// inhaltliche Änderung), fälschlich als Diff auftauchen. Spiegelt Rusts
// non_empty()-Helfer in src/diff.rs.
function mockNorm(v: any): any {
  return v === undefined || v === null || v === "" ? null : v;
}

function mockDiffScalar(field: string, before: any, after: any) {
  const b = mockNorm(before);
  const a = mockNorm(after);
  if (b === a) return null;
  return { kind: "scalar", field, before: b != null ? String(b) : null, after: a != null ? String(a) : null };
}

function mockDiffList(field: string, before: string[] = [], after: string[] = []) {
  const added = after.filter((x) => !before.includes(x));
  const removed = before.filter((x) => !after.includes(x));
  if (added.length === 0 && removed.length === 0) return null;
  return { kind: "list", field, added, removed };
}

function mockPath(e: AnyEntity): string {
  return `${e.type}/${isSideText(e) ? e.scene : e.id}.md`;
}

// Beats und Notizen nennen wie im Backend die ID ihrer Szene.
const changeId = (e: AnyEntity) => (isSideText(e) ? e.scene! : e.id);

function diffMockEntities(
  beforeEntities: AnyEntity[],
  afterEntities: AnyEntity[],
  beforeBodies: Record<string, string>,
  afterBodies: Record<string, string>,
) {
  const beforeById = new Map(beforeEntities.map((e) => [e.id, e]));
  const afterById = new Map(afterEntities.map((e) => [e.id, e]));
  const allIds = new Set([...beforeById.keys(), ...afterById.keys()]);
  const result: any[] = [];

  for (const id of allIds) {
    const b = beforeById.get(id);
    const a = afterById.get(id);
    if (!b && a) {
      result.push({
        entity_id: a ? changeId(a) : changeId(b!), entity_type: a.type, title: a.title, path: mockPath(a), kind: "added", fields: [], body_changed: true,
        body_before: null, body_after: afterBodies[bodyKey(a)] ?? "",
      });
      continue;
    }
    if (b && !a) {
      result.push({
        entity_id: a ? changeId(a) : changeId(b!), entity_type: b.type, title: b.title, path: mockPath(b), kind: "removed", fields: [], body_changed: false,
        body_before: beforeBodies[bodyKey(b)] ?? "", body_after: null,
      });
      continue;
    }
    if (!b || !a) continue;

    const fields: (ReturnType<typeof mockDiffScalar> | ReturnType<typeof mockDiffList>)[] = [
      mockDiffScalar("Titel", b.title, a.title),
      mockDiffScalar("Status", b.status, a.status),
    ];
    for (const spec of MOCK_DIFF_FIELDS[a.type] ?? []) {
      fields.push(spec.list ? mockDiffList(spec.label, b[spec.key], a[spec.key]) : mockDiffScalar(spec.label, b[spec.key], a[spec.key]));
    }
    const filteredFields = fields.filter((f): f is NonNullable<typeof f> => f !== null);
    const key = bodyKey(a);
    const bodyChanged = (beforeBodies[key] ?? "") !== (afterBodies[key] ?? "");
    if (filteredFields.length === 0 && !bodyChanged) continue;
    result.push({
      entity_id: a ? changeId(a) : changeId(b!), entity_type: a.type, title: a.title, path: mockPath(a), kind: "modified", fields: filteredFields, body_changed: bodyChanged,
      body_before: bodyChanged ? beforeBodies[key] ?? "" : null,
      body_after: bodyChanged ? afterBodies[key] ?? "" : null,
    });
  }
  return result;
}

// Mirrors writer::merge_changes: with a base only the fields base -> entity changed are taken;
// a changed field the stored entity holds with a third value refuses the save.
function mergeBased(current: AnyEntity, entity: AnyEntity, base: AnyEntity | undefined): AnyEntity {
  if (!base) return { ...entity };
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const keys = [...new Set([...Object.keys(base), ...Object.keys(entity)])]
    .filter((key) => !same((base as Record<string, unknown>)[key], (entity as Record<string, unknown>)[key]));
  const get = (e: AnyEntity, key: string) => (e as Record<string, unknown>)[key];
  const fields = keys.filter((key) => !same(get(current, key), get(base, key)) && !same(get(current, key), get(entity, key)));
  if (fields.length > 0) throw { code: "fields_changed", path: `/mock/story/${entity.id}.md`, fields };
  const merged: Record<string, unknown> = { ...current };
  for (const key of keys) merged[key] = get(entity, key);
  return merged as AnyEntity;
}

function findIndex(target: AnyEntity): number {
  return entities.findIndex(
    (e) =>
      e.type === target.type &&
      (isSideText(target) ? e.scene === target.scene : e.id === target.id) &&
      (target.type !== "scene-version" || e.scene === target.scene)
  );
}

// ───────────────────────── Kanten (Port von graph.rs::collect_edges)

function buildGraphEdges(
  entityList: AnyEntity[]
): { from: string; to: string; kind: string; label?: string; reverse_label?: string }[] {
  const ids = new Set(entityList.map((e) => e.id));
  const result: { from: string; to: string; kind: string; label?: string; reverse_label?: string }[] = [];
  function add(from: string, to: string | undefined, kind: string) {
    if (to && ids.has(to)) result.push({ from, to, kind });
  }
  function addMany(from: string, tos: string[] | undefined, kind: string) {
    for (const to of tos ?? []) add(from, to, kind);
  }
  function addRelationship(from: string, to: string | undefined, label: string, reverseLabel?: string) {
    if (to && ids.has(to)) result.push({ from, to, kind: "relationship", label, reverse_label: reverseLabel });
  }
  for (const e of entityList) {
    const from = e.id;
    switch (e.type) {
      case "scene":
        add(from, e.focus, "focus");
        addMany(from, e.characters, "present");
        add(from, e.location, "located");
        add(from, e.chapter, "in_chapter");
        // Szenen tragen den Vorgänger unter dem wire-Key "timeline-after"
        // (Bindestrich), nicht timeline_after.
        add(from, e["timeline-after"], "timeline_after");
        add(from, e.event, "marks");
        break;
      case "scene-version":
        add(from, e.scene, "version_of");
        break;
      case "location":
        add(from, e.parent, "child_of");
        break;
      case "chapter":
        addMany(from, e.order, "orders");
        break;
      case "event":
        add(from, e["timeline-after"], "timeline_after");
        break;
      case "character":
        for (const rel of e.relationships ?? []) {
          addRelationship(from, rel.target, rel.label, rel.reverse_label);
        }
        break;
      default:
        break;
    }
  }
  return result;
}

// ───────────────────────── Mini-Event-Bus (für listen/emit, z.B. Chat-Streaming)

type Handler = (e: { payload: any }) => void;
const listeners = new Map<string, Set<Handler>>();

function emit(event: string, payload: any) {
  for (const h of listeners.get(event) ?? []) h({ payload });
}

export function mockListen<T>(event: string, handler: (e: { payload: T }) => void) {
  let set = listeners.get(event);
  if (!set) {
    set = new Set();
    listeners.set(event, set);
  }
  set.add(handler as Handler);
  return Promise.resolve(() => {
    set!.delete(handler as Handler);
  });
}

// ───────────────────────── full_timeline (Port von src/graph.rs::full_timeline)
//
// Szenen und Events tragen ihren Vorgänger wie im echten Backend unter dem
// wire-Key "timeline-after" (Bindestrich).
// Frühere Version dieser Funktion kannte gar keine "standalone Szene ohne
// Event, aber mit eigenem Vorgänger"-Kategorie -- jede eventlose Szene fiel
// in den unassigned-Bucket, unabhängig von ihrem timeline-after. Echtes
// Verhalten (graph.rs::full_timeline) unterscheidet drei Fälle, siehe unten.
function fullTimeline(): any[] {
  const events = entities.filter((e) => e.type === "event");
  const allScenes = entities.filter((e) => e.type === "scene");
  const sceneAfter = (s: AnyEntity): string | undefined => s["timeline-after"];

  // 2. Szenen aufteilen: a) mit Event -> unter ihr Event gruppieren,
  //    b) ohne Event, aber mit eigenem Vorgänger -> standalone-Knoten,
  //    c) ohne Event und ohne Vorgänger -> unassigned-Bucket.
  const scenesByEvent: Record<string, { id: string; title: string; date: string }[]> = {};
  const standaloneIds: string[] = [];
  for (const s of allScenes) {
    if (s.event) {
      (scenesByEvent[s.event] ??= []).push({ id: s.id, title: s.title, date: s.date ?? "" });
    } else if (sceneAfter(s)) {
      standaloneIds.push(s.id);
    } else {
      (scenesByEvent["__unassigned"] ??= []).push({ id: s.id, title: s.title, date: s.date ?? "" });
    }
  }

  // #1: Szenen innerhalb eines Events nach ihrer eigenen timeline-after-Kette
  // sortieren (nicht alphabetisch) -- das ist genau die Fähigkeit, die das
  // gleichzeitige Setzen von `event` + `timeline-after` einer Szene nutzt.
  for (const key of Object.keys(scenesByEvent)) {
    if (key === "__unassigned") continue;
    const stubs = scenesByEvent[key];
    if (stubs.length <= 1) continue;
    const idSet = new Set(stubs.map((s) => s.id));
    const indeg: Record<string, number> = Object.fromEntries(stubs.map((s) => [s.id, 0]));
    const adj: Record<string, string[]> = {};
    for (const s of allScenes) {
      if (!idSet.has(s.id)) continue;
      const after = sceneAfter(s);
      if (after && after !== s.id && idSet.has(after)) {
        indeg[s.id] += 1;
        (adj[after] ??= []).push(s.id);
      }
    }
    let queue = stubs.map((s) => s.id).filter((id) => indeg[id] === 0).sort().reverse();
    const order: string[] = [];
    while (queue.length) {
      const id = queue.pop()!;
      order.push(id);
      for (const n of adj[id] ?? []) {
        indeg[n] -= 1;
        if (indeg[n] === 0) queue.push(n);
      }
    }
    order.push(...stubs.map((s) => s.id).filter((id) => indeg[id] > 0).sort());
    const pos = new Map(order.map((id, i) => [id, i]));
    stubs.sort((a, b) => (pos.get(a.id) ?? 999) - (pos.get(b.id) ?? 999));
  }

  // 3. Events + standalone-Szenen topologisch nach timeline-after sortieren.
  // Beide teilen sich denselben Kanten-Typ -- eine standalone-Szene kann nach
  // einem Event ODER einer anderen standalone-Szene kommen.
  const eventIds = events.map((e) => e.id);
  const nodeIds = [...eventIds, ...standaloneIds];
  const nodeSet = new Set(nodeIds);
  const eventIdSet = new Set(eventIds);
  function nodeAfter(id: string): string | undefined {
    return eventIdSet.has(id)
      ? events.find((e) => e.id === id)?.["timeline-after"]
      : sceneAfter(allScenes.find((s) => s.id === id)!);
  }
  function nodeDate(id: string): string {
    return (eventIdSet.has(id) ? events.find((e) => e.id === id)?.date : allScenes.find((s) => s.id === id)?.date) ?? "";
  }
  const indegree: Record<string, number> = Object.fromEntries(nodeIds.map((id) => [id, 0]));
  const adj: Record<string, string[]> = {};
  // Wie graph.rs: eine Kante auf eine Event-eigene Szene zählt als "nach
  // deren Event" (die Szene selbst ist kein Achsen-Knoten).
  const owningEvent = new Map(
    allScenes.filter((s) => s.event && eventIdSet.has(s.event)).map((s) => [s.id, s.event as string])
  );
  for (const id of nodeIds) {
    const rawTo = nodeAfter(id);
    const to = rawTo ? owningEvent.get(rawTo) ?? rawTo : rawTo;
    if (!to || to === id || !nodeSet.has(to)) continue;
    indegree[id] += 1;
    (adj[to] ??= []).push(id);
  }
  // Vereinfachtes Datums-Tie-Break gegenüber graph.rs (dort: leer=ans Ende in
  // beide Richtungen) -- für den Mock reicht "leer zuletzt, sonst aufsteigend".
  const byDateAsc = (a: string, b: string) => {
    const da = nodeDate(a), db = nodeDate(b);
    if (!da && !db) return 0;
    if (!da) return 1;
    if (!db) return -1;
    return da.localeCompare(db);
  };
  let queue = nodeIds.filter((id) => indegree[id] === 0).sort(byDateAsc).reverse();
  const order: string[] = [];
  while (queue.length) {
    const id = queue.pop()!;
    order.push(id);
    for (const n of adj[id] ?? []) {
      indegree[n] -= 1;
      if (indegree[n] === 0) queue.push(n);
    }
  }
  order.push(...nodeIds.filter((id) => indegree[id] > 0).sort(byDateAsc));

  const result: any[] = [];
  for (const id of order) {
    if (eventIdSet.has(id)) {
      const ev = events.find((e) => e.id === id)!;
      result.push({
        type: "event",
        id: ev.id,
        title: ev.title,
        date: ev.date ?? "",
        description: ev.description ?? "",
        after: ev["timeline-after"] ?? "",
        importance: ev.importance ?? 3,
        category: ev.category ?? "",
        status: ev.status ?? "",
        scenes: scenesByEvent[id] ?? [],
      });
    } else {
      const sc = allScenes.find((s) => s.id === id)!;
      result.push({
        type: "standalone_scene",
        id: sc.id,
        title: sc.title,
        date: sc.date ?? "",
        after: sceneAfter(sc) ?? "",
        status: sc.status ?? "",
      });
    }
  }
  const unassigned = scenesByEvent["__unassigned"];
  if (unassigned?.length) {
    result.push({ type: "unassigned_bucket", scenes: unassigned });
  }
  return result;
}

// ───────────────────────── Event-Kette umhängen (vereinfachter Port von writer.rs)

function repointSuccessor(afterId: string, newAfter: string | undefined) {
  const successor = entities.find((e) => e.type === "event" && e["timeline-after"] === afterId);
  if (successor) successor["timeline-after"] = newAfter;
}

// ───────────────────────── Kapitel-Kette sortieren (Port von graph.rs::chapters_sorted)

function chaptersSortedIds(list: AnyEntity[]): string[] {
  const chapters = list.filter((e) => e.type === "chapter");
  const ids = chapters.map((e) => e.id);
  if (ids.length <= 1) return ids;
  const idSet = new Set(ids);
  const indegree: Record<string, number> = Object.fromEntries(ids.map((id) => [id, 0]));
  const adj: Record<string, string[]> = {};
  for (const c of chapters) {
    if (c.after && idSet.has(c.after)) {
      indegree[c.id] += 1;
      (adj[c.after] ??= []).push(c.id);
    }
  }
  const titleOf = (id: string) => chapters.find((c) => c.id === id)?.title ?? "";
  const queue = ids.filter((id) => indegree[id] === 0).sort((a, b) => titleOf(b).localeCompare(titleOf(a)));
  const order: string[] = [];
  while (queue.length) {
    const id = queue.pop()!;
    order.push(id);
    for (const n of adj[id] ?? []) {
      indegree[n] -= 1;
      if (indegree[n] === 0) queue.push(n);
    }
  }
  order.push(...ids.filter((id) => indegree[id] > 0).sort((a, b) => titleOf(a).localeCompare(titleOf(b))));
  return order;
}

// Spiegelt lib.rs::load_story: Kapitel werden stabil nach ihrer after-Kette an
// den Anfang der Entity-Liste sortiert, damit "Nummer = Array-Index" im
// Frontend stimmt. Ohne das würde z.B. ein per create_chapter mitten in die
// Kette eingehängtes Kapitel an seiner Einfüge-Position im Array landen statt
// an seiner tatsächlichen Lese-Reihenfolge-Position.
function sortEntitiesByChapterChain(list: AnyEntity[]): AnyEntity[] {
  const order = chaptersSortedIds(list);
  const pos = new Map(order.map((id, i) => [id, i]));
  return [...list].sort((a, b) => {
    const ka = a.type === "chapter" ? pos.get(a.id) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
    const kb = b.type === "chapter" ? pos.get(b.id) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
    return ka - kb;
  });
}

// ───────────────────────── Command-Dispatch

function validateId(id: string) {
  if (!id.trim() || id === "." || id === ".." || /[\\/\p{Cc}]/u.test(id)) {
    throw { code: "invalid_entity_id", id };
  }
}

function removeEntry(entity: AnyEntity) {
  entities = entities.filter((e) => e !== entity);
  delete bodies[bodyKey(entity)];
  delete modifiedAt[bodyKey(entity)];
}

function ensureNewId(id: string) {
  validateId(id);
  if (entities.some((entity) => entity.type !== "scene-version" && entity.id === id)) {
    throw { code: "entity_id_taken", id };
  }
}

function requireEntity(id: string, expected?: string): AnyEntity {
  const entity = entities.find((e) => e.type !== "scene-version" && e.id === id);
  if (!entity) throw { code: "entity_not_found", id };
  if (expected && entity.type !== expected) {
    throw { code: "entity_type_mismatch", id, expected, actual: entity.type };
  }
  return entity;
}

const mockChatTimers = new Map<string, ReturnType<typeof setInterval>>();

// The server for a tablet; the browser tab has none, only its settings.
const mockTablet = {
  enabled: false,
  error: null,
  port: 8290,
  code: null as string | null,
  devices: [{ id: "d1", name: "Android", paired_at: 1_780_000_000 }],
};

export async function mockInvoke(cmd: string, args: Record<string, any>): Promise<any> {
  // Winzige künstliche Latenz, damit Ladezustände (Spinner) sichtbar bleiben.
  await new Promise((r) => setTimeout(r, 80));

  if (WRITE_COMMANDS.has(cmd) && inOldFormat()) throw { code: "story_needs_migration" };

  switch (cmd) {
    case "load_settings":
      return { ...settings, language: window.localStorage.getItem("sweb.mock.language") };
    case "save_settings":
      settings = { ...args.settings };
      if (settings.language) window.localStorage.setItem("sweb.mock.language", settings.language);
      else window.localStorage.removeItem("sweb.mock.language");
      return null;

    case "list_chat_sessions": {
      const store = getChatStore(args.storyPath);
      return { active_session_id: store.active_session_id, sessions: store.sessions.map((s) => ({ ...s })) };
    }
    case "save_chat_session": {
      const store = getChatStore(args.storyPath);
      const incoming = args.session as MockChatSession;
      const now = Math.floor(Date.now() / 1000);
      const idx = store.sessions.findIndex((s) => s.id === incoming.id);
      const saved: MockChatSession = {
        ...incoming,
        created_at: incoming.created_at || (idx >= 0 ? store.sessions[idx].created_at : now),
        updated_at: now,
      };
      if (idx >= 0) store.sessions[idx] = saved;
      else store.sessions.push(saved);
      store.active_session_id = saved.id;
      return { active_session_id: store.active_session_id, sessions: store.sessions.map((s) => ({ ...s })) };
    }
    case "delete_chat_session": {
      const store = getChatStore(args.storyPath);
      store.sessions = store.sessions.filter((s) => s.id !== args.sessionId);
      if (store.active_session_id === args.sessionId) {
        const latest = [...store.sessions].sort((a, b) => b.updated_at - a.updated_at)[0];
        store.active_session_id = latest ? latest.id : "";
      }
      return { active_session_id: store.active_session_id, sessions: store.sessions.map((s) => ({ ...s })) };
    }

    case "load_story":
      return {
        entities: sortEntitiesByChapterChain(entities).map((e) => (isSideText(e) ? { type: e.type, scene: e.scene } : e)),
        edges: buildGraphEdges(entities),
        bodies: { ...bodies },
        revisions: Object.fromEntries(entities.map(entity => [bodyKey(entity), mockRevision(entity)])),
        modified_at: { ...modifiedAt },
        frontmatter_lines: { ...frontmatterLines },
      };

    case "git_init_story":
      return null;
    // Feste Angaben passend zu oldSceneFormat(); die echte Prüfung steht in src/scene_format.rs.
    case "preview_scene_migration": {
      if (!inOldFormat()) return { scenes: 0, beats: 0, notes: 0, version_files: 0, prose_words: 0, notices: [], mentions: [], problems: [] };
      return {
        scenes: 3, beats: 2, notes: 1, version_files: 3, prose_words: 24,
        notices: [
          { scene: "scene-104", notices: [{ kind: "status_taken", status: "draft" }] },
          { scene: "scene-105", notices: [{ kind: "heading_dropped", heading: "Ein Hinweis" }, { kind: "field_dropped", field: "status", value: "draft" }] },
          { scene: "scene-106", notices: [{ kind: "section_to_notes", heading: "Rejected", words: 5 }] },
        ],
        mentions: ["Notes/arbeitsweise.md"],
        problems: [],
      };
    }
    case "migrate_scenes": {
      if (settings.git_versioning_enabled === false) throw { code: "git_disabled" };
      if (!inOldFormat()) return null;
      seedMockHistory();
      mockCheckpoint("Vor der Umstellung der Szenen");
      entities = freshEntities();
      bodies = freshBodies();
      bodies["scene-106::notes"] += "\n## Rejected\n\nEine frühere Fassung des Streits.\n";
      modifiedAt = freshModifiedAt(entities);
      return mockCheckpoint("Szenen umgestellt");
    }
    case "git_checkpoint":
      if (settings.git_versioning_enabled === false) return null;
      seedMockHistory();
      return mockCheckpoint(args.message);
    case "git_has_changes":
      if (settings.git_versioning_enabled === false) return null;
      seedMockHistory();
      return mockWorktreeDiff().entities.length > 0;
    case "git_commit_manual": {
      if (settings.git_versioning_enabled === false) throw { code: "git_disabled" };
      seedMockHistory();
      if (mockWorktreeDiff().entities.length === 0) return null;
      return mockCheckpoint(args.message, true);
    }
    case "git_log": {
      if (settings.git_versioning_enabled === false) throw { code: "git_disabled" };
      seedMockHistory();
      const ordered = [...mockLog].reverse();
      const from = args.start ? ordered.findIndex((e) => e.id === args.start) : 0;
      return ordered.slice(Math.max(0, from), Math.max(0, from) + args.limit).map((e) => ({ ...e, short_id: e.id.slice(0, 10) }));
    }
    case "git_diff_worktree":
      if (settings.git_versioning_enabled === false) throw { code: "git_disabled" };
      seedMockHistory();
      return mockWorktreeDiff();
    case "git_restore": {
      if (settings.git_versioning_enabled === false) throw { code: "git_disabled" };
      seedMockHistory();
      const snapshot = requireCheckpoint(args.commitId);
      if (mockWorktreeDiff().entities.length > 0) mockCheckpoint("Vor Wiederherstellung");
      entities = snapshot.entities.map((e) => ({ ...e }));
      bodies = { ...snapshot.bodies };
      modifiedAt = { ...snapshot.modifiedAt };
      const result = mockCheckpoint(`Wiederhergestellt auf ${args.commitId.slice(0, 10)}`);
      emit("story-changed", {});
      return result;
    }
    case "git_restore_entry": {
      if (settings.git_versioning_enabled === false) throw { code: "git_disabled" };
      seedMockHistory();
      const snapshot = requireCheckpoint(args.commitId);
      const entryId = [...entities, ...snapshot.entities].find((e) => mockPath(e) === args.filePath)?.id ?? args.entityId;
      const label = args.title || args.entityId;
      // Wie im Backend: beide Punkte enthalten nur diesen Eintrag, andere
      // ungesicherte Änderungen bleiben ungesichert.
      const withEntry = (from: AnyEntity | undefined, fromBodies: Record<string, string>) => {
        const head = checkpoints.get(mockLog[mockLog.length - 1].id)!;
        let list = head.entities.filter((e) => e.id !== entryId).map((e) => ({ ...e }));
        const headIndex = head.entities.findIndex((e) => e.id === entryId);
        if (from) list = headIndex >= 0 ? head.entities.map((e) => (e.id === entryId ? { ...from } : { ...e })) : [...list, { ...from }];
        const listBodies = { ...head.bodies };
        if (from) listBodies[bodyKey(from)] = fromBodies[bodyKey(from)] ?? "";
        return { entities: list, bodies: listBodies };
      };
      const commitState = (state: { entities: AnyEntity[]; bodies: Record<string, string> }, message: string) => {
        const real = { entities, bodies };
        entities = state.entities;
        bodies = state.bodies;
        const head = checkpoints.get(mockLog[mockLog.length - 1].id)!;
        const changed = diffMockEntities(head.entities, entities, head.bodies, bodies).length > 0;
        const result = changed ? mockCheckpoint(message) : null;
        entities = real.entities;
        bodies = real.bodies;
        return result;
      };
      commitState(withEntry(entities.find((e) => e.id === entryId), bodies), `Vor Wiederherstellung von „${label}“`);
      const old = snapshot.entities.find((e) => e.id === entryId);
      if (!old) entities = entities.filter((e) => e.id !== entryId);
      else if (entities.some((e) => e.id === entryId)) entities = entities.map((e) => (e.id === entryId ? { ...old } : e));
      else entities = [...entities, { ...old }];
      if (old) bodies = { ...bodies, [bodyKey(old)]: snapshot.bodies[bodyKey(old)] ?? "" };
      const result = commitState(withEntry(old, snapshot.bodies), `Wiederhergestellt: „${label}“ von ${args.commitId.slice(0, 10)}`);
      emit("story-changed", {});
      return result;
    }
    case "git_diff_turn": {
      if (settings.git_versioning_enabled === false) throw { code: "git_disabled" };
      const before = requireCheckpoint(args.before);
      const after = requireCheckpoint(args.after);
      return diffMockEntities(before.entities, after.entities, before.bodies, after.bodies);
    }

    case "update_entity_body": {
      const idx = findIndex(args.entity);
      if (idx === -1 && isSideText(args.entity)) {
        requireEntity(args.entity.scene, "scene");
        if (args.expectedRevision) throw { code: "file_changed", kind: "conflict", current: { body: "", revision: "" } };
        if (!args.body.trim()) return { modified_at: "", revision: "" };
        const created = sideText(args.entity.scene, args.entity.type.slice("scene-".length));
        entities.push(created);
        bodies[created.id] = args.body;
        modifiedAt[created.id] = nowTs();
        return { modified_at: modifiedAt[created.id], revision: mockRevision(created) };
      }
      if (idx === -1) throw { code: "entity_not_found", id: args.entity.id, kind: "io", current: null };
      const current = entities[idx];
      const revision = mockRevision(current);
      if (args.expectedRevision !== revision) {
        throw { code: "file_changed", kind: "conflict", current: { body: bodies[bodyKey(current)] ?? "", revision } };
      }
      // Beats und Notizen haben nur eine Datei, solange etwas darin steht.
      if (isSideText(current) && !args.body.trim()) {
        removeEntry(current);
        return { modified_at: "", revision: "" };
      }
      bodies[bodyKey(current)] = args.body;
      const ts = nowTs(); modifiedAt[bodyKey(current)] = ts;
      return { modified_at: ts, revision: mockRevision(current) };
    }

    case "update_entity": {
      const entity = args.entity as AnyEntity;
      const idx = findIndex(entity);
      if (idx === -1) throw { code: "entity_not_found", id: entity.id };
      entities[idx] = mergeBased(entities[idx], entity, args.base as AnyEntity | undefined);
      // Wie im Backend: ohne body bleibt der Text unangetastet (Metadaten-Save).
      if (typeof args.body === "string") bodies[bodyKey(entity)] = args.body;
      const ts = nowTs();
      modifiedAt[bodyKey(entity)] = ts;
      // Spiegelt den echten Rückgabewert (siehe update_entity in lib.rs):
      // der neue modified_at-Zeitstempel, den EditorView.flushSave für den
      // lokalen Patch statt eines vollen Reloads nutzt.
      return ts;
    }

    // Spiegelt write_entities_batch (writer.rs): alles oder nichts. Alle
    // Ziel-Entities werden VOR dem ersten Schreiben aufgelöst; fehlt eine,
    // wird die gesamte Charge abgelehnt, bevor irgendetwas geändert wurde.
    case "update_entities_batch": {
      const updates = args.updates as { entity: AnyEntity; base?: AnyEntity }[];
      const seen = new Set<number>();
      const indices = updates.map(({ entity }) => {
        const idx = findIndex(entity);
        if (idx === -1) throw { code: "entity_not_found", id: entity.id };
        if (seen.has(idx)) throw { code: "duplicate_batch_entry", id: entity.id };
        seen.add(idx);
        return idx;
      });
      const snapshotEntities = entities.map((e) => ({ ...e }));
      const snapshotBodies = { ...bodies };
      const snapshotModifiedAt = { ...modifiedAt };
      try {
        // Every entry is merged (and may refuse) before the first one is stored.
        const merged = updates.map(({ entity, base }, i) => mergeBased(entities[indices[i]], entity, base));
        updates.forEach(({ entity }, i) => {
          entities[indices[i]] = merged[i];
          modifiedAt[bodyKey(entity)] = nowTs();
        });
      } catch (e) {
        entities = snapshotEntities;
        bodies = snapshotBodies;
        modifiedAt = snapshotModifiedAt;
        throw e;
      }
      return null;
    }

    case "create_entity": {
      const { entityType, id, story, title } = args;
      ensureNewId(id);
      if (!["character", "location", "chapter", "concept"].includes(entityType)) throw { code: "invalid_entity_type", entity_type: entityType };
      entities.push({ type: entityType, id, title, story, images: [] });
      bodies[id] = `\n# ${title}\n`;
      modifiedAt[id] = nowTs();
      return `/mock/story/${id}.md`;
    }

    // Spiegelt writer.rs::create_chapter: legt das Kapitel an UND repointet
    // einen bisherigen Nachfolger von `after` auf das neue Kapitel — ohne das
    // wäre die Kapitel-Kette im Mock nach dem Anlegen inkonsistent (zwei
    // Kapitel mit demselben Vorgänger). War bisher nicht implementiert, weil
    // "Neues Kapitel" im Mock nie ausprobiert wurde; für den Kapitel-Split
    // aus dem Manuskript (siehe ManuscriptView.splitChapter) gebraucht.
    case "create_chapter": {
      const { chapterId, story, title, after } = args;
      ensureNewId(chapterId);
      if (after) {
        const successor = entities.find((e) => e.type === "chapter" && e.after === after);
        if (successor) successor.after = chapterId;
      }
      entities.push({ type: "chapter", id: chapterId, title, story, after: after || undefined, order: [], images: [] });
      bodies[chapterId] = `\n# ${title}\n`;
      modifiedAt[chapterId] = nowTs();
      return `/mock/story/${chapterId}.md`;
    }

    case "delete_entity": {
      const { id } = args;
      const target = requireEntity(id);
      // Wie writer.rs::delete_entity: Chapter-Löschung bereinigt
      // referenzierende Szenen, damit keine Dangling References entstehen.
      if (target.type === "chapter") {
        for (const e of entities) {
          if (e.type !== "scene") continue;
          if (e.chapter === id) e.chapter = undefined;
        }
      }
      entities = entities.filter((e) => e.id !== id);
      return null;
    }

    // Spiegelt writer.rs::create_document: legt das Dokument an UND hängt
    // seine ID an die passende Story-Referenz (world-lore/guidelines/glossary)
    // — ohne diesen zweiten Schritt würde DocumentModal (StoryPage) im
    // Mock-Modus nie ein neu angelegtes Dokument anzeigen.
    case "create_document": {
      const { story, id, title, role } = args;
      if (role !== "world-lore" && role !== "guidelines" && role !== "glossary") {
        throw { code: "invalid_document_role", role };
      }
      ensureNewId(id);
      entities.push({ type: "document", id, title, story });
      bodies[id] =
        role === "glossary"
          ? `\n# ${title}\n\n## Personen\n\n## Begriffe\n\n## Orte\n`
          : `\n# ${title}\n`;
      modifiedAt[id] = nowTs();
      const storyEntity = entities.find((e) => e.type === "story" && e.id === story);
      if (storyEntity) {
        const list: string[] = storyEntity[role] ?? [];
        if (!list.includes(id)) storyEntity[role] = [...list, id];
      }
      return `/mock/story/${id}.md`;
    }

    case "create_scene": {
      const { sceneId, story, title, focus, location, characters, after, event } = args;
      ensureNewId(sceneId);
      if (after) {
        const successor = entities.find((e) => (e.type === "event" || e.type === "scene") && e["timeline-after"] === after);
        if (successor) successor["timeline-after"] = sceneId;
      }
      entities.push({
        type: "scene", id: sceneId, title, story,
        focus: focus || undefined, location: location || undefined,
        "timeline-after": after || undefined, event: event || undefined,
        characters: characters ?? [], images: [], date: "",
      });
      bodies[sceneId] = "";
      modifiedAt[sceneId] = nowTs();
      return `/mock/story/${sceneId}.md`;
    }

    case "delete_scene": {
      const { sceneId } = args;
      const scene = requireEntity(sceneId, "scene");
      const predecessor = scene["timeline-after"];
      // Referenzen bereinigen — spiegelt den Rust-Fix in writer.rs::delete_scene.
      for (const e of entities) {
        if (e.type === "chapter" && Array.isArray(e.order) && e.order.includes(sceneId)) {
          e.order = e.order.filter((id: string) => id !== sceneId);
        }
        if (e.type === "scene" && e.id !== sceneId && e["timeline-after"] === sceneId) {
          e["timeline-after"] = predecessor;
        }
      }
      for (const e of entities.filter((e) => e === scene || (isSideText(e) && e.scene === sceneId))) removeEntry(e);
      return null;
    }

    case "rename_scene": {
      // Spiegelt writer.rs::rename_scene: Titel, ID und alle Verweise gemeinsam.
      const { sceneId, newId, title } = args;
      if (!title.trim()) throw { code: "empty_scene_title" };
      validateId(newId);
      const scene = requireEntity(sceneId, "scene");
      if (newId !== sceneId) ensureNewId(newId);
      scene.title = title.trim();
      if (newId === sceneId) return null;
      for (const e of entities) {
        if (e.type === "chapter" && Array.isArray(e.order)) e.order = e.order.map((id: string) => (id === sceneId ? newId : id));
        if ((e.type === "scene" || e.type === "event") && e["timeline-after"] === sceneId) e["timeline-after"] = newId;
      }
      for (const e of entities.filter((e) => e === scene || (isSideText(e) && e.scene === sceneId))) {
        const oldKey = e.id;
        const newKey = newId + oldKey.slice(sceneId.length);
        for (const texts of [bodies, modifiedAt]) {
          texts[newKey] = texts[oldKey];
          delete texts[oldKey];
        }
        e.id = newKey;
        if (isSideText(e)) e.scene = newId;
      }
      return null;
    }

    case "replace_scene_texts": {
      const texts = args.texts as { scene: string; expectedRevision: string; body: string }[];
      const scenes = texts.map((text) => requireEntity(text.scene, "scene"));
      if (scenes.some((scene, i) => mockRevision(scene) !== texts[i].expectedRevision)) throw { code: "file_changed" };
      texts.forEach((text) => { bodies[text.scene] = text.body; modifiedAt[text.scene] = nowTs(); });
      return scenes.map(mockRevision);
    }

    case "split_scene": {
      // Vereinfachte Fassung von writer.rs::split_scene für die Browser-Vorschau.
      const { sceneId, marker, expectedRevision, newId, title, focus } = args;
      if (!title.trim()) throw { code: "empty_scene_title" };
      ensureNewId(newId);
      const scene = requireEntity(sceneId, "scene");
      if (mockRevision(scene) !== expectedRevision) throw { code: "file_changed" };
      const lines = (bodies[sceneId] ?? "").split("\n");
      const cut = lines.flatMap((line, i) => (/^-{3,}$/.test(line.trim()) ? [i] : []))[marker];
      if (cut === undefined) throw { code: "split_marker_missing" };
      const moved = lines.slice(cut + 1).join("\n").trim();
      const kept = lines.slice(0, cut).join("\n").trimEnd();
      if (!moved) throw { code: "split_text_after_missing" };
      if (!kept.trim()) throw { code: "split_text_before_missing" };
      bodies[sceneId] = `${kept}\n`;
      for (const e of entities) {
        if ((e.type === "scene" || e.type === "event") && e["timeline-after"] === sceneId) e["timeline-after"] = newId;
        if (e.type === "chapter" && Array.isArray(e.order) && e.order.includes(sceneId)) e.order = e.order.flatMap((id: string) => (id === sceneId ? [id, newId] : [id]));
      }
      entities.push({ ...scene, id: newId, title: title.trim(), focus: focus || scene.focus, "timeline-after": sceneId, date: "", summary: undefined });
      bodies[newId] = `${moved}\n`;
      modifiedAt[newId] = nowTs();
      // Die Beats gelten für beide Teile, die Notizen bleiben bei der alten Szene.
      const beats = bodies[`${sceneId}::beats`];
      if (beats) {
        const copy = sideText(newId, "beats");
        entities.push(copy);
        bodies[copy.id] = beats;
        modifiedAt[copy.id] = nowTs();
      }
      return null;
    }

    case "create_event": {
      const { id, story, title, description, after, date, importance, category, status } = args;
      ensureNewId(id);
      const effectiveAfter = after || entities.filter((e) => e.type === "event").slice(-1)[0]?.id;
      repointSuccessor(effectiveAfter, id);
      entities.push({
        type: "event", id, title, story,
        description: description || "", date: date || "",
        "timeline-after": effectiveAfter || undefined, images: [],
        importance: importance ?? undefined,
        category: category || undefined,
        status: status || undefined,
      });
      return `/mock/story/${id}.md`;
    }

    case "update_event": {
      const { id } = args;
      const ev = entities.find((e) => e.type === "event" && e.id === id);
      if (!ev) throw { code: "entity_not_found", id };
      // Mirrors writer::update_event_fields: with the form's opening state only changed fields
      // are taken, and a changed field stored with a third value refuses the save.
      const current = { title: ev.title, description: ev.description, after: ev["timeline-after"], date: ev.date, importance: ev.importance, category: ev.category, status: ev.status };
      const keys = ["title", "description", "after", "date", "importance", "category", "status"] as const;
      const yamlKey = { title: "title", description: "description", after: "timeline-after", date: "date", importance: "importance", category: "category", status: "status" };
      const norm = (key: string, value: unknown) => key === "importance" ? String(value ?? 3) : String(value ?? "").trim();
      const base = args.base as Record<string, unknown> | undefined;
      const fields: Record<string, unknown> = { ...args };
      if (base) {
        const changed = keys.filter((key) => norm(key, base[key]) !== norm(key, args[key]));
        const conflicts = changed.filter((key) => norm(key, current[key]) !== norm(key, base[key]) && norm(key, current[key]) !== norm(key, args[key]));
        if (conflicts.length > 0) throw { code: "fields_changed", path: `/mock/story/${id}.md`, fields: conflicts.map((key) => yamlKey[key]) };
        for (const key of keys) if (!changed.includes(key)) fields[key] = current[key];
      }
      const { title, description, after, date, importance, category, status } = fields as Record<string, any>;
      repointSuccessor(id, ev["timeline-after"]); // alte Position schließen
      const newSuccessor = after ? entities.find((e) => e.type === "event" && e["timeline-after"] === after) : null;
      ev.title = title;
      ev.description = description;
      ev["timeline-after"] = after || undefined;
      ev.date = date;
      ev.importance = importance ?? undefined;
      ev.category = category || undefined;
      ev.status = status || undefined;
      if (newSuccessor && newSuccessor.id !== id) newSuccessor["timeline-after"] = id;
      return null;
    }

    case "delete_event": {
      const { id } = args;
      const ev = requireEntity(id, "event");
      repointSuccessor(id, ev["timeline-after"]);
      entities = entities.filter((e) => !(e.type === "event" && e.id === id));
      return null;
    }

    case "full_timeline":
      return fullTimeline();

    // Statische Fixture, KEIN Port von Graph::validate_timeline (anders als
    // fullTimeline() oben) — nur genug, um TimelineIssuesBanner (TimelinePage)
    // im Browser-Vorschaumodus visuell zu verifizieren, ohne die tatsächliche
    // Erkennungslogik zu duplizieren und synchron halten zu müssen.
    case "timeline_issues":
      return [
        {
          node_id: "stadtrat-treffen",
          node_title: "Treffen",
          kind: "fork",
          predecessor_id: "raid",
          conflicts_with: ["scene-104"],
        },
        {
          node_id: "scene-104",
          node_title: "Treffen in der Hafenbar",
          kind: "dangling_predecessor",
          predecessor_id: "scene-999",
        },
        {
          node_id: "scene-104",
          node_title: "Treffen in der Hafenbar",
          kind: "ineffective_predecessor",
          predecessor_id: "raid",
        },
      ];

    case "list_images":
      return MOCK_POOL_IMAGES.map((img) => ({ ...img }));
    case "resolve_image":
      return MOCK_POOL_IMAGES.find((img) => img.hash === args.hash) ?? null;
    case "copy_image_to_story":
      if (importedImages.some((img) => img.hash === args.hash)) return null;
      if (!MOCK_POOL_IMAGES.some((img) => img.hash === args.hash)) throw { code: "image_not_in_pool", id: args.hash };
      if (!storyImageHashes.includes(args.hash)) storyImageHashes.push(args.hash);
      return null;
    case "list_story_images":
      return [
        ...storyImageHashes.map((hash) => ({
          hash,
          path: `/mock/story/images/${hash}.jpg`,
          thumb_path: `/mock/story/images/${hash}.jpg`,
          filename: `${hash}.jpg`,
          created_at: Math.floor(Date.now() / 1000),
        })),
        ...importedImages.map((img) => ({ ...img })),
      ];
    case "reveal_image":
      // No file manager in the browser preview.
      return null;
    case "load_image_frames":
      return { ...mockImageFrames };
    case "load_image_notes":
      return { ...mockImageNotes };
    case "set_image_note": {
      const hash = String(args.hash).toLowerCase();
      const note = String(args.note);
      if (note.trim()) mockImageNotes[hash] = note;
      else delete mockImageNotes[hash];
      return null;
    }
    case "set_image_frame": {
      const hash = String(args.hash);
      const frame = args.frame as { focus: [number, number]; zoom: number } | null;
      if (frame && !(frame.focus[0] === 50 && frame.focus[1] === 50 && frame.zoom <= 1)) mockImageFrames[hash] = frame;
      else delete mockImageFrames[hash];
      return { ...mockImageFrames };
    }
    case "speak":
      if (args.speech?.source === "off") throw { code: "speech_off" };
      return mockSpeech(args.text);
    case "speech_models":
      return args.speech.source === "ollama"
        ? [{ name: "phonon:de", voices: ["default"] }, { name: "voice:en", voices: ["Ada", "Finn"] }]
        : [{ name: "", voices: ["Ada", "Finn", "Greta"] }];
    case "tablet_status":
      return {
        ...structuredClone(mockTablet),
        running: mockTablet.enabled,
        addresses: mockTablet.enabled ? ["http://192.168.1.20:8290", "http://macbook.local:8290"] : [],
      };
    case "tablet_enable":
      mockTablet.enabled = args.enabled;
      mockTablet.code = null;
      emit("tablet-status-changed", null);
      return null;
    case "tablet_new_code":
    case "tablet_cancel_code":
      mockTablet.code = cmd === "tablet_new_code" ? "314159" : null;
      emit("tablet-status-changed", null);
      return null;
    case "tablet_remove_device":
      mockTablet.devices = mockTablet.devices.filter((d) => d.id !== args.id);
      emit("tablet-status-changed", null);
      return null;
    case "suggest_cull_database":
      return args.poolPath === "/mock/pool" ? "/mock/cull.db" : null;
    case "load_cull_data":
      if (args.dbPath !== "/mock/cull.db") throw { code: "cull_unreadable", path: args.dbPath, detail: "not found" };
      return structuredClone(MOCK_CULL);
    case "resolve_agent_story_path":
      return args.path;
    // As if only the mock folders were mounted for the agent, under /workspace.
    case "resolve_agent_path":
      // The mock pool's images are data URLs, not files.
      if (String(args.path).startsWith("data:")) throw { code: "settings_directory_unavailable" };
      return String(args.path).startsWith("/mock/")
        ? { path: `/workspace${args.path}`, mapped: true }
        : { path: args.path, mapped: false };
    case "sync_cull_usage": {
      const uses = (args.uses ?? []) as { hash: string }[];
      const images = new Set(uses.map((u) => u.hash)).size;
      return { images, matched: Math.max(0, images - 1) };
    }
    case "load_cull_choices":
      if (args.dbPath !== "/mock/cull.db") throw { code: "cull_unreadable", path: args.dbPath, detail: "not found" };
      return { presets: ["Comic 01", "Anime"], projects: ["Demo 03", "Examples"], collections: ["AI Characters", "Favourites"] };
    case "send_to_cull":
      if (!String(args.handoff?.prompt ?? "").trim()) throw { code: "cull_handoff_empty" };
      await new Promise((resolve) => setTimeout(resolve, 400));
      mockCullHandoffs.push(structuredClone(args.handoff));
      return null;
    case "import_image_bytes":
      return importMockImage(args.name, Uint8Array.from(args.data as number[]));
    case "pick_and_import_image":
      return pickMockImage();

    case "pick_folder":
    case "pick_image_pool":
    case "open_story":
      return "/mock/story";

    case "create_story": {
      const title = args.title as string;
      const slug = title.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      if (!slug) throw { code: "invalid_story_title" };
      ensureNewId(slug);
      entities = [{ type: "story", id: slug, title, slug, genre: "", "world-lore": [], guidelines: [], glossary: [], images: [] }];
      bodies = { [slug]: `\n# ${title}\n` };
      modifiedAt = { [slug]: nowTs() };
      return null;
    }

    case "start_chat": {
      const { runId, userMessage } = args;
      if (!userMessage) throw { code: "chat_empty_message" };
      // Mentioning cull gets a prompt block, so the handoff card can be tried.
      const reply = /cull/i.test(userMessage)
        ? `[Mock-Antwort] Ein Prompt für cull:\n\n\`\`\`cull\n{"prompt": "portrait of Ada, a weathered lighthouse keeper, rain on the window", "neg_prompt": "blurry", "preset": "comic 01", "origin": "Sweb: Ada", "goal": "Wettergegerbtes Gesicht, freundliche Augen", "collection": "ada"}\n\`\`\``
        : `[Mock-Antwort, kein echter Hermes-Server verbunden]\n\nDu hast geschrieben: "${userMessage}". So würde hier später eine echte Agenten-Antwort **stehen** — inklusive \`Markdown\`.`;
      const words = reply.split(" ");
      let i = 0;
      const timer = setInterval(() => {
        if (i >= words.length) {
          clearInterval(timer);
          mockChatTimers.delete(runId);
          emit("chat-done", { runId });
          return;
        }
        emit("chat-delta", { runId, delta: (i === 0 ? "" : " ") + words[i] });
        i++;
      }, 40);
      mockChatTimers.set(runId, timer);
      return null;
    }
    case "stop_chat":
      clearInterval(mockChatTimers.get(args.runId));
      mockChatTimers.delete(args.runId);
      return null;

    default:
      throw `Mock-Backend kennt Command '${cmd}' nicht.`;
  }
}
