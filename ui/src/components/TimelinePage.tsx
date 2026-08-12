/** TimelinePage — vertikale Timeline mit echter Zeitachse.
 *
 *  Layout:
 *  - Eine vertikale Linie in der Mitte verbindet alle Event-Knoten.
 *  - Jedes Event ist ein kompakter Knoten auf der Linie.
 *  - Szenen des Events zweigen links oder rechts von der Linie ab.
 *  - Unzugeordnete Szenen erscheinen unten in einer separaten Box.
 *  - Keine großen, gestreckten Listbox-Karten mehr.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "../runtime/tauri";
import {
  BookOpen,
  Plus,
  Pencil,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  CalendarClock,
  X,
  ExternalLink,
  Star,
  MapPin,
  Users,
} from "lucide-react";
import type { Entity, TimelineItem } from "../types";
import EventModal from "./EventModal";
import Dropdown from "./Dropdown";
import { statusStage } from "../lib/statusMeta";
import { useEscapeKey } from "../hooks/useEscapeKey";

// Knoten-/Icon-Größe je Wichtigkeitsstufe (1 = klein, 5 = zentral). Als feste
// Klassen-Map statt Interpolation, damit Tailwind die Klassen beim Scannen
// findet (dynamisch zusammengesetzte Klassennamen würden nicht erkannt).
const NODE_SIZE: Record<number, string> = {
  1: "w-6 h-6",
  2: "w-7 h-7",
  3: "w-8 h-8",
  4: "w-9 h-9",
  5: "w-11 h-11",
};
const ICON_SIZE: Record<number, number> = { 1: 10, 2: 12, 3: 14, 4: 16, 5: 19 };

// Feste Farbpalette für Kategorie-Tags. Jede Kategorie bekommt per Hash immer
// dieselbe Farbe zugewiesen (deterministisch, ohne separate Zuordnungs-Tabelle
// pflegen zu müssen). Als fertige Klassen-Strings, damit Tailwind sie findet.
const CATEGORY_COLORS = [
  "text-amber-400 border-amber-500/40 bg-amber-500/10",
  "text-sky-400 border-sky-500/40 bg-sky-500/10",
  "text-emerald-400 border-emerald-500/40 bg-emerald-500/10",
  "text-violet-400 border-violet-500/40 bg-violet-500/10",
  "text-rose-400 border-rose-500/40 bg-rose-500/10",
  "text-cyan-400 border-cyan-500/40 bg-cyan-500/10",
  "text-lime-400 border-lime-500/40 bg-lime-500/10",
  "text-fuchsia-400 border-fuchsia-500/40 bg-fuchsia-500/10",
];
function categoryColor(category: string): string {
  let hash = 0;
  for (let i = 0; i < category.length; i++) hash = (hash * 31 + category.charCodeAt(i)) >>> 0;
  return CATEGORY_COLORS[hash % CATEGORY_COLORS.length];
}

// Toggle eines Werts in einem Set-State (für die Mehrfachauswahl-Filter).
function toggleInSet(setter: (updater: (prev: Set<string>) => Set<string>) => void, value: string) {
  setter((prev) => {
    const next = new Set(prev);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  });
}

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
  // Cross-View-Deep-Link: ein Szenen-Chip springt zur Szene in der
  // Szenen-Ansicht statt hier inline editierbar zu sein (siehe SceneChip).
  onNavigateToEntity?: (view: string, id: string) => void;
  // Meldet das ausgewählte Event nach oben (Chat-Kontext + "zuletzt gewählt
  // pro Sicht" in App.tsx, siehe useEntityCrud).
  onFocusChange?: (id: string | null) => void;
  // Zuletzt gewähltes Event dieser Sicht — greift beim Mount, damit die
  // Auswahl (Ring-Highlight) beim Zurückwechseln zur Timeline erhalten
  // bleibt. Ungültige/veraltete IDs sind harmlos (kein Match -> kein Ring).
  initialSelectedId?: string | null;
}

export default function TimelinePage({ storyPath, storySlug, entities, bodies, onReload, onNavigateToEntity, onFocusChange, initialSelectedId }: Props) {
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? null);
  const [minImportance, setMinImportance] = useState(1);
  const [activeCategories, setActiveCategories] = useState<Set<string>>(new Set());
  const [activeLocations, setActiveLocations] = useState<Set<string>>(new Set());
  const [activeCharacters, setActiveCharacters] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  // `modal` = die volle Bearbeiten-Oberfläche (EventModal), nur für "Neues
  // Event" oder explizit über den "Bearbeiten"-Button in der Event-Vorschau.
  // `eventPreview`/`scenePreview` = leichte, nicht-sticky Vorschauen für den
  // schnellen Blick per Klick auf einen Timeline-Knoten bzw. Szenen-Chip.
  const [modal, setModal] = useState<
    "new" | Extract<TimelineItem, { type: "event" }> | null
  >(null);
  const [eventPreview, setEventPreview] = useState<Extract<TimelineItem, { type: "event" }> | null>(null);
  const [scenePreview, setScenePreview] = useState<{ id: string; title: string; date: string } | null>(null);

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

  // Beim Mount die initiale (wiederhergestellte) Auswahl dem Chat-Kontext melden.
  useEffect(() => {
    if (selectedId) onFocusChange?.(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const eventItems: Extract<TimelineItem, { type: "event" }>[] = items.filter(
    (i): i is Extract<TimelineItem, { type: "event" }> => i.type === "event"
  );

  // Alle vergebenen Kategorien (für die Filter-Chips), dedupliziert + sortiert.
  const allCategories = Array.from(
    new Set(eventItems.map((i) => i.category).filter(Boolean))
  ).sort();

  // Die vollen Szenen-Entitäten eines Events (für Ort-/Charakter-Filter —
  // die TimelineItem-Szenen-Stubs tragen nur id/title/date, location/
  // characters müssen aus der vollen Entitätenliste nachgeschlagen werden).
  function scenesOfEvent(item: Extract<TimelineItem, { type: "event" }>): Entity[] {
    return item.scenes
      .map((s) => entities.find((e) => e.id === s.id && e.type === "scene"))
      .filter((e): e is Entity => !!e);
  }

  // Alle Orte/Charaktere, die über eine Szene an einem Event hängen (für die
  // Filter-Chips), dedupliziert + alphabetisch sortiert.
  const locationIds = new Set<string>();
  const characterIds = new Set<string>();
  for (const item of eventItems) {
    for (const scene of scenesOfEvent(item)) {
      if (scene.location) locationIds.add(scene.location);
      for (const c of scene.characters ?? []) characterIds.add(c);
    }
  }
  const allLocations = Array.from(locationIds)
    .map((id) => entities.find((e) => e.id === id))
    .filter((e): e is Entity => !!e)
    .sort((a, b) => a.title.localeCompare(b.title));
  const allCharacters = Array.from(characterIds)
    .map((id) => entities.find((e) => e.id === id))
    .filter((e): e is Entity => !!e)
    .sort((a, b) => a.title.localeCompare(b.title));

  // Nur Events ab der gewählten Mindestwichtigkeit UND (falls Kategorien/
  // Orte/Charaktere ausgewählt sind) mit passender Kategorie bzw. mindestens
  // einer passenden Szene anzeigen (Zoom-/Lane-Filter). `afterOptions` (im
  // EventModal) bleibt bewusst auf der vollen `eventItems`-Liste, damit man
  // ein Event auch nach einem aktuell ausgeblendeten Event einsortieren kann.
  const visibleEvents = eventItems.filter((i) => {
    if (i.importance < minImportance) return false;
    if (activeCategories.size > 0 && !activeCategories.has(i.category)) return false;
    if (activeLocations.size === 0 && activeCharacters.size === 0) return true;
    const scenes = scenesOfEvent(i);
    if (activeLocations.size > 0 && !scenes.some((s) => s.location && activeLocations.has(s.location))) {
      return false;
    }
    if (
      activeCharacters.size > 0 &&
      !scenes.some((s) => (s.characters ?? []).some((c) => activeCharacters.has(c)))
    ) {
      return false;
    }
    return true;
  });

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

  // Kontext-Zeile für einen Szenen-Chip: Ort + Charaktere (wichtiger für den
  // Überblick als das Datum). Fällt auf das Datum zurück, wenn die Szene
  // weder Ort noch Charaktere hat.
  function sceneContext(sceneId: string, date: string): string {
    const scene = entities.find((e) => e.id === sceneId && e.type === "scene");
    if (!scene) return date;
    const locationTitle = scene.location
      ? entities.find((e) => e.id === scene.location)?.title
      : null;
    const characterNames = (scene.characters ?? [])
      .map((id) => entities.find((e) => e.id === id)?.title)
      .filter((t): t is string => !!t);
    const parts = [locationTitle, characterNames.join(", ") || null].filter(Boolean);
    return parts.length > 0 ? parts.join(" · ") : date;
  }

  // Aufgelöste Detailfelder für die Szenen-Vorschau (Fokus/Ort/Anwesend als
  // Namen statt IDs).
  function sceneDetails(sceneId: string) {
    const scene = entities.find((e) => e.id === sceneId && e.type === "scene");
    return {
      focusName: scene?.focus ? entities.find((e) => e.id === scene.focus)?.title ?? null : null,
      locationName: scene?.location ? entities.find((e) => e.id === scene.location)?.title ?? null : null,
      characterNames: (scene?.characters ?? [])
        .map((id) => entities.find((e) => e.id === id)?.title)
        .filter((t): t is string => !!t),
    };
  }
  const scenePreviewDetails = scenePreview ? sceneDetails(scenePreview.id) : null;

  return (
    <div className="p-6 flex flex-col h-full">
      <div className="flex items-center gap-3 mb-3">
        <h1 className="text-xl font-bold tracking-tight">Timeline</h1>
        <div className="flex-1" />
        <button
          onClick={() => setModal("new")}
          className="text-xs border border-line-strong hover:border-ink-muted px-2 py-1 rounded inline-flex items-center gap-1 text-ink-secondary hover:text-ink"
        >
          <Plus size={12} />
          Event
        </button>
      </div>

      {eventItems.length > 0 && (
        <div className="flex items-center gap-x-4 gap-y-2 flex-wrap mb-4">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-ink-muted">Wichtigkeit:</span>
            <div className="flex items-center gap-0.5">
              <button
                onClick={() => setMinImportance(1)}
                className={`text-[11px] px-2 py-1 rounded border transition-colors ${
                  minImportance === 1
                    ? "border-amber-500 bg-amber-500/20 text-amber-300"
                    : "border-line-strong text-ink-muted hover:border-ink-muted hover:text-ink-secondary"
                }`}
              >
                Alle
              </button>
              {[2, 3, 4, 5].map((level) => (
                <button
                  key={level}
                  onClick={() => setMinImportance(level)}
                  title={`Nur Events mit Wichtigkeit ≥ ${level}`}
                  className={`text-[11px] px-2 py-1 rounded border transition-colors ${
                    minImportance === level
                      ? "border-amber-500 bg-amber-500/20 text-amber-300"
                      : "border-line-strong text-ink-muted hover:border-ink-muted hover:text-ink-secondary"
                  }`}
                >
                  ≥{level}
                </button>
              ))}
            </div>
          </div>
          <FilterDropdown
            label="Kategorie"
            options={allCategories.map((c) => ({ value: c, label: c }))}
            active={activeCategories}
            onToggle={(v) => toggleInSet(setActiveCategories, v)}
            onReset={() => setActiveCategories(new Set())}
            colorFor={categoryColor}
          />
          <FilterDropdown
            label="Ort"
            options={allLocations.map((l) => ({ value: l.id, label: l.title }))}
            active={activeLocations}
            onToggle={(v) => toggleInSet(setActiveLocations, v)}
            onReset={() => setActiveLocations(new Set())}
          />
          <FilterDropdown
            label="Charakter"
            options={allCharacters.map((c) => ({ value: c.id, label: c.title }))}
            active={activeCharacters}
            onToggle={(v) => toggleInSet(setActiveCharacters, v)}
            onReset={() => setActiveCharacters(new Set())}
          />
        </div>
      )}

      {error && (
        <div className="mb-4 flex items-center gap-2 text-red-400 text-sm bg-red-950/30 border border-red-900/50 rounded px-3 py-2">
          <AlertCircle size={14} />
          {error}
        </div>
      )}

      {eventItems.length === 0 && !unassigned && (
        <p className="text-ink-muted text-sm">Noch keine Timeline-Einträge.</p>
      )}

      {/* Vertikale Timeline */}
      {eventItems.length > 0 && visibleEvents.length === 0 && (
        <p className="text-ink-muted text-sm">
          Kein Event entspricht den gewählten Filtern.
        </p>
      )}
      {visibleEvents.length > 0 && (
        <div className="flex-1 overflow-auto min-h-0">
          <div className="relative max-w-3xl mx-auto py-4">
            {/* Vertikale Achsenlinie */}
            <div className="absolute left-1/2 top-0 bottom-0 w-0.5 bg-line-strong -translate-x-1/2" />

            {visibleEvents.map((item, index) => {
              const isSelected = item.id === selectedId;
              const isExpanded =
                expanded.has(item.id) || item.scenes.length <= 3;
              const isFirst = index === 0;
              const isLast = index === visibleEvents.length - 1;
              const scenesLeft = item.scenes.filter((_, i) => i % 2 === 0);
              const scenesRight = item.scenes.filter((_, i) => i % 2 === 1);
              const nodeSize = NODE_SIZE[item.importance] ?? NODE_SIZE[3];
              const iconSize = ICON_SIZE[item.importance] ?? ICON_SIZE[3];

              return (
                <div key={item.id} className="relative flex items-stretch min-h-[80px]">
                  {/* Linke Spur: Szenen */}
                  <div className="flex-1 pr-6 flex flex-col justify-center items-end gap-1.5">
                    {isExpanded &&
                      scenesLeft.map((scene) => (
                        <SceneChip
                          key={scene.id}
                          scene={scene}
                          context={sceneContext(scene.id, scene.date)}
                          onClick={() => setScenePreview(scene)}
                        />
                      ))}
                  </div>

                  {/* Mittelachse mit Event-Knoten */}
                  <div className="relative w-10 shrink-0 flex flex-col items-center">
                    {!isFirst && (
                      <div className="flex-1 w-0.5 bg-line-strong" />
                    )}

                    {/* Event-Punkt auf der Achse */}
                    <button
                      onClick={() => {
                        setSelectedId(item.id);
                        onFocusChange?.(item.id);
                        setEventPreview(item);
                      }}
                      className={`relative z-10 ${nodeSize} rounded-full border-2 flex items-center justify-center transition-colors ${
                        isSelected
                          ? "border-amber-400 bg-amber-500 text-zinc-900"
                          : "border-amber-500 bg-surface-1 text-amber-500 hover:bg-surface-2"
                      }`}
                      title={`${item.title} (Wichtigkeit ${item.importance})`}
                    >
                      <CalendarClock size={iconSize} />
                    </button>

                    {!isLast && (
                      <div className="flex-1 w-0.5 bg-line-strong" />
                    )}
                  </div>

                  {/* Rechte Spur: Event-Info + Szenen */}
                  <div className="flex-1 pl-6 flex flex-col justify-center gap-1.5">
                    {/* Event-Info */}
                    <button
                      onClick={() => {
                        setSelectedId(item.id);
                        onFocusChange?.(item.id);
                        setEventPreview(item);
                      }}
                      className={`text-left inline-flex flex-col border rounded-md px-3 py-2 transition-colors group ${
                        isSelected
                          ? "border-amber-500/60 bg-surface-1"
                          : "border-line bg-surface-0 hover:border-ink-muted"
                      }`}
                    >
                      <span className="text-[10px] uppercase tracking-wide text-ink-muted">
                        Event
                      </span>
                      <span className="text-sm font-medium text-ink">
                        {item.title}
                      </span>
                      {item.date && (
                        <span className="text-[10px] text-ink-muted mt-0.5">
                          {item.date}
                        </span>
                      )}
                      {item.category && (
                        <span
                          className={`self-start text-[10px] border rounded px-1.5 py-0.5 mt-1 ${categoryColor(item.category)}`}
                        >
                          {item.category}
                        </span>
                      )}
                      {item.description && (
                        <span className="text-xs text-ink-secondary mt-1 line-clamp-1">
                          {item.description}
                        </span>
                      )}
                      <span className="absolute top-2 right-2 text-ink-faint opacity-0 group-hover:opacity-100">
                        <Pencil size={10} />
                      </span>
                    </button>

                    {/* Rechte Szenen-Spur */}
                    {isExpanded &&
                      scenesRight.map((scene) => (
                        <SceneChip
                          key={scene.id}
                          scene={scene}
                          context={sceneContext(scene.id, scene.date)}
                          onClick={() => setScenePreview(scene)}
                        />
                      ))}

                    {/* Toggle, wenn es sehr viele Szenen gibt */}
                    {item.scenes.length > 6 && (
                      <button
                        onClick={() => toggleExpanded(item.id)}
                        className="text-[10px] text-ink-muted hover:text-ink-secondary inline-flex items-center gap-0.5 mt-1"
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
            <div className="mt-8 border-t border-line pt-4 max-w-3xl mx-auto">
              <div className="flex items-center gap-2 mb-3">
                <AlertCircle size={14} className="text-ink-muted" />
                <span className="text-xs font-medium text-ink-secondary uppercase tracking-wide">
                  Unzugeordnete Szenen
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {unassigned.scenes.map((scene) => (
                  <div
                    key={scene.id}
                    className="flex items-center gap-2 border border-dashed border-line-strong rounded px-2 py-1.5 bg-surface-0"
                  >
                    <BookOpen size={12} className="text-sky-400" />
                    <span className="text-xs text-ink-secondary">
                      {scene.title || scene.id}
                    </span>
                    <Dropdown
                      value=""
                      options={eventItems.map((opt) => ({
                        value: opt.id,
                        label: opt.title,
                        icon: <div className="w-2 h-2 rounded-full bg-amber-500" />,
                        colorClass: "text-ink-secondary",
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

      {/* Nur unzugeordnete Szenen, kein sichtbares Event (keine Events angelegt
          ODER alle durch den Wichtigkeits-Filter ausgeblendet) */}
      {visibleEvents.length === 0 && unassigned && unassigned.scenes.length > 0 && (
        <div className="flex-1 overflow-auto">
          <div className="flex items-center gap-2 mb-3">
            <AlertCircle size={14} className="text-ink-muted" />
            <span className="text-xs font-medium text-ink-secondary uppercase tracking-wide">
              Unzugeordnete Szenen
            </span>
          </div>
          {eventItems.length === 0 && (
            <p className="text-ink-muted text-sm mb-3">
              Erstelle ein Event, um Szenen auf der Timeline anzuordnen.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {unassigned.scenes.map((scene) => (
              <div
                key={scene.id}
                className="flex items-center gap-2 border border-dashed border-line-strong rounded px-2 py-1.5 bg-surface-0"
              >
                <BookOpen size={12} className="text-sky-400" />
                <span className="text-xs text-ink-secondary">
                  {scene.title || scene.id}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {eventPreview && (
        <EventPreview
          item={eventPreview}
          onClose={() => setEventPreview(null)}
          onEdit={() => {
            setModal(eventPreview);
            setEventPreview(null);
          }}
        />
      )}

      {scenePreview && scenePreviewDetails && (
        <ScenePreview
          scene={scenePreview}
          {...scenePreviewDetails}
          onClose={() => setScenePreview(null)}
          onOpen={() => {
            onNavigateToEntity?.("scenes", scenePreview.id);
            setScenePreview(null);
          }}
        />
      )}

      {modal && (
        <EventModal
          storyPath={storyPath}
          storySlug={storySlug}
          items={eventItems}
          scenes={entities.filter((e) => e.type === "scene")}
          bodies={bodies}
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
          onScenesChanged={() => {
            load();
            onReload();
          }}
        />
      )}
    </div>
  );
}

// Eine Mehrfachauswahl-Filterzeile als kompaktes Dropdown statt einem Chip
// pro Wert — Kategorie/Ort/Charakter folgen alle demselben "Alle abwählbar,
// mehrere Werte gleichzeitig aktiv" Muster. Wuchs früher (als Chip-Reihe)
// mit der GESAMTEN Optionsanzahl und sprengte bei vielen Orten/Charakteren
// die Filterzeile über mehrere Zeilen; der Trigger-Button bleibt jetzt
// unabhängig von der Story-Größe konstant klein (siehe MultiEntityPickerField
// für dasselbe Muster bei Entitäts-Feldern statt Filtern).
function FilterDropdown({
  label,
  options,
  active,
  onToggle,
  onReset,
  colorFor,
}: {
  label: string;
  options: { value: string; label: string }[];
  active: Set<string>;
  onToggle: (value: string) => void;
  onReset: () => void;
  colorFor?: (value: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  if (options.length === 0) return null;

  const filtered = query.trim()
    ? options.filter((o) => o.label.toLowerCase().includes(query.trim().toLowerCase()))
    : options;

  // Beschriftung des Triggers: Name bei genau einer Auswahl, sonst nur die
  // Anzahl — sonst würde der Button selbst wieder mit der Auswahl wachsen.
  const triggerLabel =
    active.size === 0
      ? label
      : active.size === 1
      ? options.find((o) => active.has(o.value))?.label ?? label
      : `${label} · ${active.size}`;

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`text-[11px] pl-2 pr-1.5 py-1 rounded border inline-flex items-center gap-1 max-w-[170px] transition-colors ${
          active.size > 0
            ? "border-amber-500 bg-amber-500/20 text-amber-300"
            : "border-line-strong text-ink-muted hover:border-ink-muted hover:text-ink-secondary"
        }`}
      >
        <span className="truncate">{triggerLabel}</span>
        <ChevronDown size={11} className="shrink-0" />
      </button>

      {open && (
        <div className="absolute z-20 mt-1 w-56 bg-surface-1 border border-line-strong rounded shadow-xl overflow-hidden">
          {options.length > 6 && (
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`${label} suchen…`}
              className="w-full bg-surface-0 border-b border-line px-2 py-1.5 text-xs text-ink placeholder:text-ink-faint outline-none"
            />
          )}
          <div className="max-h-56 overflow-auto py-1">
            <button
              type="button"
              onClick={onReset}
              className={`w-full text-left px-2 py-1.5 text-xs rounded transition-colors ${
                active.size === 0 ? "text-amber-300 bg-amber-500/10" : "text-ink-secondary hover:bg-surface-2"
              }`}
            >
              Alle
            </button>
            {filtered.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-ink-faint">Keine Treffer.</p>
            ) : (
              filtered.map((opt) => {
                const isActive = active.has(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onToggle(opt.value)}
                    className={`w-full text-left px-2 py-1.5 text-xs rounded truncate transition-colors ${
                      isActive ? colorFor?.(opt.value) ?? "text-amber-300 bg-amber-500/10" : "text-ink-secondary hover:bg-surface-2"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// Reiner Anzeige-Chip: öffnet eine leichte Szenen-Vorschau statt das Event
// hier inline umzuhängen — das ist eine seltene, größere Änderung und gehört
// ins Szenen-Detail (dort gibt es dafür ein echtes Feld), nicht in diesen
// Überblick. Zeigt stattdessen Ort/Charaktere, die für den Überblick auf der
// Timeline relevanter sind.
function SceneChip({
  scene,
  context,
  onClick,
}: {
  scene: { id: string; title: string; date: string };
  context: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      title={[scene.title || scene.id, context].filter(Boolean).join(" — ")}
      className="flex items-center gap-1.5 border border-line-strong bg-surface-1/80 hover:border-ink-muted rounded px-2 py-1 max-w-[220px] text-left transition-colors"
    >
      <BookOpen size={10} className="text-sky-400 shrink-0" />
      <div className="min-w-0">
        <div className="text-[11px] text-ink-secondary truncate">
          {scene.title || scene.id}
        </div>
        {context && <div className="text-[9px] text-ink-faint truncate">{context}</div>}
      </div>
    </button>
  );
}

// Leichte, nicht-sticky Vorschau eines Events: schließt bei Klick außerhalb
// oder Escape, ohne dass man erst über "Abbrechen"/X gehen muss. Für die
// tatsächliche Bearbeitung führt der "Bearbeiten"-Button zum vollen
// EventModal (das bleibt bewusst sticky — dort tippt man echte Inhalte ein).
function EventPreview({
  item,
  onClose,
  onEdit,
}: {
  item: Extract<TimelineItem, { type: "event" }>;
  onClose: () => void;
  onEdit: () => void;
}) {
  useEscapeKey(onClose);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={onClose}
    >
      <div
        className="w-[380px] max-w-[90vw] border border-line-strong bg-surface-1 rounded-lg shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-line">
          <span className="text-[10px] uppercase tracking-wide text-ink-muted">Event</span>
          <button onClick={onClose} className="text-ink-muted hover:text-ink" title="Schließen">
            <X size={16} />
          </button>
        </div>
        <div className="p-4 space-y-2">
          <h2 className="text-base font-semibold text-ink">{item.title}</h2>
          <div className="flex items-center gap-2 flex-wrap text-xs text-ink-muted">
            {item.date && <span>{item.date}</span>}
            <span>Wichtigkeit {item.importance}/5</span>
            {item.category && (
              <span className={`border rounded px-1.5 py-0.5 ${categoryColor(item.category)}`}>
                {item.category}
              </span>
            )}
            {(() => {
              const stage = statusStage(item.status);
              return stage.key !== "" ? (
                <span className={`rounded-full border px-1.5 py-0.5 ${stage.badgeClass}`}>
                  {stage.label}
                </span>
              ) : null;
            })()}
          </div>
          {item.description ? (
            <p className="text-sm text-ink-secondary whitespace-pre-wrap leading-relaxed">
              {item.description}
            </p>
          ) : (
            <p className="text-sm text-ink-faint">Keine Beschreibung.</p>
          )}
        </div>
        <div className="flex justify-end gap-2 px-4 py-3 border-t border-line">
          <button
            onClick={onEdit}
            className="text-xs bg-zinc-200 hover:bg-white text-zinc-900 px-3 py-1.5 rounded font-medium inline-flex items-center gap-1.5"
          >
            <Pencil size={12} />
            Bearbeiten
          </button>
        </div>
      </div>
    </div>
  );
}

// Leichte, nicht-sticky Vorschau einer Szene: schließt bei Klick außerhalb
// oder Escape. "Szene öffnen" springt in die volle Szenen-Ansicht (dort
// liegt auch das Event-Feld für ein Umhängen), das ist die einzige Stelle,
// an der die Vorschau tatsächlich navigiert statt nur anzuzeigen.
function ScenePreview({
  scene,
  focusName,
  locationName,
  characterNames,
  onClose,
  onOpen,
}: {
  scene: { id: string; title: string; date: string };
  focusName: string | null;
  locationName: string | null;
  characterNames: string[];
  onClose: () => void;
  onOpen: () => void;
}) {
  useEscapeKey(onClose);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={onClose}
    >
      <div
        className="w-[380px] max-w-[90vw] border border-line-strong bg-surface-1 rounded-lg shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-line">
          <span className="text-[10px] uppercase tracking-wide text-ink-muted">Szene</span>
          <button onClick={onClose} className="text-ink-muted hover:text-ink" title="Schließen">
            <X size={16} />
          </button>
        </div>
        <div className="p-4 space-y-2 text-sm">
          <h2 className="text-base font-semibold text-ink">{scene.title || scene.id}</h2>
          {scene.date && <div className="text-xs text-ink-muted">{scene.date}</div>}
          {focusName && (
            <div className="flex items-center gap-2 text-ink-secondary">
              <Star size={13} className="text-amber-400 shrink-0" />
              <span className="text-ink-muted w-16 shrink-0">Fokus</span>
              {focusName}
            </div>
          )}
          {locationName && (
            <div className="flex items-center gap-2 text-ink-secondary">
              <MapPin size={13} className="text-ink-muted shrink-0" />
              <span className="text-ink-muted w-16 shrink-0">Ort</span>
              {locationName}
            </div>
          )}
          {characterNames.length > 0 && (
            <div className="flex items-center gap-2 text-ink-secondary">
              <Users size={13} className="text-ink-muted shrink-0" />
              <span className="text-ink-muted w-16 shrink-0">Anwesend</span>
              {characterNames.join(", ")}
            </div>
          )}
          {!focusName && !locationName && characterNames.length === 0 && (
            <p className="text-ink-faint">Keine weiteren Details.</p>
          )}
        </div>
        <div className="flex justify-end gap-2 px-4 py-3 border-t border-line">
          <button
            onClick={onOpen}
            className="text-xs bg-zinc-200 hover:bg-white text-zinc-900 px-3 py-1.5 rounded font-medium inline-flex items-center gap-1.5"
          >
            <ExternalLink size={12} />
            Szene öffnen
          </button>
        </div>
      </div>
    </div>
  );
}
