/** StoryPage — Startseite / Home-View der Story.
 *
 *  Stufe 1: Hero-Banner mit Cover, Schnellstart-Kacheln, Statistik-Leiste,
 *  World-Lore/Guidelines. */

import { useEffect, useState } from "react";
import { invoke, convertFileSrc } from "../runtime/tauri";
import { BookOpen, ArrowRight, ImageIcon, Network, Pencil, Plus } from "lucide-react";
import type { Entity, PoolImage } from "../types";
import ImagesSection from "./ImagesSection";
import MarkdownEditor from "./MarkdownEditor";
import DocumentModal from "./DocumentModal";
import { ENTITY_TYPE_META } from "../lib/entityMeta";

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
}

const TYPE_META = ENTITY_TYPE_META;

const QUICK_LINKS: { view: string; label: string; icon: typeof BookOpen; color: string }[] = [
  { view: "timeline", label: "Timeline", icon: TYPE_META.event.icon, color: TYPE_META.event.color },
  { view: "graph", label: "Graph", icon: Network, color: "text-teal-400" },
  { view: "scenes", label: "Szenen", icon: TYPE_META.scene.icon, color: TYPE_META.scene.color },
  { view: "characters", label: "Charaktere", icon: TYPE_META.character.icon, color: TYPE_META.character.color },
  { view: "locations", label: "Orte", icon: TYPE_META.location.icon, color: TYPE_META.location.color },
  { view: "chapters", label: "Kapitel", icon: TYPE_META.chapter.icon, color: TYPE_META.chapter.color },
  { view: "storylines", label: "Storylines", icon: TYPE_META.storyline.icon, color: TYPE_META.storyline.color },
  { view: "concepts", label: "Konzepte", icon: TYPE_META.concept.icon, color: TYPE_META.concept.color },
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

function CoverImage({
  hash,
  imagePoolPath,
  title,
}: {
  hash: string;
  imagePoolPath: string;
  title: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!hash || !imagePoolPath) return;
    (async () => {
      try {
        const item = await invoke<PoolImage | null>("resolve_image", {
          poolPath: imagePoolPath,
          hash,
        });
        if (item) {
          setSrc(convertFileSrc(item.path));
        } else {
          setError(true);
        }
      } catch {
        setError(true);
      }
    })();
  }, [hash, imagePoolPath]);

  if (!hash) {
    return (
      <div className="w-full h-48 sm:h-64 bg-zinc-900 rounded-xl flex items-center justify-center border border-zinc-800">
        <div className="text-zinc-600 flex flex-col items-center gap-2">
          <ImageIcon size={32} />
          <span className="text-sm">Noch kein Cover-Bild</span>
        </div>
      </div>
    );
  }

  if (error || !src) {
    return (
      <div className="w-full h-48 sm:h-64 bg-zinc-900 rounded-xl flex items-center justify-center border border-zinc-800">
        <span className="text-zinc-600 text-sm">Cover konnte nicht geladen werden</span>
      </div>
    );
  }

  return (
    <div className="w-full h-48 sm:h-64 rounded-xl overflow-hidden border border-zinc-800 relative group">
      <img
        src={src}
        alt={`Cover: ${title}`}
        className="w-full h-full object-cover"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
    </div>
  );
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
}: Props) {
  const story = entities.find((e) => e.type === "story");
  const overview = entityOverview(entities);
  const coverHash = story?.images?.[0];

  const [saveError, setSaveError] = useState<string | null>(null);
  const [editingDoc, setEditingDoc] = useState<Entity | null>(null);
  const [createDocRole, setCreateDocRole] = useState<"world-lore" | "guidelines" | null>(null);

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
        <CoverImage hash={coverHash ?? ""} imagePoolPath={imagePoolPath} title={story?.title ?? "Story"} />
        <div className="absolute bottom-0 left-0 right-0 p-4 sm:p-6">
          <h1 className="text-2xl sm:text-3xl font-bold text-white drop-shadow">
            {story?.title ?? "Story"}
          </h1>
          <p className="text-zinc-300 text-sm mt-1 drop-shadow">
            {story?.genre && <span>Genre: {story.genre}</span>}
            {story?.status && (
              <span className="ml-2">· Status: {story.status}</span>
            )}
          </p>
        </div>
      </div>

      {/* Schnellstart */}
      <section className="mt-6">
        <h2 className="text-xs font-semibold text-zinc-500 uppercase tracking-wide mb-3">
          Schnellstart
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {QUICK_LINKS.map(({ view, label, icon: Icon, color }) => (
            <button
              key={view}
              onClick={() => onNavigate(view)}
              className="group flex items-center justify-between border border-zinc-800 hover:border-zinc-600 bg-zinc-900/50 hover:bg-zinc-800/50 rounded-lg p-3 transition-colors text-left"
            >
              <div className="flex items-center gap-3">
                <Icon size={18} className={color} />
                <span className="text-sm font-medium text-zinc-200">{label}</span>
              </div>
              <ArrowRight
                size={14}
                className="text-zinc-600 group-hover:text-zinc-300 transition-colors"
              />
            </button>
          ))}
        </div>
      </section>

      {/* Statistiken */}
      <section className="mt-6">
        <h2 className="text-xs font-semibold text-zinc-500 uppercase tracking-wide mb-3">
          Übersicht
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {Object.entries(TYPE_META).map(([type, meta]) => {
            const count = overview[type] || 0;
            if (count === 0) return null;
            const Icon = meta.icon;
            return (
              <div
                key={type}
                className="border border-zinc-800 rounded-lg p-3 flex items-center gap-3 bg-zinc-900/30"
              >
                <Icon size={18} className={meta.color} />
                <div>
                  <div className="text-lg font-semibold leading-none">{count}</div>
                  <div className="text-xs text-zinc-500 mt-1">{meta.label}</div>
                </div>
              </div>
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
              return (
                <div
                  key={e.id}
                  className="flex items-center justify-between p-3 hover:bg-zinc-800/40 transition-colors"
                >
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
                </div>
              );
            })}
        </div>
      </section>

      {/* Cover-Bildverwaltung */}
      {story && (
        <section className="mt-8">
          <h2 className="text-xs font-semibold text-zinc-500 uppercase tracking-wide mb-3">
            Cover / Bilder
          </h2>
          {saveError && (
            <p className="text-red-400 text-xs mb-2">{saveError}</p>
          )}
          <div className="border border-zinc-800 rounded-lg p-4 bg-zinc-900/30">
            {saveError && (
              <p className="text-red-400 text-xs mb-2">{saveError}</p>
            )}
            <ImagesSection
              images={story.images ?? []}
              imagePoolPath={imagePoolPath}
              storyPath={storyPath}
              onChange={saveImages}
              onPickPool={onPickImagePool}
              onLoading={onImagePoolLoading}
            />
          </div>
        </section>
      )}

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
