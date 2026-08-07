/** TimelinePage — die gemischte Timeline (Events + Szenen) als horizontale Achse. */

import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CalendarClock, BookOpen, Plus, Pencil } from "lucide-react";
import type { TimelineItem } from "../types";
import EventModal from "./EventModal";

interface Props {
  storyPath: string;
  storySlug: string;
}

export default function TimelinePage({ storyPath, storySlug }: Props) {
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [showScenes, setShowScenes] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // null = Modal zu; "new" = neues Event; sonst = das zu bearbeitende Event
  const [modal, setModal] = useState<"new" | TimelineItem | null>(null);

  const load = useCallback(() => {
    invoke<TimelineItem[]>("full_timeline", { path: storyPath })
      .then(setItems)
      .catch((e) => setError(String(e)));
  }, [storyPath]);

  useEffect(() => {
    load();
  }, [load]);

  const visible = showScenes ? items : items.filter((i) => i.type === "event");

  return (
    <div className="p-6 flex flex-col h-full">
      <div className="flex items-center gap-3 mb-4">
        <h1 className="text-xl font-bold tracking-tight">Timeline</h1>
        <div className="flex-1" />
        {/* Switch: Szenen ein-/ausblenden */}
        <button
          onClick={() => setShowScenes((s) => !s)}
          className={`text-xs border px-2 py-1 rounded inline-flex items-center gap-1 transition-colors ${
            showScenes
              ? "border-zinc-600 text-zinc-200"
              : "border-zinc-800 text-zinc-500 hover:text-zinc-300"
          }`}
        >
          <BookOpen size={12} />
          Szenen
        </button>
        <button
          onClick={() => setModal("new")}
          className="text-xs border border-zinc-700 hover:border-zinc-500 px-2 py-1 rounded inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200"
        >
          <Plus size={12} />
          Event
        </button>
      </div>

      {error && <p className="text-red-400 text-sm">Fehler: {error}</p>}

      {!error && visible.length === 0 && (
        <p className="text-zinc-500 text-sm">Noch keine Timeline-Einträge.</p>
      )}

      {/* Horizontale Achse */}
      {!error && visible.length > 0 && (
        <div className="flex-1 overflow-auto">
          <div className="relative flex items-start gap-2 min-w-max pb-6">
            {/* Die Achsenlinie: verläuft durch die Zentren der Punkt-Kopfbereiche (h-6 -> 12px). */}
            <div className="absolute left-0 right-0 top-3 h-px bg-zinc-800" />

            {visible.map((item) => {
              const isEvent = item.type === "event";
              const selected = item.id === selectedId;
              return (
                <div key={item.id} className="w-48 shrink-0">
                  {/* Kopfbereich: hält den Punkt exakt auf der Achse */}
                  <div className="relative h-6">
                    <div
                      className={`absolute left-1/2 -translate-x-1/2 top-1/2 -translate-y-1/2 w-3 h-3 rounded-full border-2 ${
                        isEvent
                          ? "bg-amber-500 border-amber-400"
                          : "bg-sky-500 border-sky-400"
                      }`}
                    />
                  </div>
                  <button
                    onClick={() => {
                      setSelectedId(item.id);
                      // Nur Events lassen sich bearbeiten (Szenen später).
                      if (isEvent) setModal(item);
                    }}
                    className={`relative w-full border rounded-lg p-3 text-left transition-colors group ${
                      selected
                        ? "border-zinc-400 bg-zinc-900"
                        : "border-zinc-800 hover:border-zinc-600 bg-zinc-950"
                    }`}
                  >
                    {isEvent && (
                      <span className="absolute top-2 right-2 text-zinc-600 opacity-0 group-hover:opacity-100">
                        <Pencil size={12} />
                      </span>
                    )}
                    <div className="flex items-center gap-1.5 mb-1">
                      {isEvent ? (
                        <CalendarClock size={12} className="text-amber-400" />
                      ) : (
                        <BookOpen size={12} className="text-sky-400" />
                      )}
                      <span className="text-[10px] uppercase tracking-wide text-zinc-500">
                        {isEvent ? "Event" : "Szene"}
                      </span>
                    </div>
                    <div className="text-sm font-medium text-zinc-200 leading-snug">
                      {item.title}
                    </div>
                    {item.date && (
                      <div className="text-[11px] text-zinc-500 mt-1">{item.date}</div>
                    )}
                    {isEvent && item.description && (
                      <div className="text-xs text-zinc-400 mt-1 line-clamp-2">
                        {item.description}
                      </div>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {modal && (
        <EventModal
          storyPath={storyPath}
          storySlug={storySlug}
          items={items}
          editing={modal === "new" ? null : modal}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            load();
          }}
          onDeleted={() => {
            setModal(null);
            load();
          }}
        />
      )}
    </div>
  );
}

