/** CharacterPathView — zeigt die Szenen eines Charakters als horizontale,
 *  chronologisch geordnete Kette von "Stationen" (siehe
 *  docs/ux-workflow-notes.md, Problem 3): "Tom ist in Szene 1, trifft in
 *  Szene 2 auf Felix, ..." statt der reinen Referenz-Listen auf der
 *  Characters-Seite. Bewusst eine simple Linie mit Begleiter-Chips pro
 *  Station, KEIN Kräfte-Layout-Graph (GraphView kennt keine Zeit) und KEIN
 *  vollständiges Mehr-Charakter-Storyline-Chart mit verschmelzenden Linien
 *  (bräuchte eigene Crossing-Minimization-Layout-Arbeit für wenig Zusatznutzen
 *  gegenüber simplen Chips).
 *
 *  Eigener Top-Level-View (siehe App.tsx: currentView "characterPath"), KEIN
 *  Sidebar-Eintrag — erreicht über den "Pfad anzeigen"-Button auf der
 *  Characters-Seite, genau wie EditorView über "Im Editor öffnen" erreicht
 *  wird. Nutzt denselben navStack/lastSelectedByView-Mechanismus wie jede
 *  andere Sicht, deshalb kein eigener Zurück-Button nötig. */

import { useEffect, useState } from "react";
import { ChevronRight, MapPin } from "lucide-react";
import { invoke } from "../runtime/tauri";
import { buildCharacterPath, type PathStop } from "../lib/characterPath";
import type { Entity, Edge, TimelineItem } from "../types";

interface Props {
  characterId: string | null;
  entities: Entity[];
  edges: Edge[];
  storyPath: string;
  onNavigateToEntity?: (view: string, id: string) => void;
}

export default function CharacterPathView({ characterId, entities, edges, storyPath, onNavigateToEntity }: Props) {
  const [timeline, setTimeline] = useState<TimelineItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setTimeline(null);
    setError(null);
    invoke<TimelineItem[]>("full_timeline", { path: storyPath })
      .then((items) => {
        if (!cancelled) setTimeline(items);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [storyPath]);

  const character = characterId ? entities.find((e) => e.id === characterId) ?? null : null;

  if (!character) {
    return <div className="p-6 text-sm text-ink-muted">Kein Charakter gewählt.</div>;
  }
  if (error) {
    return <div className="p-6 text-sm text-red-400">Fehler: {error}</div>;
  }
  if (!timeline) {
    return <div className="p-6 text-sm text-ink-muted">Lädt…</div>;
  }

  const stops = buildCharacterPath(character.id, timeline, entities, edges);

  return (
    <div className="h-full flex flex-col">
      <div className="px-6 py-4 border-b border-line shrink-0">
        <h2 className="text-lg font-semibold text-ink">{character.title} — Pfad</h2>
        <p className="text-xs text-ink-muted mt-0.5">
          {stops.length === 0
            ? "Kommt in keiner Szene vor."
            : `${stops.length} Szene${stops.length === 1 ? "" : "n"}, chronologisch`}
        </p>
      </div>

      {stops.length === 0 ? (
        <div className="p-6 text-sm text-ink-faint">
          {character.title} kommt (noch) in keiner Szene als Fokus oder Anwesende:r vor.
        </div>
      ) : (
        <div className="flex-1 overflow-x-auto overflow-y-auto p-6">
          <div className="flex items-stretch min-w-max">
            {stops.map((stop, i) => (
              <div key={stop.scene.id} className="flex items-center">
                <PathStopCard stop={stop} onNavigateToEntity={onNavigateToEntity} />
                {i < stops.length - 1 && (
                  <ChevronRight size={16} className="text-ink-faint shrink-0 mx-1" />
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function PathStopCard({
  stop,
  onNavigateToEntity,
}: {
  stop: PathStop;
  onNavigateToEntity?: (view: string, id: string) => void;
}) {
  return (
    <div className="w-56 shrink-0 border border-line rounded-lg p-3 bg-surface-1 flex flex-col gap-1.5 self-start">
      <button
        onClick={() => onNavigateToEntity?.("scenes", stop.scene.id)}
        className="text-sm font-medium text-ink hover:underline text-left truncate"
        title={stop.scene.title}
      >
        {stop.scene.title}
      </button>

      {stop.location && (
        <button
          onClick={() => onNavigateToEntity?.("locations", stop.location!.id)}
          className="inline-flex items-center gap-1 text-xs text-ink-muted hover:text-ink-secondary text-left min-w-0"
        >
          <MapPin size={11} className="shrink-0" />
          <span className="truncate">{stop.location.title}</span>
        </button>
      )}

      {stop.event && (
        <span className="text-[10px] text-ink-faint uppercase tracking-wide truncate" title={stop.event.title}>
          {stop.event.title}
        </span>
      )}

      {stop.companions.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-0.5">
          {stop.companions.map((c) => (
            <button
              key={c.id}
              onClick={() => onNavigateToEntity?.("characters", c.id)}
              className="text-[10px] px-1.5 py-0.5 rounded-full bg-surface-2 text-ink-secondary hover:text-ink"
            >
              {c.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
