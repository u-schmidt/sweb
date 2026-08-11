/** StoryPage — Startseite / Home-View der Story.
 *
 *  Hero-Banner mit Cover (volle Breite, Titel/Genre/Status als Overlay).
 *  Darunter EINE kombinierte Übersicht-Kachel-Reihe: früher gab es
 *  Schnellstart (Navigations-Kacheln) UND eine separate Statistik-Leiste
 *  (Anzahl pro Typ) — beide zeigten praktisch dieselben Entitätstypen. Jetzt
 *  eine Kachel pro Typ, klickbar UND mit Anzahl. Darunter zuletzt bearbeitet
 *  (klickbar), World-Lore/Guidelines. */

import { useState } from "react";
import { invoke } from "../runtime/tauri";
import { BookOpen, ArrowRight, ExternalLink, Network, Pencil, Plus, type LucideIcon } from "lucide-react";
import type { Entity } from "../types";
import ImagesSection from "./ImagesSection";
import MarkdownEditor from "./MarkdownEditor";
import DocumentModal from "./DocumentModal";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import { renderMarkdown } from "../lib/markdown";
import { STATUS_STAGES } from "../lib/statusMeta";

interface Props {
  entities: Entity[];
  bodies: Record<string, string>;
  modifiedAt: Record<string, string>;
  storyPath: string;
  imagePoolPath: string;
  onPickImagePool: () => Promise<void>;
  onImagePoolLoading: (msg: string | null) => void;
  onReload: () => Promise<void>;
  onNavigate: (view: string) => void;
  onNavigateToEntity?: (view: string, id: string) => void;
}

const TYPE_META = ENTITY_TYPE_META;

// Eine Kachel pro Sicht: `type` verknüpft sie mit einem Entitätstyp (zeigt
// dessen Anzahl); `null` für Sichten ohne eigenen Entitätstyp (Graph) — die
// zeigen stattdessen `subtitle`.
const OVERVIEW_LINKS: { type: string | null; view: string; label: string; icon: LucideIcon; color: string; subtitle?: string }[] = [
  { type: "event", view: "timeline", label: "Timeline", icon: TYPE_META.event.icon, color: TYPE_META.event.color },
  { type: null, view: "graph", label: "Graph", icon: Network, color: "text-teal-400", subtitle: "Alle Verknüpfungen" },
  { type: "scene", view: "scenes", label: "Szenen", icon: TYPE_META.scene.icon, color: TYPE_META.scene.color },
  { type: "character", view: "characters", label: "Charaktere", icon: TYPE_META.character.icon, color: TYPE_META.character.color },
  { type: "location", view: "locations", label: "Orte", icon: TYPE_META.location.icon, color: TYPE_META.location.color },
  { type: "chapter", view: "chapters", label: "Kapitel", icon: TYPE_META.chapter.icon, color: TYPE_META.chapter.color },
  { type: "storyline", view: "storylines", label: "Storylines", icon: TYPE_META.storyline.icon, color: TYPE_META.storyline.color },
  { type: "concept", view: "concepts", label: "Konzepte", icon: TYPE_META.concept.icon, color: TYPE_META.concept.color },
];

function entityOverview(entities: Entity[]) {
  const counts: Record<string, number> = {};
  for (const e of entities) {
    counts[e.type] = (counts[e.type] || 0) + 1;
  }
  return counts;
}

function formatRelativeTime(unixSeconds: string): string {
  const ts = parseInt(unixSeconds, 10);
  if (Number.isNaN(ts)) return "unbekannt";
  const then = ts * 1000;
  const now = Date.now();
  const diff = Math.max(0, now - then);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "gerade eben";
  if (minutes < 60) return `vor ${minutes} Min.`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `vor ${hours} Std.`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `vor ${days} T.`;
  const months = Math.floor(days / 30);
  if (months < 12) return `vor ${months} Mon.`;
  return `vor ${Math.floor(months / 12)} J.`;
}

export default function StoryPage({
  entities,
  bodies,
  modifiedAt,
  storyPath,
  imagePoolPath,
  onPickImagePool,
  onImagePoolLoading,
  onReload,
  onNavigate,
  onNavigateToEntity,
}: Props) {
  const story = entities.find((e) => e.type === "story");
  const overview = entityOverview(entities);

  const [saveError, setSaveError] = useState<string | null>(null);
  const [editingDoc, setEditingDoc] = useState<Entity | null>(null);
  const [createDocRole, setCreateDocRole] = useState<"world-lore" | "guidelines" | null>(null);
  const [storyBodyEditorOpen, setStoryBodyEditorOpen] = useState(false);

  // Das verknüpfte Dokument pro Rolle: world-lore / guidelines referenzieren
  // eine Document-ID. Es kann (und soll) je Rolle nur eines geben.
  // Hinweis: Rust serialisiert das Feld als "world-lore" (Bindestrich).
  const worldLoreDoc = story?.["world-lore"]
    ?.map((id) => entities.find((e) => e.type === "document" && e.id === id))
    .filter(Boolean)[0] as Entity | undefined;
  const guidelinesDoc = story?.guidelines
    ?.map((id) => entities.find((e) => e.type === "document" && e.id === id))
    .filter(Boolean)[0] as Entity | undefined;

  async function saveDocBody(doc: Entity, newBody: string) {
    await invoke("update_entity", {
      path: storyPath,
      entity: doc,
      body: newBody,
    });
    await onReload();
  }

  async function saveStoryBody(newBody: string) {
    if (!story) return;
    setSaveError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: story,
        body: newBody,
      });
      await onReload();
    } catch (e) {
      setSaveError(String(e));
      throw e; // an den MarkdownEditor weiterreichen (zeigt den Fehler dort)
    }
  }

  // Fortschritts-Status der Story (sofort gespeichert, wie die Version-Status-
  // Auswahl in ScenesView — ein einzelnes Feld, kein Metadaten-Formular gibt
  // es auf dieser Seite ohnehin nicht).
  async function saveStoryStatus(status: string) {
    if (!story) return;
    setSaveError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...story, status },
        body: bodies[story.id] ?? "",
      });
      await onReload();
    } catch (e) {
      setSaveError(String(e));
    }
  }

  async function saveImages(newImages: string[]) {
    if (!story) return;
    setSaveError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...story, images: newImages },
        body: bodies[story.id] ?? "",
      });
      await onReload();
    } catch (e) {
      setSaveError(String(e));
    }
  }

  return (
    <div className="p-6 max-w-4xl">
      {/* Hero-Banner */}
      <div className="relative">
        <ImagesSection
          hero
          images={story?.images ?? []}
          imagePoolPath={imagePoolPath}
          storyPath={storyPath}
          onChange={saveImages}
          onPickPool={onPickImagePool}
          onLoading={onImagePoolLoading}
        />
        <div className="absolute bottom-0 left-0 right-0 p-4 sm:p-6 pointer-events-none">
          <h1 className="text-2xl sm:text-3xl font-bold text-white drop-shadow">
            {story?.title ?? "Story"}
          </h1>
          <p className="text-zinc-300 text-sm mt-1 drop-shadow flex items-center gap-2">
            {story?.genre && <span>Genre: {story.genre}</span>}
            {story && (
              <select
                value={story.status ?? ""}
                onChange={(e) => saveStoryStatus(e.target.value)}
                title="Fortschritts-Status der Story"
                className="pointer-events-auto text-xs bg-black/40 border border-white/20 text-zinc-200 rounded px-1.5 py-0.5 focus:outline-none focus:border-white/50"
              >
                {STATUS_STAGES.map((s) => (
                  <option key={s.key} value={s.key} className="text-zinc-900">{s.label}</option>
                ))}
              </select>
            )}
          </p>
        </div>
      </div>
      {saveError && <p className="text-red-400 text-xs mt-2">{saveError}</p>}

      {/* Beschreibung — der eigene Markdown-Body der Story (analog zu
          Characters/Locations/Concepts/Storylines/Scenes). */}
      <section className="mt-6">
        <div className="flex items-center gap-2 mb-2">
          <h2 className="text-sm font-semibold text-zinc-300">Beschreibung</h2>
          <button
            onClick={() => setStoryBodyEditorOpen(true)}
            className="text-[11px] text-zinc-500 hover:text-zinc-300 inline-flex items-center gap-1"
          >
            <ExternalLink size={11} />
            Im Editor öffnen
          </button>
        </div>
        <div className="border border-zinc-800 rounded-lg p-4 min-h-[8rem]">
          {story && (bodies[story.id] ?? "").trim() ? (
            renderMarkdown(bodies[story.id] ?? "")
          ) : (
            <p className="text-sm text-zinc-600">Keine Beschreibung.</p>
          )}
        </div>
      </section>

      {/* Übersicht: eine Kachel pro Sicht, klickbar + mit Anzahl (ersetzt die
          frühere Aufteilung in separate Schnellstart-Kacheln und
          Statistik-Karten für praktisch dieselben Typen). */}
      <section className="mt-6">
        <h2 className="text-xs font-semibold text-zinc-500 uppercase tracking-wide mb-3">
          Übersicht
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {OVERVIEW_LINKS.map(({ type, view, label, icon: Icon, color, subtitle }) => {
            const count = type ? overview[type] || 0 : null;
            return (
              <button
                key={view}
                onClick={() => onNavigate(view)}
                className="group flex items-center justify-between border border-zinc-800 hover:border-zinc-600 bg-zinc-900/50 hover:bg-zinc-800/50 rounded-lg p-3 transition-colors text-left"
              >
                <div className="flex items-center gap-3">
                  <Icon size={18} className={color} />
                  <div>
                    {count !== null ? (
                      <div className="text-lg font-semibold leading-none">{count}</div>
                    ) : (
                      <div className="text-sm font-medium text-zinc-200 leading-none">{label}</div>
                    )}
                    <div className="text-xs text-zinc-500 mt-1">{count !== null ? label : subtitle}</div>
                  </div>
                </div>
                <ArrowRight
                  size={14}
                  className="text-zinc-600 group-hover:text-zinc-300 transition-colors"
                />
              </button>
            );
          })}
        </div>
      </section>

      {/* Zuletzt bearbeitet */}
      <section className="mt-6">
        <h2 className="text-xs font-semibold text-zinc-500 uppercase tracking-wide mb-3">
          Zuletzt bearbeitet
        </h2>
        <div className="border border-zinc-800 rounded-lg bg-zinc-900/30 divide-y divide-zinc-800">
          {entities
            .filter((e) => e.type !== "story" && modifiedAt[e.id])
            .sort((a, b) => parseInt(modifiedAt[b.id], 10) - parseInt(modifiedAt[a.id], 10))
            .slice(0, 5)
            .map((e) => {
              const meta = TYPE_META[e.type];
              const Icon = meta?.icon ?? BookOpen;
              // scene-version hat keine eigene Sicht — zur Eltern-Szene springen.
              const targetView = meta?.view ?? (e.type === "scene-version" ? "scenes" : null);
              const targetId = e.type === "scene-version" ? e.scene : e.id;
              const content = (
                <>
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon size={16} className={meta?.color ?? "text-zinc-500"} />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-zinc-200 truncate">
                        {e.title || e.id}
                      </div>
                      <div className="text-xs text-zinc-500">{meta?.label ?? e.type}</div>
                    </div>
                  </div>
                  <div className="text-xs text-zinc-500 shrink-0">
                    {formatRelativeTime(modifiedAt[e.id])}
                  </div>
                </>
              );
              return targetView && targetId ? (
                <button
                  key={e.id}
                  onClick={() => onNavigateToEntity?.(targetView, targetId)}
                  className="w-full flex items-center justify-between p-3 hover:bg-zinc-800/40 transition-colors text-left"
                >
                  {content}
                </button>
              ) : (
                <div key={e.id} className="flex items-center justify-between p-3">
                  {content}
                </div>
              );
            })}
        </div>
      </section>

      {/* World-Lore & Guidelines — je eine Karte; "Neu" nur wenn nichts existiert,
          sonst das Dokument öffnen/bearbeiten */}
      {story && (
        <div className="mt-8 grid sm:grid-cols-2 gap-6">
          <DocSection
            label="World-Lore"
            doc={worldLoreDoc}
            body={worldLoreDoc ? bodies[worldLoreDoc.id] ?? "" : ""}
            onCreate={() => setCreateDocRole("world-lore")}
            onOpen={(doc) => setEditingDoc(doc)}
          />
          <DocSection
            label="Guidelines"
            doc={guidelinesDoc}
            body={guidelinesDoc ? bodies[guidelinesDoc.id] ?? "" : ""}
            onCreate={() => setCreateDocRole("guidelines")}
            onOpen={(doc) => setEditingDoc(doc)}
          />
        </div>
      )}

      {/* Markdown-Editor für die Story-Beschreibung */}
      {storyBodyEditorOpen && story && (
        <MarkdownEditor
          title={`${story.title} — Beschreibung`}
          initialBody={bodies[story.id] ?? ""}
          onSave={saveStoryBody}
          onClose={() => setStoryBodyEditorOpen(false)}
        />
      )}

      {/* Markdown-Editor für das gewählte Dokument */}
      {editingDoc && (
        <MarkdownEditor
          title={`${editingDoc.title} — Dokument`}
          initialBody={bodies[editingDoc.id] ?? ""}
          onSave={(newBody) => saveDocBody(editingDoc, newBody)}
          onClose={() => setEditingDoc(null)}
        />
      )}

      {/* Neues-Dokument-Modal */}
      {createDocRole && story && (
        <DocumentModal
          title={`Neues ${createDocRole === "world-lore" ? "World-Lore" : "Guidelines"}-Dokument`}
          role={createDocRole}
          storySlug={story.slug ?? story.id}
          storyPath={storyPath}
          onSaved={async () => {
            setCreateDocRole(null);
            await onReload();
          }}
          onClose={() => setCreateDocRole(null)}
        />
      )}
    </div>
  );
}

// Eine Sektion für ein Dokument (World-Lore / Guidelines). Wenn kein Dokument
// existiert, zeigt sie "Neu"; wenn eins existiert, zeigt sie es mit "Öffnen".
// Es kann je Rolle nur EIN Dokument geben.
function DocSection({
  label,
  doc,
  body,
  onCreate,
  onOpen,
}: {
  label: string;
  doc: Entity | undefined;
  body: string;
  onCreate: () => void;
  onOpen: (doc: Entity) => void;
}) {
  return (
    <section>
      <h2 className="text-xs font-semibold text-zinc-400 uppercase tracking-wide mb-2">
        {label}
      </h2>
      {doc ? (
        <div className="border border-zinc-800 rounded-lg p-3 bg-zinc-900/30 group">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-medium text-zinc-200 truncate">
              {doc.title || doc.id}
            </div>
            <button
              onClick={() => onOpen(doc)}
              title={`${label} öffnen/bearbeiten`}
              className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-200 transition-colors shrink-0"
            >
              <Pencil size={12} /> Öffnen
            </button>
          </div>
          {body ? (
            <p className="text-xs text-zinc-500 mt-1 line-clamp-2">
              {body.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 3).join(" ")}
            </p>
          ) : (
            <p className="text-xs text-zinc-600 mt-1">Noch kein Inhalt.</p>
          )}
        </div>
      ) : (
        <button
          onClick={onCreate}
          title={`Neues ${label}-Dokument anlegen`}
          className="w-full border border-dashed border-zinc-700 hover:border-zinc-500 hover:bg-zinc-800/40 rounded-lg p-3 text-left text-xs text-zinc-400 transition-colors flex items-center gap-2"
        >
          <Plus size={14} /> {label} anlegen
        </button>
      )}
    </section>
  );
}
