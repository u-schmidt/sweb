/** TimelinePage — vertikale Timeline mit echter Zeitachse.
 *
 *  Layout:
 *  - Eine vertikale Linie in der Mitte verbindet alle Event-Knoten.
 *  - Jedes Event ist ein kompakter Knoten auf der Linie.
 *  - Szenen des Events zweigen links oder rechts von der Linie ab.
 *  - Unzugeordnete Szenen erscheinen unten in einer separaten Box.
 *  - Keine großen, gestreckten Listbox-Karten mehr.
 */

import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { invoke } from "../runtime/tauri";
import {
  BookOpen,
  Plus,
  Pencil,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  CalendarClock,
} from "lucide-react";
import type { Entity, TimelineItem } from "../types";
import EventModal from "./EventModal";
import Dropdown from "./Dropdown";

interface Props {
  storyPath: string;
  storySlug: string;
  // Entitäten + Bodies kommen aus dem zentralen `story`-State in App.tsx
  // (derselbe State, den auch Szenen/Charaktere/Orte lesen) — TimelinePage
  // holt sie NICHT mehr selbst per load_story. Das vermied einen doppelten
  // Story-Load bei jedem Öffnen der Timeline und, wichtiger: `bodies` ist
  // hier jetzt die echte Quelle für den Scene-Body beim Umhängen auf ein
  // Event (siehe assignSceneToEvent) statt eines nie befüllten `_body`-Felds.
  entities: Entity[];
  bodies: Record<string, string>;
  // Wird nach jeder Änderung aufgerufen, damit der zentrale `story`-State in
  // App.tsx (den Story-/Szenen-/Charaktere-/Orte-Views lesen) mitzieht. Ohne
  // das bliebe der App-State veraltet, wenn hier ein Event geändert wird.
  onReload: () => Promise<void>;
}

export default function TimelinePage({ storyPath, storySlug, entities, bodies, onReload }: Props) {
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modal, setModal] = useState<
    "new" | Extract<TimelineItem, { type: "event" }> | null
  >(null);

  // `full_timeline` liefert eine eigene, abgeleitete Struktur (Events als
  // primäre Zeit-Knoten, Szenen darunter gruppiert) — die gibt es so nicht in
  // `story.entities`, deshalb bleibt das hier ein eigener Fetch.
  const load = useCallback(() => {
    setError(null);
    invoke<TimelineItem[]>("full_timeline", { path: storyPath })
      .then(setItems)
      .catch((e) => setError(String(e)));
  }, [storyPath]);

  useEffect(() => {
    load();
  }, [load]);

  const eventItems: Extract<TimelineItem, { type: "event" }>[] = items.filter(
    (i): i is Extract<TimelineItem, { type: "event" }> => i.type === "event"
  );

  const unassigned =
    items.find(
      (i): i is Extract<TimelineItem, { type: "unassigned_bucket" }> =>
        i.type === "unassigned_bucket"
    ) ?? null;

  function toggleExpanded(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function assignSceneToEvent(sceneId: string, eventId: string | null) {
    const scene = entities.find((e) => e.id === sceneId && e.type === "scene");
    if (!scene) return;
    const updated: Entity = {
      ...scene,
      event: eventId ?? undefined,
    };
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: updated,
        body: bodies[sceneId] ?? "",
      });
      load();
      await onReload();
    } catch (e) {
      setError(String(e));
    }
  }

  // Alle Events als Dropdown-Optionen (für Umhängen/Abhängen von Szenen).
  const eventOptions = eventItems.map((opt) => ({
    value: opt.id,
    label: opt.title,
    icon: <div className="w-2 h-2 rounded-full bg-amber-500" />,
    colorClass: "text-zinc-300",
  }));

  // Der aktuelle Event-Wert einer Szene (fürs Dropdown-Vorauswählen).
  function sceneEventId(sceneId: string): string {
    const scene = entities.find((e) => e.id === sceneId && e.type === "scene");
    return scene?.event ?? "";
  }

  return (
    <div className="p-6 flex flex-col h-full">
      <div className="flex items-center gap-3 mb-4">
        <h1 className="text-xl font-bold tracking-tight">Timeline</h1>
        <div className="flex-1" />
        <button
          onClick={() => setModal("new")}
          className="text-xs border border-zinc-700 hover:border-zinc-500 px-2 py-1 rounded inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200"
        >
          <Plus size={12} />
          Event
        </button>
      </div>

      {error && (
        <div className="mb-4 flex items-center gap-2 text-red-400 text-sm bg-red-950/30 border border-red-900/50 rounded px-3 py-2">
          <AlertCircle size={14} />
          {error}
        </div>
      )}

      {eventItems.length === 0 && !unassigned && (
        <p className="text-zinc-500 text-sm">Noch keine Timeline-Einträge.</p>
      )}

      {/* Vertikale Timeline */}
      {eventItems.length > 0 && (
        <div className="flex-1 overflow-auto min-h-0">
          <div className="relative max-w-3xl mx-auto py-4">
            {/* Vertikale Achsenlinie */}
            <div className="absolute left-1/2 top-0 bottom-0 w-0.5 bg-zinc-700 -translate-x-1/2" />

            {eventItems.map((item, index) => {
              const isSelected = item.id === selectedId;
              const isExpanded =
                expanded.has(item.id) || item.scenes.length <= 3;
              const isFirst = index === 0;
              const isLast = index === eventItems.length - 1;
              const scenesLeft = item.scenes.filter((_, i) => i % 2 === 0);
              const scenesRight = item.scenes.filter((_, i) => i % 2 === 1);

              return (
                <div key={item.id} className="relative flex items-stretch min-h-[80px]">
                  {/* Linke Spur: Szenen */}
                  <div className="flex-1 pr-6 flex flex-col justify-center items-end gap-1.5">
                    {isExpanded &&
                      scenesLeft.map((scene) => (
                        <SceneChip
                          key={scene.id}
                          scene={scene}
                          eventOptions={eventOptions}
                          currentEventId={sceneEventId(scene.id)}
                          onAssign={(eventId) =>
                            assignSceneToEvent(scene.id, eventId)
                          }
                        />
                      ))}
                  </div>

                  {/* Mittelachse mit Event-Knoten */}
                  <div className="relative w-10 shrink-0 flex flex-col items-center">
                    {!isFirst && (
                      <div className="flex-1 w-0.5 bg-zinc-700" />
                    )}

                    {/* Event-Punkt auf der Achse */}
                    <button
                      onClick={() => {
                        setSelectedId(item.id);
                        setModal(item);
                      }}
                      className={`relative z-10 w-8 h-8 rounded-full border-2 flex items-center justify-center transition-colors ${
                        isSelected
                          ? "border-amber-400 bg-amber-500 text-zinc-900"
                          : "border-amber-500 bg-zinc-900 text-amber-500 hover:bg-zinc-800"
                      }`}
                      title={item.title}
                    >
                      <CalendarClock size={14} />
                    </button>

                    {!isLast && (
                      <div className="flex-1 w-0.5 bg-zinc-700" />
                    )}
                  </div>

                  {/* Rechte Spur: Event-Info + Szenen */}
                  <div className="flex-1 pl-6 flex flex-col justify-center gap-1.5">
                    {/* Event-Info */}
                    <button
                      onClick={() => {
                        setSelectedId(item.id);
                        setModal(item);
                      }}
                      className={`text-left inline-flex flex-col border rounded-md px-3 py-2 transition-colors group ${
                        isSelected
                          ? "border-amber-500/60 bg-zinc-900"
                          : "border-zinc-800 bg-zinc-950 hover:border-zinc-600"
                      }`}
                    >
                      <span className="text-[10px] uppercase tracking-wide text-zinc-500">
                        Event
                      </span>
                      <span className="text-sm font-medium text-zinc-200">
                        {item.title}
                      </span>
                      {item.date && (
                        <span className="text-[10px] text-zinc-500 mt-0.5">
                          {item.date}
                        </span>
                      )}
                      {item.description && (
                        <span className="text-xs text-zinc-400 mt-1 line-clamp-1">
                          {item.description}
                        </span>
                      )}
                      <span className="absolute top-2 right-2 text-zinc-600 opacity-0 group-hover:opacity-100">
                        <Pencil size={10} />
                      </span>
                    </button>

                    {/* Rechte Szenen-Spur */}
                    {isExpanded &&
                      scenesRight.map((scene) => (
                        <SceneChip
                          key={scene.id}
                          scene={scene}
                          eventOptions={eventOptions}
                          currentEventId={sceneEventId(scene.id)}
                          onAssign={(eventId) =>
                            assignSceneToEvent(scene.id, eventId)
                          }
                        />
                      ))}

                    {/* Toggle, wenn es sehr viele Szenen gibt */}
                    {item.scenes.length > 6 && (
                      <button
                        onClick={() => toggleExpanded(item.id)}
                        className="text-[10px] text-zinc-500 hover:text-zinc-300 inline-flex items-center gap-0.5 mt-1"
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp size={10} /> Weniger
                          </>
                        ) : (
                          <>
                            <ChevronDown size={10} /> Alle{" "}
                            {item.scenes.length} Szenen
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Unzugeordnete Szenen */}
          {unassigned && unassigned.scenes.length > 0 && (
            <div className="mt-8 border-t border-zinc-800 pt-4 max-w-3xl mx-auto">
              <div className="flex items-center gap-2 mb-3">
                <AlertCircle size={14} className="text-zinc-500" />
                <span className="text-xs font-medium text-zinc-400 uppercase tracking-wide">
                  Unzugeordnete Szenen
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {unassigned.scenes.map((scene) => (
                  <div
                    key={scene.id}
                    className="flex items-center gap-2 border border-dashed border-zinc-700 rounded px-2 py-1.5 bg-zinc-950"
                  >
                    <BookOpen size={12} className="text-sky-400" />
                    <span className="text-xs text-zinc-300">
                      {scene.title || scene.id}
                    </span>
                    <Dropdown
                      value=""
                      options={eventItems.map((opt) => ({
                        value: opt.id,
                        label: opt.title,
                        icon: <div className="w-2 h-2 rounded-full bg-amber-500" />,
                        colorClass: "text-zinc-300",
                      }))}
                      onChange={(id) => assignSceneToEvent(scene.id, id)}
                      placeholder="Zuweisen…"
                      className="w-32"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Nur unzugeordnete Szenen, keine Events */}
      {eventItems.length === 0 && unassigned && unassigned.scenes.length > 0 && (
        <div className="flex-1 overflow-auto">
          <div className="flex items-center gap-2 mb-3">
            <AlertCircle size={14} className="text-zinc-500" />
            <span className="text-xs font-medium text-zinc-400 uppercase tracking-wide">
              Unzugeordnete Szenen
            </span>
          </div>
          <p className="text-zinc-500 text-sm mb-3">
            Erstelle ein Event, um Szenen auf der Timeline anzuordnen.
          </p>
          <div className="flex flex-wrap gap-2">
            {unassigned.scenes.map((scene) => (
              <div
                key={scene.id}
                className="flex items-center gap-2 border border-dashed border-zinc-700 rounded px-2 py-1.5 bg-zinc-950"
              >
                <BookOpen size={12} className="text-sky-400" />
                <span className="text-xs text-zinc-300">
                  {scene.title || scene.id}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {modal && (
        <EventModal
          storyPath={storyPath}
          storySlug={storySlug}
          items={eventItems}
          editing={modal === "new" ? null : modal}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            load();
            onReload();
          }}
          onDeleted={() => {
            setModal(null);
            load();
            onReload();
          }}
        />
      )}
    </div>
  );
}

function SceneChip({
  scene,
  eventOptions,
  currentEventId,
  onAssign,
}: {
  scene: { id: string; title: string; date: string };
  eventOptions: { value: string; label: string; icon: ReactNode; colorClass: string }[];
  currentEventId: string;
  onAssign: (eventId: string | null) => void;
}) {
  return (
    <div className="flex items-center gap-1.5 border border-zinc-700 bg-zinc-900/80 rounded px-2 py-1 max-w-[220px]">
      <BookOpen size={10} className="text-sky-400 shrink-0" />
      <div className="min-w-0">
        <div className="text-[11px] text-zinc-300 truncate">
          {scene.title || scene.id}
        </div>
        {scene.date && <div className="text-[9px] text-zinc-600">{scene.date}</div>}
      </div>
      {/* Dropdown: Szene umhängen (anderes Event) oder abhängen ("kein Event"). */}
      <Dropdown
        value={currentEventId}
        options={eventOptions}
        onChange={(id) => onAssign(id === "" ? null : id)}
        placeholder="kein Event"
        className="w-28 shrink-0"
      />
    </div>
  );
}
