/** StoryPage — Startseite: Story-Cover + Story-Daten + Übersicht über die
 *  anderen Entitäten. Das Cover nutzt die wiederverwendbare ImagesSection
 *  (Bild-Pool), so dass die Story genauso `images: []`-Hashes trägt wie
 *  Character/Location. */

import { invoke } from "@tauri-apps/api/core";
import { BookOpen, Map, Users, MapPin, GitBranch, CalendarClock } from "lucide-react";
import type { Entity } from "../types";
import ImagesSection from "./ImagesSection";

interface Props {
  entities: Entity[];
  bodies: Record<string, string>;
  storyPath: string;
  imagePoolPath: string;
  onPickImagePool: () => Promise<void>;
  onImagePoolLoading: (msg: string | null) => void;
  onReload: () => Promise<void>;
}

// Zählt Entitäten nach Typ und liefert eine Übersicht.
function entityOverview(entities: Entity[]) {
  const counts: Record<string, number> = {};
  for (const e of entities) {
    counts[e.type] = (counts[e.type] || 0) + 1;
  }
  return counts;
}

const TYPE_META: Record<string, { label: string; icon: typeof BookOpen }> = {
  scene: { label: "Szenen", icon: BookOpen },
  character: { label: "Charaktere", icon: Users },
  location: { label: "Orte", icon: MapPin },
  chapter: { label: "Kapitel", icon: Map },
  storyline: { label: "Storylines", icon: GitBranch },
  event: { label: "Events", icon: CalendarClock },
  concept: { label: "Konzepte", icon: GitBranch },
};

export default function StoryPage({
  entities,
  bodies,
  storyPath,
  imagePoolPath,
  onPickImagePool,
  onImagePoolLoading,
  onReload,
}: Props) {
  // Die Story-Entität (type: "story") — es sollte genau eine geben.
  const story = entities.find((e) => e.type === "story");
  const overview = entityOverview(entities);

  // Speichert die Bilder-Referenzen der Story (Cover).
  async function saveImages(newImages: string[]) {
    if (!story) return;
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...story, images: newImages },
        body: bodies[story.id] ?? "",
      });
      await onReload();
    } catch (e) {
      console.error("Cover konnte nicht gespeichert werden:", e);
    }
  }

  return (
    <div className="p-6 max-w-3xl">
      {story ? (
        <>
          <h1 className="text-2xl font-bold tracking-tight">{story.title}</h1>
          {story.genre && (
            <p className="text-zinc-400 text-sm mt-1">
              Genre: {story.genre}
              {story.status && <span> · Status: {story.status}</span>}
            </p>
          )}
          {story.created && (
            <p className="text-zinc-600 text-xs mt-1">Erstellt: {story.created}</p>
          )}
        </>
      ) : (
        <h1 className="text-2xl font-bold tracking-tight">Story</h1>
      )}

      {/* Cover: zeigt das erste verknüpfte Bild der Story groß an */}
      {story && (
        <div className="mt-4">
          <ImagesSection
            images={story.images ?? []}
            imagePoolPath={imagePoolPath}
            onChange={saveImages}
            onPickPool={onPickImagePool}
            onLoading={onImagePoolLoading}
          />
        </div>
      )}

      {/* Übersicht über die anderen Entitäten */}
      <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 gap-3">
        {Object.entries(TYPE_META).map(([type, meta]) => {
          const count = overview[type] || 0;
          if (count === 0) return null;
          const Icon = meta.icon;
          return (
            <div
              key={type}
              className="border border-zinc-800 rounded-lg p-4 flex items-center gap-3 hover:border-zinc-600 transition-colors"
            >
              <Icon size={18} className="text-zinc-500" />
              <div>
                <div className="text-lg font-semibold">{count}</div>
                <div className="text-xs text-zinc-500">{meta.label}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Story-Details */}
      {story && (story.world_lore?.length || story.guidelines?.length) && (
        <div className="mt-8 space-y-6">
          {story.world_lore?.length ? (
            <section>
              <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide mb-2">
                World-Lore
              </h2>
              <ul className="space-y-1">
                {story.world_lore.map((item, i) => (
                  <li key={i} className="text-sm text-zinc-300">
                    • {item}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {story.guidelines?.length ? (
            <section>
              <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide mb-2">
                Guidelines
              </h2>
              <ul className="space-y-1">
                {story.guidelines.map((item, i) => (
                  <li key={i} className="text-sm text-zinc-300">
                    • {item}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
