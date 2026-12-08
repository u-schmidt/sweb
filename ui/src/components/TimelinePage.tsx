import { useTranslation } from "react-i18next";
/** TimelinePage — vertikale Timeline mit echter Zeitachse.
 *
 *  Layout:
 *  - Eine vertikale Linie in der Mitte verbindet alle Event-Knoten.
 *  - Jedes Event ist ein kompakter Knoten auf der Linie.
 *  - Szenen des Events zweigen links oder rechts von der Linie ab.
 *  - Unzugeordnete Szenen erscheinen unten in einer separaten Box.
 *  - Keine großen, gestreckten Listbox-Karten mehr.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sceneSummary } from "../lib/sceneSummary";
import { renderMarkdown } from "../lib/markdown";
import { sceneWritingTarget } from "../lib/writingTarget";
import { invoke, convertFileSrc } from "../runtime/tauri";
import { useImagePool } from "../hooks/useImagePool";
import { FramedImage } from "./ImageFrame";
import { coverOf, eventImage } from "../lib/storyImages";
import {
  BookOpen,
  BookPlus,
  Plus,
  Pencil,
  ChevronDown,
  ChevronRight,
  AlertCircle,
  AlertTriangle,
  Info,
  CalendarClock,
  X,
  ExternalLink,
  Star,
  MapPin,
  Users,
  Image as ImageIcon,
} from "lucide-react";
import type { Entity, Edge, TimelineItem, TimelineIssue } from "../types";
import EventModal from "./EventModal";
import { CreateSceneModal } from "./ScenesView";
import Dropdown from "./Dropdown";
import { statusStage } from "../lib/statusMeta";
import { useCharacterColors } from "../lib/characterColors";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { withBases } from "../lib/metadataSave";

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

// Hash-basierte Farbpalette für Kategorie-Tags. Jede Kategorie bekommt per Hash immer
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
  // (derselbe State, den auch Szenen/Charaktere/Orte lesen).
  entities: Entity[];
  edges: Edge[];
  bodies: Record<string, string>;
  // Wird nach jeder Änderung aufgerufen, damit der zentrale `story`-State in
  // App.tsx (den Story-/Szenen-/Charaktere-/Orte-Views lesen) mitzieht. Ohne
  // das bliebe der App-State veraltet, wenn hier ein Event geändert wird.
  onReload: () => Promise<void>;
  // Cross-View-Deep-Link: ein Szenen-Chip springt zur Szene in der
  // Szenen-Ansicht statt hier inline editierbar zu sein (siehe SceneChip).
  onNavigateToEntity?: (view: string, id: string) => void;
  onOpenEditor?: (id: string) => void;
  // Meldet das ausgewählte Event nach oben (Chat-Kontext + "zuletzt gewählt
  // pro Sicht" in App.tsx, siehe useEntityCrud).
  onFocusChange?: (id: string | null) => void;
  // Zuletzt gewähltes Event dieser Sicht — greift beim Mount, damit die
  // Auswahl (Ring-Highlight) beim Zurückwechseln zur Timeline erhalten
  // bleibt. Ungültige/veraltete IDs sind harmlos (kein Match -> kein Ring).
  initialSelectedId?: string | null;
  // Cross-View-Deep-Link IN diese Sicht hinein (z.B. "In Timeline öffnen" von
  // einer Szene aus) — kann eine Event-ID, eine standalone-Szenen-ID ODER die
  // ID einer unter einem Event hängenden Szene sein. Wird konsumiert, sobald
  // `items` geladen sind (siehe Fokus-Request-Effect weiter unten).
  focusRequestId?: string | null;
  onConsumeFocusRequest?: () => void;
  // `items` kommt aus einem eigenen full_timeline-Aufruf (siehe `load` unten),
  // NICHT aus `entities`/`bodies` -- der globale story-changed-Watcher in
  // App.tsx lädt zwar `entities`/`bodies` neu, ruft aber nicht automatisch
  // auch `load()` hier auf. Der App-weite Refresh-Button zählt deshalb
  // `reloadSignal` hoch, worauf der load-Effect unten erneut feuert.
  reloadSignal?: number;
  // Bild-Pool für Porträts, Ortsbilder und Event-Bilder (siehe "Bilder"-Schalter).
  imagePoolPath?: string;
  onImagePoolLoading?: (msg: string | null) => void;
}

// "Bilder"-Schalter der Timeline: an (Standard) zeigt Porträts der Fokusfigur,
// Ortsbilder an den Szenen und Event-Bilder; aus = reine Farbansicht wie früher.
const SHOW_IMAGES_KEY = "sweb.timelineImages";

// Ein Bild in der Timeline: aufgelöste Thumbnail-URL + ob es geerbt ist.
// A shown image: its URL and hash (the hash picks the image's framing).
interface ThumbImage {
  src: string;
  hash: string;
}

interface Thumb {
  srcs: ThumbImage[];
  inherited: boolean;
}

export default function TimelinePage({ storyPath, storySlug, entities, edges, bodies, onReload, onNavigateToEntity, onOpenEditor, onFocusChange, initialSelectedId, focusRequestId, onConsumeFocusRequest, reloadSignal, imagePoolPath, onImagePoolLoading }: Props) {
  const { t } = useTranslation();
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [issues, setIssues] = useState<TimelineIssue[]>([]);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? null);
  const [minImportance, setMinImportance] = useState(1);
  const [activeCategories, setActiveCategories] = useState<Set<string>>(new Set());
  const [activeLocations, setActiveLocations] = useState<Set<string>>(new Set());
  const [activeCharacters, setActiveCharacters] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  // `modal` = die volle Bearbeiten-Oberfläche (EventModal). "new" kann einen
  // `after`-Wert mitbringen (wird gesetzt, wenn man auf das "+" zwischen zwei
  // Knoten klickt — das neue Event soll nach dem oberen Knoten eingefügt werden).
  const [modal, setModal] = useState<
    | { kind: "new"; after?: string }
    | { kind: "edit"; item: Extract<TimelineItem, { type: "event" }> }
    | null
  >(null);
  const [eventPreview, setEventPreview] = useState<Extract<TimelineItem, { type: "event" }> | null>(null);
  const [scenePreview, setScenePreview] = useState<{ id: string; title: string; date: string } | null>(null);
  // "Szene anlegen" auf einer Event-Card: öffnet das CreateSceneModal mit
  // dem Event vorausgewählt (event: wird gesetzt, Szene hängt unter dem Event).
  const [createSceneForEvent, setCreateSceneForEvent] = useState<string | null>(null);

  // DOM-Knoten der Achsen-Elemente (Event- und standalone-Szenen-Karten) +
  // der Unzugeordnete-Szenen-Chips, indiziert nach ihrer ID — für den
  // Scroll-zu-Knoten-Sprung eines Fokus-Requests (siehe unten).
  const nodeRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);

  // O(n²)-Vermeidung: ein ID→Entity-Index, der einmal pro Render aufgebaut
  // wird. Alle Nachschlagen (sceneContext, sceneDetails, scenesOfEvent, etc.)
  // nutzen diesen Index statt entities.find() linear zu durchsuchen.
  const entityById = useMemo(() => {
    const map = new Map<string, Entity>();
    for (const e of entities) map.set(e.id, e);
    return map;
  }, [entities]);

  const characterColors = useCharacterColors(entities, edges);

  const [showImages, setShowImages] = useState(() => {
    try {
      return window.localStorage.getItem(SHOW_IMAGES_KEY) !== "0";
    } catch {
      return true;
    }
  });
  function toggleImages() {
    setShowImages((prev) => {
      try {
        window.localStorage.setItem(SHOW_IMAGES_KEY, prev ? "0" : "1");
      } catch {
        // Nur Komfort: ohne Speicher gilt beim nächsten Öffnen wieder "an".
      }
      return !prev;
    });
  }
  // Ohne Bilder wird der Pool gar nicht erst geladen (leerer Pfad).
  const { resolve: resolveImage } = useImagePool(showImages ? imagePoolPath ?? "" : "", showImages ? storyPath : "", onImagePoolLoading);
  const thumbSrc = useCallback(
    (hash: string | null) => {
      const img = hash ? resolveImage(hash) : undefined;
      return img ? { src: convertFileSrc(img.thumb_path), hash: img.hash } : null;
    },
    [resolveImage],
  );
  const toThumb = useCallback(
    (image: { hashes: string[]; inherited: boolean } | null): Thumb | null => {
      if (!showImages || !image) return null;
      const srcs = image.hashes.map(thumbSrc).filter((src): src is ThumbImage => src !== null);
      return srcs.length > 0 ? { srcs, inherited: image.inherited } : null;
    },
    [showImages, thumbSrc],
  );
  const portraitOf = (characterId: string | undefined) =>
    showImages && characterId ? thumbSrc(coverOf(entityById.get(characterId))) : null;

  // `full_timeline` liefert eine eigene, abgeleitete Struktur (Events als
  // primäre Zeit-Knoten, Szenen darunter gruppiert) — die gibt es so nicht in
  // `story.entities`, deshalb bleibt das hier ein eigener Fetch.
  //
  // `timeline_issues` läuft bewusst als zweiter, unabhängiger Aufruf statt in
  // full_timeline eingebettet zu werden (siehe Graph::validate_timeline,
  // docs/devlog.md Problem A) — full_timeline hat drei weitere
  // Aufrufer (SceneContextRail, CharactersPage, CharacterPathTab), die keine
  // Rückgabeform-Änderung brauchen, um diese Warnung zu bekommen. Ein
  // fehlgeschlagener Issues-Aufruf blockiert die Timeline selbst nicht — sie
  // bleibt nutzbar, nur ohne die Warnzeile.
  const load = useCallback(() => {
    setError(null);
    invoke<TimelineItem[]>("full_timeline", { path: storyPath })
      .then(setItems)
      .catch((e) => setError(String(e)));
    invoke<TimelineIssue[]>("timeline_issues", { path: storyPath })
      .then(setIssues)
      .catch(() => setIssues([]));
  }, [storyPath]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, reloadSignal]);

  // Beim Mount die initiale (wiederhergestellte) Auswahl dem Chat-Kontext melden.
  useEffect(() => {
    if (selectedId) onFocusChange?.(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fokus-Request von außen konsumieren (z.B. "In Timeline anzeigen" von einer
  // Szene aus, siehe ScenesView). Wartet auf geladene `items`, weil erst dann
  // klar ist, ob die Ziel-ID ein Event, eine standalone-Szene oder eine unter
  // einem Event hängende Szene ist. Wählt nur aus (Ring-Highlight + Scroll-Ziel)
  // — öffnet bewusst KEINE Vorschau/Modal automatisch, das wäre beim reinen
  // Ansehen ungefragt aufdringlich (anders als ein expliziter Klick auf den
  // Szenen-Chip, der die Vorschau weiterhin öffnet, siehe SceneRow-onClick).
  useEffect(() => {
    if (!focusRequestId || items.length === 0) return;

    const standalone = items.find(
      (i): i is Extract<TimelineItem, { type: "standalone_scene" }> =>
        i.type === "standalone_scene" && i.id === focusRequestId
    );
    if (standalone) {
      setSelectedId(standalone.id);
      onFocusChange?.(standalone.id);
      setPendingScrollId(standalone.id);
      onConsumeFocusRequest?.();
      return;
    }

    const event = items.find(
      (i): i is Extract<TimelineItem, { type: "event" }> => i.type === "event" && i.id === focusRequestId
    );
    if (event) {
      setSelectedId(event.id);
      onFocusChange?.(event.id);
      setPendingScrollId(event.id);
      onConsumeFocusRequest?.();
      return;
    }

    const parentEvent = items.find(
      (i): i is Extract<TimelineItem, { type: "event" }> =>
        i.type === "event" && i.scenes.some((s) => s.id === focusRequestId)
    );
    const nestedScene = parentEvent?.scenes.find((s) => s.id === focusRequestId);
    if (parentEvent && nestedScene) {
      setSelectedId(parentEvent.id);
      onFocusChange?.(nestedScene.id);
      setPendingScrollId(parentEvent.id);
      onConsumeFocusRequest?.();
      return;
    }

    const bucket = items.find(
      (i): i is Extract<TimelineItem, { type: "unassigned_bucket" }> => i.type === "unassigned_bucket"
    );
    const bucketScene = bucket?.scenes.find((s) => s.id === focusRequestId);
    if (bucketScene) {
      setSelectedId(bucketScene.id);
      onFocusChange?.(bucketScene.id);
      setPendingScrollId(bucketScene.id);
      onConsumeFocusRequest?.();
      return;
    }

    // Keine passende Szene/kein passendes Event gefunden — Request trotzdem
    // konsumieren, damit er nicht als "hängender" Fokus-Request stehen bleibt.
    onConsumeFocusRequest?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequestId, items]);

  // Scrollt den Zielknoten eines Fokus-Requests in den sichtbaren Bereich,
  // sobald er (nach obigem Effect) im DOM steht.
  useEffect(() => {
    if (!pendingScrollId) return;
    const el = nodeRefs.current.get(pendingScrollId);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    setPendingScrollId(null);
  }, [pendingScrollId, items]);

  const eventItems: Extract<TimelineItem, { type: "event" }>[] = items.filter(
    (i): i is Extract<TimelineItem, { type: "event" }> => i.type === "event"
  );
  const standaloneItems: Extract<TimelineItem, { type: "standalone_scene" }>[] = items.filter(
    (i): i is Extract<TimelineItem, { type: "standalone_scene" }> => i.type === "standalone_scene"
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
      .map((s) => entityById.get(s.id))
      .filter((e): e is Entity => !!e && e.type === "scene");
  }

  // Für eine standalone-Szene: die eine Scene-Entität nachschlagen, damit
  // der Ort-/Charakter-Filter auch standalone-Szenen trifft.
  function scenesOfStandalone(item: Extract<TimelineItem, { type: "standalone_scene" }>): Entity[] {
    const e = entityById.get(item.id);
    return e && e.type === "scene" ? [e] : [];
  }

  // Alle Orte/Charaktere, die über eine Szene an einem Event ODER einer
  // standalone-Szene hängen (für die Filter-Chips).
  const locationIds = new Set<string>();
  const characterIds = new Set<string>();
  for (const item of eventItems) {
    for (const scene of scenesOfEvent(item)) {
      if (scene.location) locationIds.add(scene.location);
      for (const c of scene.characters ?? []) characterIds.add(c);
    }
  }
  for (const item of standaloneItems) {
    for (const scene of scenesOfStandalone(item)) {
      if (scene.location) locationIds.add(scene.location);
      for (const c of scene.characters ?? []) characterIds.add(c);
    }
  }
  const allLocations = Array.from(locationIds)
    .map((id) => entityById.get(id))
    .filter((e): e is Entity => !!e)
    .sort((a, b) => a.title.localeCompare(b.title));
  const allCharacters = Array.from(characterIds)
    .map((id) => entityById.get(id))
    .filter((e): e is Entity => !!e)
    .sort((a, b) => a.title.localeCompare(b.title));

  // Vereinheitlichte Knoten-Liste für die Achse: Events + standalone-Szenen.
  // Beide werden als Knoten auf der Timeline gerendert — Events als große
  // Knoten, standalone-Szenen als kleine. Die Filterung greift für beide.
  type AxisNode =
    | { kind: "event"; item: Extract<TimelineItem, { type: "event" }> }
    | { kind: "standalone"; item: Extract<TimelineItem, { type: "standalone_scene" }> };

  // WICHTIG: über `items` (die full_timeline()-Reihenfolge) iterieren, NICHT
  // über `eventItems` und `standaloneItems` getrennt nacheinander -- das
  // würde die beiden Container-Arrays einfach hintereinanderhängen und jede
  // standalone-Szene strukturell ans Ende ALLER Events zwingen, egal wo sie
  // in der echten, bereits korrekt berechneten Kette liegt (siehe
  // docs/devlog.md, Timeline-Dualismus -- das war die tatsächliche
  // Ursache von "Szenen landen immer hinter allen Events", nicht die
  // Fork-/Auto-Repoint-Bugs, die parallel dazu gefixt wurden).
  const visibleNodes: AxisNode[] = [];

  for (const item of items) {
    if (item.type === "event") {
      if (item.importance < minImportance) continue;
      if (activeCategories.size > 0 && !activeCategories.has(item.category)) continue;
      if (activeLocations.size === 0 && activeCharacters.size === 0) {
        visibleNodes.push({ kind: "event", item });
        continue;
      }
      const scenes = scenesOfEvent(item);
      if (activeLocations.size > 0 && !scenes.some((s) => s.location && activeLocations.has(s.location))) {
        continue;
      }
      if (
        activeCharacters.size > 0 &&
        !scenes.some((s) => (s.characters ?? []).some((c) => activeCharacters.has(c)))
      ) {
        continue;
      }
      visibleNodes.push({ kind: "event", item });
    } else if (item.type === "standalone_scene") {
      if (activeLocations.size === 0 && activeCharacters.size === 0) {
        visibleNodes.push({ kind: "standalone", item });
        continue;
      }
      const scenes = scenesOfStandalone(item);
      if (activeLocations.size > 0 && !scenes.some((s) => s.location && activeLocations.has(s.location))) {
        continue;
      }
      if (
        activeCharacters.size > 0 &&
        !scenes.some((s) => (s.characters ?? []).some((c) => activeCharacters.has(c)))
      ) {
        continue;
      }
      visibleNodes.push({ kind: "standalone", item });
    }
  }

  const unassigned =
    items.find(
      (i): i is Extract<TimelineItem, { type: "unassigned_bucket" }> =>
        i.type === "unassigned_bucket"
    ) ?? null;

  async function assignSceneToEvent(sceneId: string, eventId: string | null) {
    const scene = entityById.get(sceneId);
    if (!scene || scene.type !== "scene") return;
    const updated: Entity = {
      ...scene,
      event: eventId ?? undefined,
    };
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: updated,
        base: scene,
      });
      load();
      await onReload();
    } catch (e) {
      setError(String(e));
    }
  }

  // Alle Achsen-Knoten (Events + standalone-Szenen) in Timeline-Reihenfolge,
  // ungefiltert — Grundlage für "Einordnen nach…" einer unzugeordneten Szene.
  const axisOrder = items.filter(
    (i): i is Extract<TimelineItem, { type: "event" | "standalone_scene" }> =>
      i.type === "event" || i.type === "standalone_scene"
  );

  // Ordnet eine unzugeordnete Szene als eigenen Knoten direkt nach `nodeId`
  // auf der Achse ein. Hängt der bisherige Nachfolger-Knoten an `nodeId`
  // (direkt oder über eine Szene innerhalb des Events, z. B. "nach Lenas
  // Reise" = nach Event "Auftakt"), übernimmt die neue Szene genau diesen
  // Anker und der Nachfolger zeigt danach auf sie — beides in einer Batch,
  // damit nie zwei Knoten um denselben Platz konkurrieren.
  async function placeSceneAfter(sceneId: string, nodeId: string) {
    const scene = entityById.get(sceneId);
    if (!scene || scene.type !== "scene") return;
    const idx = axisOrder.findIndex((n) => n.id === nodeId);
    const next = idx >= 0 ? axisOrder[idx + 1] : undefined;
    const nextEntity = next ? entityById.get(next.id) : undefined;
    const nextAfter = nextEntity?.["timeline-after"] ?? "";
    const resolve = (id: string) => {
      const e = entityById.get(id);
      return e?.type === "scene" && e.event ? e.event : id;
    };
    const nextHangsOnNode = !!nextEntity && !!nextAfter && resolve(nextAfter) === nodeId;
    const updates: { entity: Entity }[] = [
      { entity: { ...scene, event: undefined, "timeline-after": nextHangsOnNode ? nextAfter : nodeId } },
    ];
    if (nextHangsOnNode && nextEntity) {
      updates.push({ entity: { ...nextEntity, "timeline-after": sceneId } });
    }
    setError(null);
    try {
      await invoke("update_entities_batch", { path: storyPath, updates: withBases(updates, entities) });
      load();
      await onReload();
      setSelectedId(sceneId);
      setPendingScrollId(sceneId);
    } catch (e) {
      setError(String(e));
    }
  }

  // Legt eine neue Szene an, die direkt einem Event zugeordnet wird (event:).
  // Wird vom "Szene anlegen"-Button auf einer Event-Card aufgerufen.
  async function createScene(sceneId: string, title: string, after: string, event: string) {
    setError(null);
    try {
      await invoke("create_scene", {
        path: storyPath,
        sceneId,
        story: storySlug,
        title,
        focus: "",
        location: "",
        characters: [],
        after,
        event,
      });
      setCreateSceneForEvent(null);
      load();
      await onReload();
    } catch (e) {
      setError(String(e));
    }
  }

  // Aufgelöste Detailfelder für die Szenen-Vorschau (Fokus/Ort/Anwesend als
  // Namen statt IDs).
  function sceneDetails(sceneId: string) {
    const scene = entityById.get(sceneId);
    return {
      focusName: scene?.focus ? entityById.get(scene.focus)?.title ?? null : null,
      locationName: scene?.location ? entityById.get(scene.location)?.title ?? null : null,
      characterNames: (scene?.characters ?? [])
        .map((id) => entityById.get(id)?.title)
        .filter((t): t is string => !!t),
    };
  }
  const scenePreviewDetails = scenePreview ? sceneDetails(scenePreview.id) : null;

  return (
    <div className="p-6 flex flex-col h-full">
      <div className="flex items-center gap-3 mb-3">
        <h1 className="text-xl font-bold tracking-tight">{t("nav.timeline")}</h1>
        <div className="flex-1" />
        <button
          onClick={toggleImages}
          aria-pressed={showImages}
          title={t(showImages ? "timeline.hideImages" : "timeline.showImages")}
          className={`text-xs border px-2 py-1 rounded inline-flex items-center gap-1 ${
            showImages
              ? "border-ink-muted bg-surface-1 text-ink"
              : "border-line-strong text-ink-secondary hover:border-ink-muted hover:text-ink"
          }`}
        >
          <ImageIcon size={12} />
          {t("nav.images")}
        </button>
        <button
          onClick={() => setModal({ kind: "new" })}
          className="text-xs border border-line-strong hover:border-ink-muted px-2 py-1 rounded inline-flex items-center gap-1 text-ink-secondary hover:text-ink"
        >
          <Plus size={12} />
          {t("entity.event")}
        </button>
      </div>

      {eventItems.length > 0 && (
        <div className="flex items-center gap-x-4 gap-y-2 flex-wrap mb-4">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-ink-muted">{t("timeline.importanceFilter")}</span>
            <div className="flex items-center gap-0.5">
              <button
                onClick={() => setMinImportance(1)}
                className={`text-[11px] px-2 py-1 rounded border transition-colors ${
                  minImportance === 1
                    ? "border-amber-500 bg-amber-500/20 text-filter-active-text"
                    : "border-line-strong text-ink-muted hover:border-ink-muted hover:text-ink-secondary"
                }`}
              >
                {t("timeline.all")}
              </button>
              {[2, 3, 4, 5].map((level) => (
                <button
                  key={level}
                  onClick={() => setMinImportance(level)}
                  title={t("timeline.importanceAtLeast", { level })}
                  className={`text-[11px] px-2 py-1 rounded border transition-colors ${
                    minImportance === level
                      ? "border-amber-500 bg-amber-500/20 text-filter-active-text"
                      : "border-line-strong text-ink-muted hover:border-ink-muted hover:text-ink-secondary"
                  }`}
                >
                  ≥{level}
                </button>
              ))}
            </div>
          </div>
          <FilterDropdown
            label={t("timeline.category")}
            options={allCategories.map((c) => ({ value: c, label: c }))}
            active={activeCategories}
            onToggle={(v) => toggleInSet(setActiveCategories, v)}
            onReset={() => setActiveCategories(new Set())}
            colorFor={categoryColor}
          />
          <FilterDropdown
            label={t("entity.location")}
            options={allLocations.map((l) => ({ value: l.id, label: l.title }))}
            active={activeLocations}
            onToggle={(v) => toggleInSet(setActiveLocations, v)}
            onReset={() => setActiveLocations(new Set())}
          />
          <FilterDropdown
            label={t("entity.character")}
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

      {issues.length > 0 && (
        <TimelineIssuesBanner
          issues={issues}
          open={issuesOpen}
          onToggleOpen={() => setIssuesOpen((o) => !o)}
          entityById={entityById}
          onJumpTo={(id) => setPendingScrollId(id)}
        />
      )}

      {eventItems.length === 0 && !unassigned && (
        <p className="text-ink-muted text-sm">{t("timeline.empty")}</p>
      )}

      {/* Vertikale Timeline */}
      {eventItems.length > 0 && visibleNodes.length === 0 && (
        <p className="text-ink-muted text-sm">
          {t("timeline.noMatches")}
        </p>
      )}
      {visibleNodes.length > 0 && (
        <div className="flex-1 overflow-auto min-h-0">
          <div className="relative max-w-3xl mx-auto py-4">
            {/* Vertikale Achsenlinie */}
            <div className="absolute left-1/2 top-0 bottom-0 w-0.5 bg-line-strong -translate-x-1/2" />

            {visibleNodes.flatMap((node, index) => {
              const isFirst = index === 0;
              const isLast = index === visibleNodes.length - 1;
              const aboveId = node.item.id;
              const aboveTitle = node.item.title;

              // --- Standalone-Szene: Szenen-Info links, rechte Spur leer ---
              if (node.kind === "standalone") {
                const item = node.item;
                const isSelected = item.id === selectedId;
                const stage = statusStage(item.status);
                const scene = entityById.get(item.id);
                const focusName = scene?.focus ? entityById.get(scene.focus)?.title ?? null : null;
                return [
                  <div
                    key={item.id}
                    ref={(el) => {
                      if (el) nodeRefs.current.set(item.id, el);
                      else nodeRefs.current.delete(item.id);
                    }}
                    className="relative flex items-stretch min-h-[60px]"
                  >
                    {/* Linke Spur: Szenen-Info */}
                    <div className="flex-1 pr-6 flex flex-col justify-center items-end gap-1.5">
                      <SceneRow
                        title={item.title || item.id}
                        focusName={focusName}
                        focusColorClass={scene?.focus ? characterColors.get(scene.focus) ?? "" : ""}
                        portrait={portraitOf(scene?.focus)}
                        statusKey={stage.key}
                        statusLabel={t(`status.${stage.key || "new"}`)}
                        statusBadgeClass={stage.badgeClass}
                        isSelected={isSelected}
                        onClick={() => {
                          setSelectedId(item.id);
                          onFocusChange?.(item.id);
                          setScenePreview({ id: item.id, title: item.title, date: item.date });
                        }}
                      />
                    </div>

                    {/* Mittelachse — durchgehende Linie, Knoten fest in der Mitte */}
                    <div className="relative w-24 shrink-0 flex items-center justify-center">
                      {!isFirst && !isLast && (
                        <div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-0.5 bg-line-strong" />
                      )}
                      {isFirst && !isLast && (
                        <div className="absolute top-1/2 bottom-0 left-1/2 -translate-x-1/2 w-0.5 bg-line-strong" />
                      )}
                      {!isFirst && isLast && (
                        <div className="absolute top-0 bottom-1/2 left-1/2 -translate-x-1/2 w-0.5 bg-line-strong" />
                      )}
                      <div className="relative z-10 flex items-center justify-center">
                        <button
                          onClick={() => {
                            setSelectedId(item.id);
                            onFocusChange?.(item.id);
                            setScenePreview({ id: item.id, title: item.title, date: item.date });
                          }}
                          className={`relative w-6 h-6 rounded-full border-2 flex items-center justify-center transition-colors ${
                            isSelected
                              ? "border-sky-400 bg-sky-500 text-zinc-900"
                              : "border-sky-500/60 bg-surface-1 text-sky-400 hover:bg-surface-2"
                          }`}
                          title={item.title}
                        >
                          <BookOpen size={10} />
                        </button>
                        {item.date && (
                          <span className="absolute bottom-full mb-1 text-[10px] text-ink-secondary font-medium tabular-nums whitespace-nowrap bg-surface-0 px-1 rounded">
                            {item.date}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Rechte Spur: leer (kein Event) */}
                    <div className="flex-1 pl-6" />
                  </div>,
                  !isLast && (
                    <div key={`insert-${index}`} className="relative flex justify-center min-h-[28px] group">
                      <div className="w-24 shrink-0 flex justify-center items-center cursor-pointer py-1"
                           onClick={() => setModal({ kind: "new", after: aboveId })}
                           title={t("timeline.insertEvent", { title: aboveTitle })}
                      >
                        <div className="w-5 h-5 rounded-full border border-amber-500/60 bg-surface-1 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                          <Plus size={10} className="text-amber-400" />
                        </div>
                      </div>
                    </div>
                  ),
                ];
              }

              // --- Event: Szenen links, Event-Info rechts ---
              const item = node.item;
              const isSelected = item.id === selectedId;
              const nodeSize = NODE_SIZE[item.importance] ?? NODE_SIZE[3];
              const iconSize = ICON_SIZE[item.importance] ?? ICON_SIZE[3];

              return [
                <div
                  key={item.id}
                  ref={(el) => {
                    if (el) nodeRefs.current.set(item.id, el);
                    else nodeRefs.current.delete(item.id);
                  }}
                  className="relative flex items-stretch min-h-[80px]"
                >
                  {/* Linke Spur: ALLE Szenen unter diesem Event, gestapelt */}
                  <div className="flex-1 pr-6 flex flex-col justify-center items-end gap-1.5">
                    {item.scenes.map((scene) => {
                        const fullScene = entityById.get(scene.id);
                        const focusName = fullScene?.focus
                          ? entityById.get(fullScene.focus)?.title ?? null
                          : null;
                        const stage = statusStage(fullScene?.status ?? "");
                        return (
                          <SceneRow
                            key={scene.id}
                            title={scene.title || scene.id}
                            focusName={focusName}
                            focusColorClass={fullScene?.focus ? characterColors.get(fullScene.focus) ?? "" : ""}
                            portrait={portraitOf(fullScene?.focus)}
                            statusKey={stage.key}
                            statusLabel={t(`status.${stage.key || "new"}`)}
                            statusBadgeClass={stage.badgeClass}
                            isSelected={false}
                            onClick={() => setScenePreview(scene)}
                          />
                        );
                      })}
                  </div>

                  {/* Mittelachse — durchgehende Linie, Knoten fest in der Mitte */}
                  <div className="relative w-24 shrink-0 flex items-center justify-center">
                    {!isFirst && !isLast && (
                      <div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-0.5 bg-line-strong" />
                    )}
                    {isFirst && !isLast && (
                      <div className="absolute top-1/2 bottom-0 left-1/2 -translate-x-1/2 w-0.5 bg-line-strong" />
                    )}
                    {!isFirst && isLast && (
                      <div className="absolute top-0 bottom-1/2 left-1/2 -translate-x-1/2 w-0.5 bg-line-strong" />
                    )}
                    <div className="relative z-10 flex items-center justify-center">
                      <button
                        onClick={() => {
                          setSelectedId(item.id);
                          onFocusChange?.(item.id);
                          setEventPreview(item);
                        }}
                        className={`relative ${nodeSize} rounded-full border-2 flex items-center justify-center transition-colors ${
                          isSelected
                            ? "border-amber-400 bg-amber-500 text-zinc-900"
                            : "border-amber-500 bg-surface-1 text-amber-500 hover:bg-surface-2"
                        }`}
                        title={t("timeline.eventNodeTitle", { title: item.title, level: item.importance })}
                      >
                        <CalendarClock size={iconSize} />
                      </button>
                      {item.date && (
                        <span className="absolute bottom-full mb-1 text-[10px] text-ink-secondary font-medium tabular-nums whitespace-nowrap bg-surface-0 px-1 rounded">
                          {item.date}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Rechte Spur: Event-Info (keine Szenen mehr) */}
                  <div className="flex-1 pl-6 flex flex-col justify-center gap-1.5">
                    {/* Eigentlich eine Karte mit Klick-Ziel, aber KEIN <button>
                        mehr — sie enthält selbst zwei echte <button>s (Szene
                        anlegen/Event bearbeiten unten), und ein <button> im
                        <button> ist ungültiges DOM (React-Warnung
                        validateDOMNesting). div + role/tabIndex + Enter/Space-
                        Handler hält dieselbe Tastatur-Bedienbarkeit. */}
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedId(item.id);
                        onFocusChange?.(item.id);
                        setEventPreview(item);
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter" && e.key !== " ") return;
                        e.preventDefault();
                        setSelectedId(item.id);
                        onFocusChange?.(item.id);
                        setEventPreview(item);
                      }}
                      className={`text-left inline-flex items-center gap-3 border rounded-md px-3 py-2 transition-colors group relative cursor-pointer ${
                        isSelected
                          ? "border-amber-500/60 bg-surface-1"
                          : "border-line bg-surface-0 hover:border-ink-muted"
                      }`}
                    >
                      <EventThumb thumb={toThumb(eventImage(entityById.get(item.id), item.scenes.map((sc) => sc.id), entityById))} />
                      <span className="flex flex-col min-w-0">
                      <span className="text-[10px] uppercase tracking-wide text-ink-muted">
                        {t("entity.event")}
                      </span>
                      <span className="text-sm font-medium text-ink">
                        {item.title}
                      </span>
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
                      {item.scenes.length === 0 && (
                        <span className="text-[10px] text-ink-faint mt-1 italic">
                          {t("timeline.noScenes")}
                        </span>
                      )}
                      </span>
                      <span className="absolute top-2 right-2 flex items-center gap-1 text-ink-faint opacity-0 group-hover:opacity-100">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setCreateSceneForEvent(item.id);
                          }}
                          className="p-0.5 hover:text-sky-300"
                          title={t("timeline.addSceneToEvent", { title: item.title })}
                        >
                          <BookPlus size={12} />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setEventPreview(item);
                          }}
                          className="p-0.5 hover:text-ink"
                          title={t("event.edit")}
                        >
                          <Pencil size={10} />
                        </button>
                      </span>
                    </div>
                  </div>
                </div>,
                !isLast && (
                  <div key={`insert-${index}`} className="relative flex justify-center min-h-[28px] group">
                    <div className="w-24 shrink-0 flex justify-center items-center cursor-pointer py-1"
                         onClick={() => setModal({ kind: "new", after: aboveId })}
                         title={t("timeline.insertEvent", { title: aboveTitle })}
                    >
                      <div className="w-5 h-5 rounded-full border border-amber-500/60 bg-surface-1 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                        <Plus size={10} className="text-amber-400" />
                      </div>
                    </div>
                  </div>
                ),
              ];
            })}
          </div>

          {/* Unzugeordnete Szenen */}
          {unassigned && unassigned.scenes.length > 0 && (
            <div className="mt-8 border-t border-line pt-4 max-w-3xl mx-auto">
              <div className="flex items-center gap-2 mb-3">
                <AlertCircle size={14} className="text-ink-muted" />
                <span className="text-xs font-medium text-ink-secondary uppercase tracking-wide">
                  {t("timeline.unassignedScenes")}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {unassigned.scenes.map((scene) => (
                  <div
                    key={scene.id}
                    ref={(el) => {
                      if (el) nodeRefs.current.set(scene.id, el);
                      else nodeRefs.current.delete(scene.id);
                    }}
                    className={`flex items-center gap-2 border rounded px-2 py-1.5 bg-surface-0 ${
                      scene.id === selectedId ? "border-sky-500/60 bg-surface-1" : "border-dashed border-line-strong"
                    }`}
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
                      placeholder={t("timeline.assignToEvent")}
                      showEmptyOption={false}
                      className="w-32"
                    />
                    <Dropdown
                      value=""
                      options={axisOrder.map((opt) => ({
                        value: opt.id,
                        label: opt.title || opt.id,
                        icon:
                          opt.type === "event" ? (
                            <div className="w-2 h-2 rounded-full bg-amber-500" />
                          ) : (
                            <div className="w-2 h-2 rounded-full bg-sky-500" />
                          ),
                        colorClass: "text-ink-secondary",
                      }))}
                      onChange={(id) => placeSceneAfter(scene.id, id)}
                      placeholder={t("timeline.placeAfter")}
                      showEmptyOption={false}
                      className="w-40"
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
      {visibleNodes.length === 0 && unassigned && unassigned.scenes.length > 0 && (
        <div className="flex-1 overflow-auto">
          <div className="flex items-center gap-2 mb-3">
            <AlertCircle size={14} className="text-ink-muted" />
            <span className="text-xs font-medium text-ink-secondary uppercase tracking-wide">
              {t("timeline.unassignedScenes")}
            </span>
          </div>
          {eventItems.length === 0 && (
            <p className="text-ink-muted text-sm mb-3">
              {t("timeline.createEventFirst")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {unassigned.scenes.map((scene) => (
              <div
                key={scene.id}
                ref={(el) => {
                  if (el) nodeRefs.current.set(scene.id, el);
                  else nodeRefs.current.delete(scene.id);
                }}
                className={`flex items-center gap-2 border rounded px-2 py-1.5 bg-surface-0 ${
                  scene.id === selectedId ? "border-sky-500/60 bg-surface-1" : "border-dashed border-line-strong"
                }`}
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
            setModal({ kind: "edit", item: eventPreview });
            setEventPreview(null);
          }}
        />
      )}

      {scenePreview && scenePreviewDetails && (
        <ScenePreview
          scene={scenePreview}
          {...scenePreviewDetails}
          summary={sceneSummary(bodies[scenePreview.id] ?? "").trim()}
          writingTarget={sceneWritingTarget(entities, scenePreview.id)}
          onWrite={onOpenEditor ? (entityKey) => { onOpenEditor(entityKey); setScenePreview(null); } : undefined}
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
          items={items}
          scenes={entities.filter((e) => e.type === "scene")}
          editing={modal.kind === "edit" ? modal.item : null}
          initialAfter={modal.kind === "new" ? modal.after : undefined}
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

      {createSceneForEvent && (
        <CreateSceneModal
          onCancel={() => setCreateSceneForEvent(null)}
          onCreate={createScene}
          existingIds={entities.filter((e) => e.type === "scene").map((s) => s.id)}
          events={entities.filter((e) => e.type === "event")}
          scenes={entities.filter((e) => e.type === "scene")}
          initialEvent={createSceneForEvent}
        />
      )}
    </div>
  );
}

// Zeigt an, wo full_timeline() heute schweigend eine Entscheidung trifft, die
// eigentlich dem Nutzer gehört (siehe Graph::validate_timeline,
// docs/devlog.md Problem A). Zwei Schweregrade: Fork/Dangling sind
// aktiv gefährlich (können die angezeigte Reihenfolge tatsächlich verfälschen)
// und treiben Titel + Aufklapp-Standard; Ineffective ist harmlose, aber
// irreführende Altlast (das Feld sieht wirksam aus, ist es aber nicht) und
// wird separat, ruhiger gruppiert.
function TimelineIssuesBanner({
  issues,
  open,
  onToggleOpen,
  entityById,
  onJumpTo,
}: {
  issues: TimelineIssue[];
  open: boolean;
  onToggleOpen: () => void;
  entityById: Map<string, Entity>;
  onJumpTo: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const titleOf = (id: string) => entityById.get(id)?.title ?? id;
  const severe = issues.filter((i) => i.kind !== "ineffective_predecessor");
  const minor = issues.filter((i) => i.kind === "ineffective_predecessor");

  function describe(issue: TimelineIssue): string {
    if (issue.kind === "fork") {
      const others = new Intl.ListFormat(locale).format((issue.conflicts_with ?? []).map(titleOf));
      return t("timelineIssues.fork", { predecessor: titleOf(issue.predecessor_id), others });
    }
    if (issue.kind === "dangling_predecessor") {
      return t("timelineIssues.missing", { predecessor: issue.predecessor_id });
    }
    return t("timelineIssues.ignored", { predecessor: titleOf(issue.predecessor_id) });
  }

  return (
    <div className="mb-4 border border-amber-900/50 bg-amber-950/20 rounded overflow-hidden">
      <button
        onClick={onToggleOpen}
        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-amber-300 hover:bg-amber-950/30 text-left"
      >
        {open ? <ChevronDown size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />}
        <AlertTriangle size={14} className="shrink-0" />
        <span className="flex-1">
          {severe.length > 0 && t("timelineIssues.ambiguous", { count: severe.length, formatted: severe.length.toLocaleString(locale) })}
          {severe.length > 0 && minor.length > 0 && " + "}
          {minor.length > 0 && t("timelineIssues.ineffective", { count: minor.length, formatted: minor.length.toLocaleString(locale) })}
        </span>
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-3 text-xs">
          {severe.length > 0 && (
            <div className="space-y-1.5">
              {severe.map((issue, i) => (
                <div key={`${issue.node_id}-${i}`} className="flex items-start gap-1.5">
                  <AlertTriangle size={11} className="text-amber-400 shrink-0 mt-0.5" />
                  <span className="flex-1 text-ink-secondary">
                    <button onClick={() => onJumpTo(issue.node_id)} className="text-amber-300 hover:underline font-medium">
                      {titleOf(issue.node_id)}
                    </button>{" "}
                    {describe(issue)}
                  </span>
                </div>
              ))}
            </div>
          )}
          {minor.length > 0 && (
            <div className="space-y-1.5 pt-1.5 border-t border-amber-900/30">
              {minor.map((issue, i) => (
                <div key={`${issue.node_id}-${i}`} className="flex items-start gap-1.5">
                  <Info size={11} className="text-ink-faint shrink-0 mt-0.5" />
                  <span className="flex-1 text-ink-muted">
                    <button onClick={() => onJumpTo(issue.node_id)} className="text-ink-secondary hover:underline font-medium">
                      {titleOf(issue.node_id)}
                    </button>
                    : {describe(issue)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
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
  const { t } = useTranslation();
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
      : t("timeline.filterCount", { label, count: active.size });

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`text-[11px] pl-2 pr-1.5 py-1 rounded border inline-flex items-center gap-1 max-w-[170px] transition-colors ${
          active.size > 0
            ? "border-amber-500 bg-amber-500/20 text-filter-active-text"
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
              placeholder={t("timeline.searchFilter", { label })}
              className="w-full bg-surface-0 border-b border-line px-2 py-1.5 text-xs text-ink placeholder:text-ink-faint outline-none"
            />
          )}
          <div className="max-h-56 overflow-auto py-1">
            <button
              type="button"
              onClick={onReset}
              className={`w-full text-left px-2 py-1.5 text-xs rounded transition-colors ${
                active.size === 0 ? "text-filter-active-text bg-amber-500/10" : "text-ink-secondary hover:bg-surface-2"
              }`}
            >
              {t("timeline.all")}
            </button>
            {filtered.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-ink-faint">{t("search.empty")}</p>
            ) : (
              filtered.map((opt) => {
                const isActive = active.has(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onToggle(opt.value)}
                    className={`w-full text-left px-2 py-1.5 text-xs rounded truncate transition-colors ${
                      isActive ? colorFor?.(opt.value) ?? "text-filter-active-text bg-amber-500/10" : "text-ink-secondary hover:bg-surface-2"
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

// Eine Szenen-Zeile auf der linken Spur: POV-Chip (Fokus-Charakter) + Titel +
// Status-Dot. Klick öffnet die leichte Szenen-Vorschau. Der POV-Chip macht
// sofort sichtbar, welche Perspektive die Szene hat — das ist der Haupt-
// unterschied zum alten SceneChip, der nur Titel + Context zeigte.
// Vorschaubild auf der Event-Karte. Eigenes Bild: ein Bild. Geerbt (Bilder der
// Szenen bzw. ihrer Orte): kleine Collage in voller Farbe — dass sie nicht das
// Event selbst zeigt, verrät die gestrichelte Kante, nicht ein Abdunkeln.
function EventThumb({ thumb }: { thumb: Thumb | null }) {
  const { t } = useTranslation();
  if (!thumb) return null;
  if (!thumb.inherited) {
    return <FramedImage hash={thumb.srcs[0].hash} src={thumb.srcs[0].src} loading="lazy" className="shrink-0 w-16 h-11 rounded object-cover" />;
  }
  return (
    <span
      title={t("timeline.inheritedImages")}
      className="shrink-0 w-16 h-11 rounded overflow-hidden flex gap-px outline outline-1 outline-dashed outline-offset-2 outline-line-strong"
    >
      {thumb.srcs.map((image) => (
        <FramedImage key={image.src} hash={image.hash} src={image.src} loading="lazy" className="flex-1 min-w-0 h-full object-cover" />
      ))}
    </span>
  );
}

function SceneRow({
  title,
  focusName,
  focusColorClass,
  portrait,
  statusKey,
  statusLabel,
  statusBadgeClass,
  isSelected,
  onClick,
}: {
  title: string;
  focusName: string | null;
  focusColorClass: string;
  // Porträt der Fokusfigur (Thumbnail-URL) — vor dem Farb-Chip, mit einem
  // Rand in der Figurenfarbe, damit das Farbmuster der Timeline erhalten bleibt.
  portrait?: ThumbImage | null;
  statusKey: string;
  statusLabel: string;
  statusBadgeClass: string;
  isSelected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={`flex items-center gap-1.5 border rounded px-2 py-1 max-w-[280px] text-left transition-colors ${
        isSelected
          ? "border-sky-500/60 bg-surface-1"
          : "border-line-emphasis bg-surface-1/80 hover:border-ink-muted"
      }`}
    >
      {/* POV-Chip: Fokus-Charakter als kompakter farbiger Chip */}
      {focusName ? (
        <>
          {portrait && (
            // Der getönte Hintergrund der Figurenfarbe bildet den Rand ums Porträt.
            <span className={`shrink-0 rounded-full p-0.5 ${focusColorClass}`}>
              <FramedImage hash={portrait.hash} src={portrait.src} loading="lazy" zoomed className="w-8 h-8 rounded-full" />
            </span>
          )}
          <span className={`shrink-0 text-[9px] font-medium uppercase tracking-wide rounded px-1.5 py-0.5 ${focusColorClass}`}>
            {focusName}
          </span>
        </>
      ) : (
        <span className="shrink-0 text-[9px] text-ink-faint uppercase tracking-wide">
          —
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="text-[11px] text-ink-secondary truncate">{title}</div>
      </div>
      {/* Status-Dot */}
      {statusKey !== "" && (
        <span
          className={`shrink-0 w-2 h-2 rounded-full border ${statusBadgeClass}`}
          title={statusLabel}
        />
      )}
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
  const { t } = useTranslation();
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
          <span className="text-[10px] uppercase tracking-wide text-ink-muted">{t("entity.event")}</span>
          <button onClick={onClose} className="text-ink-muted hover:text-ink" title={t("app.close")}>
            <X size={16} />
          </button>
        </div>
        <div className="p-4 space-y-2">
          <h2 className="text-base font-semibold text-ink">{item.title}</h2>
          <div className="flex items-center gap-2 flex-wrap text-xs text-ink-muted">
            {item.date && <span>{item.date}</span>}
            <span>{t("timeline.importanceScore", { level: item.importance })}</span>
            {item.category && (
              <span className={`border rounded px-1.5 py-0.5 ${categoryColor(item.category)}`}>
                {item.category}
              </span>
            )}
            {(() => {
              const stage = statusStage(item.status);
              return stage.key !== "" ? (
                <span className={`rounded-full border px-1.5 py-0.5 ${stage.badgeClass}`}>
                  {t(`status.${stage.key || "new"}`)}
                </span>
              ) : null;
            })()}
          </div>
          {item.description ? (
            <p className="text-sm text-ink-secondary whitespace-pre-wrap leading-relaxed">
              {item.description}
            </p>
          ) : (
            <p className="text-sm text-ink-faint">{t("story.noDescription")}</p>
          )}
        </div>
        <div className="flex justify-end gap-2 px-4 py-3 border-t border-line">
          <button
            onClick={onEdit}
            className="text-xs bg-zinc-200 hover:bg-white text-zinc-900 px-3 py-1.5 rounded font-medium inline-flex items-center gap-1.5"
          >
            <Pencil size={12} />
            {t("markdownEditor.edit")}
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
  summary,
  focusName,
  locationName,
  characterNames,
  writingTarget,
  onWrite,
  onClose,
  onOpen,
}: {
  scene: { id: string; title: string; date: string };
  summary: string;
  focusName: string | null;
  locationName: string | null;
  characterNames: string[];
  writingTarget: ReturnType<typeof sceneWritingTarget>;
  onWrite?: (entityKey: string) => void;
  onClose: () => void;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  useEscapeKey(onClose);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={onClose}
    >
      <div
        className="w-[380px] max-w-[90vw] max-h-[90vh] flex flex-col border border-line-strong bg-surface-1 rounded-lg shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between shrink-0 px-4 py-3 border-b border-line">
          <span className="text-[10px] uppercase tracking-wide text-ink-muted">{t("entity.scene")}</span>
          <button onClick={onClose} className="text-ink-muted hover:text-ink" title={t("app.close")}>
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto p-4 space-y-2 text-sm">
          <h2 className="text-base font-semibold text-ink">{scene.title || scene.id}</h2>
          {scene.date && <div className="text-xs text-ink-muted">{scene.date}</div>}
          {focusName && (
            <div className="flex items-center gap-2 text-ink-secondary">
              <Star size={13} className="text-amber-400 shrink-0" />
              <span className="text-ink-muted w-16 shrink-0">{t("editor.focus")}</span>
              {focusName}
            </div>
          )}
          {locationName && (
            <div className="flex items-center gap-2 text-ink-secondary">
              <MapPin size={13} className="text-ink-muted shrink-0" />
              <span className="text-ink-muted w-16 shrink-0">{t("entity.location")}</span>
              {locationName}
            </div>
          )}
          {characterNames.length > 0 && (
            <div className="flex items-center gap-2 text-ink-secondary">
              <Users size={13} className="text-ink-muted shrink-0" />
              <span className="text-ink-muted w-16 shrink-0">{t("sceneContext.present")}</span>
              {characterNames.join(", ")}
            </div>
          )}
          {summary && (
            <section className="space-y-1 break-words text-ink-secondary">
              <h3 className="text-xs font-semibold text-ink-muted">{t("sceneContext.summaryHeading")}</h3>
              {renderMarkdown(summary)}
            </section>
          )}
          {!summary && !focusName && !locationName && characterNames.length === 0 && (
            <p className="text-ink-faint">{t("timeline.noSceneDetails")}</p>
          )}
        </div>
        {!writingTarget && onWrite && <p className="shrink-0 px-4 pb-3 text-xs text-ink-muted">{t("timeline.ambiguousScene")}</p>}
        <div className="flex shrink-0 justify-end gap-2 px-4 py-3 border-t border-line">
          <button
            onClick={onOpen}
            className="text-xs border border-line-strong text-ink-secondary hover:text-ink px-3 py-1.5 rounded font-medium inline-flex items-center gap-1.5"
          >
            <ExternalLink size={12} />
            {t("timeline.sceneDetails")}
          </button>
          {writingTarget && onWrite && <button onClick={() => onWrite(writingTarget.entityKey)} title={t("timeline.writeScene")} className="text-xs bg-ink text-surface-0 px-3 py-1.5 rounded font-medium inline-flex items-center gap-1.5 hover:opacity-90"><Pencil size={12} /> {t("nav.editor")}</button>}
        </div>
      </div>
    </div>
  );
}
