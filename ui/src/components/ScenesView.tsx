import { useTranslation } from "react-i18next";
/** ScenesView — Master-Detail für Szenen (einheitliches Editier-Konzept).
 *
 *  Editing-Regeln:
 *  - Szene-Metadaten: Lesend bis "Bearbeiten" gedrückt wird, dann Speichern/Abbrechen.
 *  - Versions-Body: Lesend bis "Version bearbeiten" gedrückt wird, dann Markdown-Editor.
 *  - Kein permanenter Inline-Beat-Editor mehr; Beats sind Teil des Markdown-Bodys.
 *  - Szene anlegen/löschen in der linken Liste.
 *  - Events koppeln über `event:` und `timeline-after:` in den Metadaten.
 *
 *  Layout folgt demselben Muster wie Characters/Locations/Concepts:
 *  Cover/Galerie-Streifen neben Titel+Aktionen, Metadaten darunter, Beschreibung
 *  als gerenderte Markdown-Karte, Verknüpfungen als klickbare Chips.
 */

import { useEffect, useMemo, useState } from "react";
import { invoke } from "../runtime/tauri";
import {
  BookOpen,
  MapPin,
  Users,
  GitBranch,
  Star,
  Plus,
  Trash2,
  X,
  Edit3,
  ExternalLink,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  StickyNote,
  type LucideIcon,
} from "lucide-react";
import type { Entity, TimelineItem } from "../types";
import ImagesSection from "./ImagesSection";
import EntityListColumn from "./shared/EntityListColumn";
import SceneFilter, { EMPTY_SCENE_FILTER, type SceneFilterState } from "./SceneFilter";
import EntityDetailHeader from "./shared/EntityDetailHeader";
import InlineField from "./shared/InlineField";
import EntityPickerField from "./shared/EntityPickerField";
import MultiEntityPickerField from "./shared/MultiEntityPickerField";
import RelationRow from "./shared/RelationRow";
import ConfirmDeleteInline from "./shared/ConfirmDeleteInline";
import Dropdown from "./Dropdown";
import InlineNotesCard from "./shared/InlineNotesCard";
import { renderMarkdown } from "../lib/markdown";
import { STATUS_DROPDOWN_OPTIONS, statusStage } from "../lib/statusMeta";
import { extractBeats, extractProse } from "../lib/sceneVersion";
import { flattenTimeline } from "../lib/characterPath";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { slugify } from "../lib/slugify";
import { usePublishSidePanelTabs, type SidePanelTab } from "../lib/sidePanel";

interface Props {
  entities: Entity[];
  bodies: Record<string, string>;
  revisions: Record<string, string>;
  storyPath: string;
  storySlug: string;
  imagePoolPath: string;
  onPickImagePool: () => Promise<void>;
  onImagePoolLoading: (msg: string | null) => void;
  onReload: () => Promise<void>;
  onFocusChange?: (id: string | null) => void;
  onNavigateToEntity?: (view: string, id: string) => void;
  onOpenEditor?: (id: string) => void;
  // Cross-View-Deep-Link: von einer anderen Sicht verlinkte Szene, die beim
  // Wechsel hierher sofort ausgewählt werden soll (z.B. von der Orte-Detailseite).
  focusRequestId?: string | null;
  onConsumeFocusRequest?: () => void;
  // Zuletzt gewählte Szene dieser Sicht (von App.tsx über onFocusChange
  // gemerkt), greift beim Mount nur, wenn kein focusRequestId ansteht.
  initialSelectedId?: string | null;
}

export default function ScenesView({
  entities,
  bodies,
  revisions,
  storyPath,
  storySlug,
  imagePoolPath,
  onPickImagePool,
  onImagePoolLoading,
  onReload,
  onFocusChange,
  onNavigateToEntity,
  onOpenEditor,
  focusRequestId,
  onConsumeFocusRequest,
  initialSelectedId,
}: Props) {
  const { t } = useTranslation();
  const scenes = entities.filter((e) => e.type === "scene");
  const versions = entities.filter((e) => e.type === "scene-version");
  const characters = entities.filter((e) => e.type === "character");
  const locations = entities.filter((e) => e.type === "location");
  const events = entities.filter((e) => e.type === "event");
  const chapters = entities.filter((e) => e.type === "chapter");

  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (focusRequestId && scenes.some((s) => s.id === focusRequestId)) return focusRequestId;
    if (initialSelectedId && scenes.some((s) => s.id === initialSelectedId)) return initialSelectedId;
    return scenes[0]?.id ?? null;
  });
  const [activeVersion, setActiveVersion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Beim Mount die initiale Auswahl dem Chat-Kontext melden.
  useEffect(() => {
    if (selectedId) onFocusChange?.(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Deckt den Fall ab, dass ScenesView schon gemountet ist und ein neuer
  // Deep-Link eintrifft (der useState-Initializer greift nur beim Mount).
  useEffect(() => {
    if (focusRequestId && scenes.some((s) => s.id === focusRequestId)) {
      setSelectedId(focusRequestId);
      onFocusChange?.(focusRequestId);
      onConsumeFocusRequest?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequestId]);

  // Modals / Edit-States
  const [createSceneOpen, setCreateSceneOpen] = useState(false);
  const [createVersionOpen, setCreateVersionOpen] = useState(false);
  const [editingScene, setEditingScene] = useState(false);
  const [savingScene, setSavingScene] = useState(false);
  const [sceneDrafts, setSceneDrafts] = useState<Partial<Entity>>({});
  const [confirmDeleteScene, setConfirmDeleteScene] = useState(false);
  const [confirmDeleteVersion, setConfirmDeleteVersion] = useState(false);

  // Szenen-Listen-Filter (Status/Kapitel/POV). Leere Sets = kein Filter.
  const [sceneFilter, setSceneFilter] = useState<SceneFilterState>(EMPTY_SCENE_FILTER);

  const selected = scenes.find((s) => s.id === selectedId) ?? null;

  // "Vorherige/Nächste Szene"-Sprung (chronologisch UND kapitelweise) — löst
  // einen konkreten Alltagsfall, den Filter/Suche nicht abdecken können: "ich
  // arbeite an Szene X, will die davor bearbeiten" braucht keinen Suchbegriff,
  // sondern eine reine Positionsangabe. Chronologie kommt aus `full_timeline`
  // (dieselbe Quelle wie Timeline/Pfad-Tab, keine zweite Sortierlogik, siehe
  // docs/devlog.md) statt aus der rohen `entities`-Reihenfolge, die
  // keine verlässliche Ordnung hat. `entities` steht bewusst in der
  // Abhängigkeitsliste, obwohl der Effekt selbst nichts daraus liest — sonst
  // bliebe `timeline` nach einem Reload stehen (derselbe Fehler wie eben erst
  // in CharactersPage/SceneContextRail behoben).
  const [timeline, setTimeline] = useState<TimelineItem[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    invoke<TimelineItem[]>("full_timeline", { path: storyPath })
      .then((items) => {
        if (!cancelled) setTimeline(items);
      })
      .catch(() => {
        if (!cancelled) setTimeline(null);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storyPath, entities]);

  const chronoOrder = useMemo(() => (timeline ? flattenTimeline(timeline) : []), [timeline]);
  const chronoIndex = selected ? chronoOrder.indexOf(selected.id) : -1;
  const prevChronoId = chronoIndex > 0 ? chronoOrder[chronoIndex - 1] : null;
  const nextChronoId =
    chronoIndex >= 0 && chronoIndex < chronoOrder.length - 1 ? chronoOrder[chronoIndex + 1] : null;

  const currentChapter = selected?.chapter ? chapters.find((c) => c.id === selected.chapter) : null;
  const chapterOrder = currentChapter?.order ?? [];
  const chapterIndex = selected ? chapterOrder.indexOf(selected.id) : -1;
  const prevChapterId = chapterIndex > 0 ? chapterOrder[chapterIndex - 1] : null;
  const nextChapterId =
    chapterIndex >= 0 && chapterIndex < chapterOrder.length - 1 ? chapterOrder[chapterIndex + 1] : null;

  const sceneTitle = (id: string | null) => (id ? scenes.find((s) => s.id === id)?.title ?? id : "");

  const sceneVersions = selected
    ? versions.filter((v) => v.scene === selected.id)
    : [];

  // Ohne explizite Auswahl in dieser Sitzung (activeVersion) soll die als
  // "aktiv" markierte Version (selected["selected-version"], der Stern in
  // der Versions-Liste) vorausgewählt sein — nicht einfach die erste in
  // sceneVersions. Fällt auf die erste zurück, wenn keine aktive Version
  // gesetzt oder markiert ist (z.B. druckfrische Szene ohne Stern).
  const effectiveVersion =
    sceneVersions.find((v) => v.id === activeVersion) ??
    sceneVersions.find((v) => v.id === selected?.["selected-version"]) ??
    sceneVersions[0] ??
    null;

  const versionBody = selected && effectiveVersion
    ? bodies[`${selected.id}::${effectiveVersion.id}`] ?? ""
    : "";

  const charName = (id: string) => characters.find((c) => c.id === id)?.title ?? id;

  // Optionen für die Filter-Dropdowns: nur Dimensionen, die in mindestens
  // einer Szene vorkommen. Fokus-POV = Charaktere, die irgendeine Szene
  // erzählen (Dual-Perspektive). Kapitel aus den Entities.
  const filterChapters = chapters
    .filter((c) => scenes.some((s) => s.chapter === c.id))
    .map((c) => ({ id: c.id, title: c.title }));
  const filterPovs = characters
    .filter((c) => scenes.some((s) => s.focus === c.id))
    .map((c) => ({ id: c.id, title: c.title }));

  const filteredScenes = useMemo(() => {
    return scenes.filter((s) => {
      if (sceneFilter.statuses.size > 0 && !sceneFilter.statuses.has(s.status ?? "")) return false;
      if (sceneFilter.chapters.size > 0 && (!s.chapter || !sceneFilter.chapters.has(s.chapter))) return false;
      if (sceneFilter.povs.size > 0 && (!s.focus || !sceneFilter.povs.has(s.focus))) return false;
      return true;
    });
  }, [scenes, sceneFilter]);

  // Voreinstellung der Listen-Sortierung: chronologisch (`chronoOrder`, aus
  // `full_timeline` — dieselbe Quelle wie die Prev/Next-Navigation oben,
  // keine zweite Sortierlogik). Rohe Ladereihenfolge (Dateisystem) hat sonst
  // keine sinnvolle Bedeutung. `EntityListColumn` sortiert selbst nicht neu,
  // wenn `sortKey === "chain"` — die Vorsortierung hier ist also die einzige,
  // die für diese Option greift; "Titel (A–Z)" bleibt als Alternative wählbar.
  const chronoIndex_ = useMemo(() => {
    const map = new Map<string, number>();
    chronoOrder.forEach((id, i) => map.set(id, i));
    return map;
  }, [chronoOrder]);
  const chronoSortedScenes = useMemo(() => {
    return [...filteredScenes].sort((a, b) => {
      const ia = chronoIndex_.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const ib = chronoIndex_.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      return ia - ib;
    });
  }, [filteredScenes, chronoIndex_]);

  const beats = extractBeats(versionBody);
  const prose = extractProse(versionBody);

  // Notizen (Arbeitsmaterial aus der AI-Zusammenarbeit, keine Beats, fließt
  // nicht in die Kapitel-Ausformulierung ein) wandert in den globalen
  // SidePanel — analog zu ChaptersPage' Notizen-Tab, siehe
  // docs/devlog.md. Dort auch direkt editierbar (Pencil/Eye-
  // Umschalter, dasselbe Muster wie EntityQuickCard in SceneContextRail),
  // statt wie bisher nur lesend am Ende der Hauptspalte.
  const sidePanelTabs: SidePanelTab[] = selected
    ? [
        {
          id: "notes",
          label: t("editor.notes"),
          icon: StickyNote,
          render: () => (
            <SceneNotesCard
              sceneId={selected.id}
              effectiveVersion={effectiveVersion}
              revision={effectiveVersion ? revisions[`${selected.id}::${effectiveVersion.id}`] ?? null : null}
              rawBody={versionBody}
              storyPath={storyPath}
              onReload={onReload}
            />
          ),
        },
      ]
    : [];
  usePublishSidePanelTabs("scenes-page", sidePanelTabs);

  // ───────────────────────── Speichern

  function startEditingScene() {
    setSceneDrafts({});
    setEditingScene(true);
  }

  async function finishEditingScene() {
    if (!selected) return;
    setSavingScene(true);
    setError(null);
    try {
      const updated = { ...selected, ...sceneDrafts, type: "scene" };
      await invoke("update_entity", {
        path: storyPath,
        entity: updated,
        base: selected,
      });
      setSceneDrafts({});
      setEditingScene(false);
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setSavingScene(false);
    }
  }

  async function saveSceneImages(newImages: string[]) {
    if (!selected) return;
    setError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...selected, images: newImages },
        base: selected,
      });
      await onReload();
    } catch (e) {
      setError(String(e));
    }
  }

  // ───────────────────────── Navigation

  function selectScene(id: string) {
    setSelectedId(id);
    setActiveVersion(null);
    resetEditors();
    onFocusChange?.(id);
  }

  function resetEditors() {
    setEditingScene(false);
    setSceneDrafts({});
    setConfirmDeleteScene(false);
    setConfirmDeleteVersion(false);
    setCreateVersionOpen(false);
  }

  // ───────────────────────── Szene CRUD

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

      // Eine Szene ohne Version ist nutzlos -- direkt eine erste, leere
      // Version anlegen, statt das dem Nutzer als zwingenden zweiten Schritt
      // zu überlassen. Kein explizites `selected-version` nötig: bei genau
      // einer Version fällt die Anzeige überall (Editor, Manuskript,
      // Wortzahl) ohnehin automatisch darauf zurück (effectiveVersion =
      // "selected, sonst erste") -- siehe den Kommentar bei
      // `sceneVersions.length !== 1` weiter unten, der genau diesen
      // Regelfall (~90% aller Szenen) bereits als Standardfall behandelt.
      await invoke("create_scene_version", {
        path: storyPath,
        sceneId,
        versionId: "v1",
        label: "",
        status: "draft",
      });

      setCreateSceneOpen(false);
      setSelectedId(sceneId);
      resetEditors();
      await onReload();
    } catch (e) {
      setError(String(e));
    }
  }

  async function deleteScene() {
    if (!selected) return;
    setError(null);
    try {
      await invoke("delete_scene", {
        path: storyPath,
        sceneId: selected.id,
      });
      setSelectedId(null);
      resetEditors();
      await onReload();
    } catch (e) {
      setError(String(e));
      setConfirmDeleteScene(false);
    }
  }

  // ───────────────────────── Version CRUD

  async function createVersion(versionId: string, label: string) {
    if (!selected) return;
    setError(null);
    try {
      await invoke("create_scene_version", {
        path: storyPath,
        sceneId: selected.id,
        versionId,
        label,
        status: "draft",
      });
      setCreateVersionOpen(false);
      setActiveVersion(versionId);
      setConfirmDeleteVersion(false);
      await onReload();
    } catch (e) {
      setError(String(e));
    }
  }

  // Markiert eine Version als die für den finalen Text zu verwendende
  // (Scene["selected-version"]). Erneutes Klicken auf die bereits markierte
  // Version hebt die Auswahl wieder auf. Feuert sofort (wie saveSceneImages),
  // nicht über den Bearbeiten/Fertig-Fluss — eine einzelne, in sich
  // abgeschlossene Aktion pro Klick, kein Metadaten-Formularfeld.
  async function setSelectedVersion(versionId: string) {
    if (!selected) return;
    setError(null);
    try {
      const next = selected["selected-version"] === versionId ? undefined : versionId;
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...selected, "selected-version": next },
        base: selected,
      });
      await onReload();
    } catch (e) {
      setError(String(e));
    }
  }

  // Ändert den Fortschritts-Status der aktuell gezeigten Version (sofort
  // gespeichert, wie setSelectedVersion — ein einzelnes Feld, kein Formular).
  async function setVersionStatus(status: string) {
    if (!selected || !effectiveVersion) return;
    setError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...effectiveVersion, status, type: "scene-version" },
        base: effectiveVersion,
      });
      await onReload();
    } catch (e) {
      setError(String(e));
    }
  }

  async function deleteVersion() {
    if (!selected || !effectiveVersion) return;
    setError(null);
    try {
      await invoke("delete_scene_version", {
        path: storyPath,
        sceneId: selected.id,
        versionId: effectiveVersion.id,
      });
      setActiveVersion(null);
      setConfirmDeleteVersion(false);
      await onReload();
    } catch (e) {
      setError(String(e));
      setConfirmDeleteVersion(false);
    }
  }

  // ───────────────────────── Render

  return (
    <div className="flex h-full">
      {/* Szenen-Liste */}
      <EntityListColumn
        icon={<BookOpen size={14} className="text-ink-muted" />}
        label={t("nav.scenes")}
        items={chronoSortedScenes}
        selectedId={selectedId}
        onSelect={selectScene}
        onCreate={() => setCreateSceneOpen(true)}
        createTitle={t("scenes.create")}
        showSort
        defaultSortKey="chain"
        chainLabel={t("scenes.chronological")}
        emptyText={
          sceneFilter.statuses.size + sceneFilter.chapters.size + sceneFilter.povs.size > 0
            ? t("scenes.noFiltered")
            : t("scenes.empty")
        }
        headerActions={
          <SceneFilter
            filter={sceneFilter}
            onChange={setSceneFilter}
            chapters={filterChapters}
            povs={filterPovs}
          />
        }
        renderSubtitle={(s) => {
          const vCount = versions.filter((v) => v.scene === s.id).length;
          return (
            <div className="text-xs text-ink-muted flex items-center gap-2 mt-0.5">
              {s.focus && <span className="inline-flex items-center gap-1"><Star size={10} className="text-amber-400" /> {charName(s.focus)}</span>}
              <span>{t("scenes.versionCount", { count: vCount })}</span>
            </div>
          );
        }}
      />

      {/* Detail */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-ink-muted">{t("scenes.choose")}</p>
        ) : (
          <div className="max-w-3xl">
            {/* Sprung zur vorherigen/nächsten Szene — chronologisch UND
                kapitelweise, weil beide Reihenfolgen legitim divergieren
                können (Kapitel-Lesereihenfolge ist eine Autoren-Entscheidung,
                nicht zwingend die Story-Chronologie). Deckt den Alltagsfall
                "ich arbeite an dieser Szene, will die davor bearbeiten", für
                den man weder Titel noch Fokus-Charakter der Zielszene kennen
                muss — Filter/Suche helfen hier nicht, eine reine
                Positionsangabe schon. */}
            <div className="flex items-center gap-4 mb-3 text-xs flex-wrap">
              <div className="flex items-center gap-1">
                <span className="text-ink-muted">{t("scenes.chronologicalLabel")}</span>
                <button
                  onClick={() => prevChronoId && selectScene(prevChronoId)}
                  disabled={!prevChronoId}
                  title={prevChronoId ? t("scenes.previous", { title: sceneTitle(prevChronoId) }) : t("scenes.noPrevious")}
                  className="text-ink-secondary hover:text-ink disabled:opacity-30 disabled:hover:text-ink-secondary p-1 rounded hover:bg-surface-1"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  onClick={() => nextChronoId && selectScene(nextChronoId)}
                  disabled={!nextChronoId}
                  title={nextChronoId ? t("scenes.next", { title: sceneTitle(nextChronoId) }) : t("scenes.noNext")}
                  className="text-ink-secondary hover:text-ink disabled:opacity-30 disabled:hover:text-ink-secondary p-1 rounded hover:bg-surface-1"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
              {currentChapter && (
                <div className="flex items-center gap-1">
                  <span className="text-ink-muted">{t("scenes.inChapter")}</span>
                  <button
                    onClick={() => prevChapterId && selectScene(prevChapterId)}
                    disabled={!prevChapterId}
                    title={prevChapterId ? t("scenes.previous", { title: sceneTitle(prevChapterId) }) : t("scenes.firstInChapter")}
                    className="text-ink-secondary hover:text-ink disabled:opacity-30 disabled:hover:text-ink-secondary p-1 rounded hover:bg-surface-1"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    onClick={() => nextChapterId && selectScene(nextChapterId)}
                    disabled={!nextChapterId}
                    title={nextChapterId ? t("scenes.next", { title: sceneTitle(nextChapterId) }) : t("scenes.lastInChapter")}
                    className="text-ink-secondary hover:text-ink disabled:opacity-30 disabled:hover:text-ink-secondary p-1 rounded hover:bg-surface-1"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>

            {/* Kopf: Cover/Galerie-Streifen + Titel/Aktionen/Metadaten */}
            <div className="flex items-start gap-4">
              <ImagesSection
                compact
                images={selected.images ?? []}
                imagePoolPath={imagePoolPath}
                storyPath={storyPath}
                onChange={saveSceneImages}
                onPickPool={onPickImagePool}
                onLoading={onImagePoolLoading}
              />
              <div className="flex-1 min-w-0">
                <EntityDetailHeader
                  title={selected.title}
                  entityLabel={t("entity.scene")}
                  editing={editingScene}
                  saving={savingScene}
                  confirmDelete={confirmDeleteScene}
                  onToggleEdit={() => (editingScene ? finishEditingScene() : startEditingScene())}
                  onRequestDelete={() => setConfirmDeleteScene(true)}
                  onConfirmDelete={deleteScene}
                  onCancelDelete={() => setConfirmDeleteScene(false)}
                  status={editingScene ? (sceneDrafts.status ?? selected.status ?? "") : (selected.status ?? "")}
                  onStatusChange={(v) => setSceneDrafts((d) => ({ ...d, status: v }))}
                />

                {/* Metadaten (inline editierbar) + Verknüpfungen (als Chips, lesend) */}
                <div className="mt-3 space-y-1.5">
                  <InlineField
                    label={t("app.title")}
                    value={editingScene ? (sceneDrafts.title ?? selected.title) : selected.title}
                    editing={editingScene}
                    onChange={(v) => setSceneDrafts((d) => ({ ...d, title: v }))}
                  />
                  <SceneRelationFields
                    editing={editingScene}
                    draft={sceneDrafts}
                    entity={selected}
                    characters={characters}
                    locations={locations}
                    events={events}
                    scenes={scenes}
                    onChange={setSceneDrafts}
                    onNavigateToEntity={onNavigateToEntity}
                  />
                </div>
              </div>
            </div>
            {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

            {/* Beschreibung — Notiz direkt am Szenen-Node (nicht an der Version).
                Analog zu Characters/Locations/Concepts. */}
            <div className="mt-6">
              <div className="flex items-center gap-2 mb-2">
                <h2 className="text-sm font-semibold text-ink-secondary">{t("story.description")}</h2>
                <button
                  onClick={() => onOpenEditor?.(selected.id)}
                  className="text-[11px] text-ink-muted hover:text-ink-secondary inline-flex items-center gap-1"
                >
                  <ExternalLink size={11} />
                  {t("story.openInEditor")}
                </button>
                <button
                  onClick={() => onNavigateToEntity?.("timeline", selected.id)}
                  className="text-[11px] text-ink-muted hover:text-ink-secondary inline-flex items-center gap-1"
                >
                  <CalendarClock size={11} />
                  {t("scenes.showTimeline")}
                </button>
              </div>
              <div className="border border-line rounded-lg p-4 min-h-[8rem]">
                {(bodies[selected.id] ?? "").trim() ? (
                  renderMarkdown(bodies[selected.id] ?? "")
                ) : (
                  <p className="text-sm text-ink-faint">{t("story.noDescription")}</p>
                )}
              </div>
            </div>

            {/* Versions-Umschalter — nur sichtbar, wenn es überhaupt eine Wahl
                gibt (2+ Versionen) oder noch keine existiert (Erstanlage).
                Der weit überwiegende Regelfall "genau eine Version" (~90% der
                echten Szenen, siehe docs/devlog.md) braucht diesen
                Auswahl-Zwischenschritt nicht — Version + Text erscheinen dann
                direkt unten, siehe Versions-Body. */}
            {sceneVersions.length !== 1 && (
              <div className="mt-6 flex items-center gap-2 flex-wrap">
                <span className="text-xs text-ink-muted uppercase tracking-wide mr-1">{t("scenes.versions")}</span>
                {sceneVersions.length === 0 ? (
                  <span className="text-xs text-ink-faint">{t("picker.none")}</span>
                ) : (
                  sceneVersions.map((v) => {
                    const isActive = effectiveVersion?.id === v.id;
                    const isSelected = selected["selected-version"] === v.id;
                    const selectionAction = t(isSelected ? "scenes.unselectVersion" : "scenes.selectVersion");
                    const stage = statusStage(v.status);
                    return (
                      <div key={v.id} className="inline-flex items-center gap-0.5">
                        <button
                          onClick={() => setActiveVersion(v.id)}
                          aria-pressed={isActive}
                          className={`px-3 py-1.5 rounded text-xs font-medium border transition-colors inline-flex items-center gap-1.5 ${
                            isActive
                              ? "bg-surface-1 text-ink border-ink-secondary"
                              : "bg-transparent text-ink-secondary border-line-strong hover:border-ink-muted"
                          }`}
                        >
                          {stage.key !== "" && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${stage.dotClass}`} />}
                          {v.label || v.id}
                        </button>
                        <button
                          onClick={() => setSelectedVersion(v.id)}
                          title={selectionAction}
                          aria-label={t("scenes.namedAction", { title: v.label || v.id, action: selectionAction })}
                          aria-pressed={isSelected}
                          className={`p-1 rounded transition-colors ${
                            isSelected ? "text-amber-400" : "text-ink-faint hover:text-amber-400"
                          }`}
                        >
                          <Star size={13} fill={isSelected ? "currentColor" : "none"} />
                        </button>
                      </div>
                    );
                  })
                )}

                <button
                  onClick={() => setCreateVersionOpen(true)}
                  className="px-2.5 py-1.5 rounded text-xs font-medium border border-dashed border-line-strong text-ink-secondary hover:border-ink-muted hover:text-ink inline-flex items-center gap-1"
                >
                  <Plus size={12} /> {t("entity.scene-version")}
                </button>

                {effectiveVersion && (
                  confirmDeleteVersion ? (
                    <ConfirmDeleteInline
                      variant="text"
                      onConfirm={deleteVersion}
                      onCancel={() => setConfirmDeleteVersion(false)}
                    />
                  ) : (
                    <button
                      onClick={() => setConfirmDeleteVersion(true)}
                      title={t("scenes.deleteVersion")}
                      className="text-ink-faint hover:text-red-400 transition-colors"
                    >
                      <Trash2 size={14} />
                    </button>
                  )
                )}
              </div>
            )}

            {/* Versions-Body (lesend). Bei genau einer Version heißt die
                Überschrift schlicht "Text" statt "Version X" — es gibt hier
                nichts zu unterscheiden, das Label würde nur eine Wahl
                suggerieren, die gar nicht existiert. Anlegen/Löschen der
                (einzigen) Version wandert dafür als kleine Icon-Buttons in
                diese Kopfzeile, statt in der ausgeblendeten Umschalter-Zeile
                oben zu verschwinden. */}
            {effectiveVersion && (
              <div className="mt-6">
                <div className="flex items-center justify-between mb-2">
                  <h2 className="text-sm font-semibold text-ink-secondary uppercase tracking-wide">
                    {sceneVersions.length === 1 ? t("diff.text") : t("scenes.versionName", { version: effectiveVersion.label || effectiveVersion.id })}
                  </h2>
                  <div className="flex items-center gap-3">
                    <Dropdown
                      value={statusStage(effectiveVersion.status).key}
                      options={STATUS_DROPDOWN_OPTIONS.map((option) => ({ ...option, label: t(`status.${option.value || "new"}`) }))}
                      onChange={setVersionStatus}
                      showEmptyOption={false}
                      className="w-36 shrink-0"
                    />
                    <button
                      onClick={() => selected && effectiveVersion && onOpenEditor?.(`${selected.id}::${effectiveVersion.id}`)}
                      className="text-xs inline-flex items-center gap-1 text-ink-secondary hover:text-ink"
                    >
                      <Edit3 size={12} />
                      {t("nav.editor")}
                    </button>
                    {sceneVersions.length === 1 && (
                      <>
                        <button
                          onClick={() => setCreateVersionOpen(true)}
                          title={t("scenes.addVersion")}
                          className="text-ink-faint hover:text-ink-secondary transition-colors"
                        >
                          <Plus size={13} />
                        </button>
                        {confirmDeleteVersion ? (
                          <ConfirmDeleteInline
                            variant="text"
                            onConfirm={deleteVersion}
                            onCancel={() => setConfirmDeleteVersion(false)}
                          />
                        ) : (
                          <button
                            onClick={() => setConfirmDeleteVersion(true)}
                            title={t("scenes.deleteVersion")}
                            className="text-ink-faint hover:text-red-400 transition-colors"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* Beats */}
                <div className="mb-4">
                  <h3 className="text-xs text-ink-muted uppercase tracking-wide mb-2">{t("editor.beats")}</h3>
                  {beats.length === 0 ? (
                    <p className="text-sm text-ink-faint">{t("scenes.noBeats")}</p>
                  ) : (
                    <ol className="space-y-1">
                      {beats.map((beat, i) => (
                        <li key={i} className="text-sm text-ink-secondary flex gap-3">
                          <span className="text-ink-faint font-mono text-xs pt-0.5">{i + 1}.</span>
                          <span>{beat}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>

                {/* Ausformulierung */}
                {prose && (
                  <div>
                    <h3 className="text-xs text-ink-muted uppercase tracking-wide mb-2">{t("editor.prose")}</h3>
                    <div className="text-sm text-ink-secondary leading-relaxed">{renderMarkdown(prose)}</div>
                  </div>
                )}

              </div>
            )}
          </div>
        )}
      </div>

      {createSceneOpen && (
        <CreateSceneModal
          onCancel={() => setCreateSceneOpen(false)}
          onCreate={createScene}
          existingIds={scenes.map((s) => s.id)}
          events={events}
          scenes={scenes}
        />
      )}

      {createVersionOpen && selected && (
        <CreateVersionModal
          sceneTitle={selected.title}
          onCancel={() => setCreateVersionOpen(false)}
          onCreate={createVersion}
        />
      )}

    </div>
  );
}

// ───────────────────────── Hilfskomponenten



// SceneNotesCard — der "Notizen"-Tab im globalen SidePanel (siehe
// sidePanelTabs oben). Direkt editierbar, dasselbe Pencil/Eye-Umschalter-
// Muster wie EntityQuickCard in SceneContextRail (auf Nutzer-Wunsch bewusst
// wiederverwendet statt des Klick-auf-Text-Musters aus ChaptersPage'
// ManuscriptSceneCard — beide Muster existierten schon, dies hier ist der
// Rail-Kontext, dafür ist EntityQuickCard das etablierte Vorbild).
// Bearbeitet den Notizen-Abschnitt im gemeinsamen Versionsentwurf
// (Beats/Ausformulierung bleiben unangetastet) — folgt
// nicht der Konvention (z.B. ältere Dateien), bleibt es lesend (extractNotes
// als Fallback), wie ManuscriptSceneCard es für die Ausformulierung schon vormacht.
function SceneNotesCard(props: Parameters<typeof BoundSceneNotesCard>[0]) {
  return <BoundSceneNotesCard key={JSON.stringify([props.storyPath, props.sceneId, props.effectiveVersion?.id])} {...props} />;
}

function BoundSceneNotesCard({ sceneId, effectiveVersion, rawBody, revision, storyPath, onReload }: {
  sceneId: string; effectiveVersion: Entity | null; rawBody: string; revision: string | null;
  storyPath: string; onReload: () => Promise<void>;
}) {
  return <InlineNotesCard entity={effectiveVersion} entityKey={`${sceneId}::${effectiveVersion?.id ?? ""}`} body={rawBody} revision={revision} storyPath={storyPath} onReload={onReload} sceneVersion />;
}

// Einzelnes Verknüpfungs-Feld (lesend): Label + klickbarer Chip statt reinem
// Text — macht die Ziel-Entität direkt erreichbar (analog zu den
// Beziehungen-Zeilen in Characters/Locations).
function RelField({
  label,
  icon,
  iconClassName,
  title,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  iconClassName: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-ink-muted w-24 shrink-0">{label}:</span>
      <RelationRow icon={icon} iconClassName={iconClassName} title={title} onClick={onClick} />
    </div>
  );
}

// Fokus/Ort/Event/Nach/Anwesend: lesend als klickbare Chips
// (RelField/RelationRow), editierend als Picker-Felder bzw. Toggle-Chips.
// Getrennt von der Titel-InlineField, weil das hier alles Referenzfelder auf
// andere Entitäten sind (brauchen Auflösung ID -> Titel + Navigation).
function SceneRelationFields({
  editing,
  draft,
  entity,
  characters,
  locations,
  events,
  scenes,
  onChange,
  onNavigateToEntity,
}: {
  editing: boolean;
  draft: Partial<Entity>;
  entity: Entity;
  characters: Entity[];
  locations: Entity[];
  events: Entity[];
  scenes: Entity[];
  onChange: (d: Partial<Entity>) => void;
  onNavigateToEntity?: (view: string, id: string) => void;
}) {
  const { t } = useTranslation();
  const charTitle = (id: string) => characters.find((c) => c.id === id)?.title ?? id;
  const locTitle = (id: string) => locations.find((l) => l.id === id)?.title ?? id;
  const eventTitle = (id: string) => events.find((e) => e.id === id)?.title ?? id;
  const isEventId = (id: string) => events.some((e) => e.id === id);
  // "Nach" kann seit dem Lifting der Event/Timeline-after-Exklusivität auf
  // ein Event ODER eine Szene zeigen -- Titel-Auflösung muss beides prüfen.
  const afterTitle = (id: string) =>
    isEventId(id) ? eventTitle(id) : (scenes.find((s) => s.id === id)?.title || id);

  if (!editing) {
    return (
      <>
        {entity.focus && (
          <RelField
            label={t("editor.focus")}
            icon={Star}
            iconClassName="text-amber-400"
            title={charTitle(entity.focus)}
            onClick={() => onNavigateToEntity?.("characters", entity.focus!)}
          />
        )}
        {entity.location && (
          <RelField
            label={t("entity.location")}
            icon={MapPin}
            iconClassName="text-ink-secondary"
            title={locTitle(entity.location)}
            onClick={() => onNavigateToEntity?.("locations", entity.location!)}
          />
        )}
        {entity.event && (
          <RelField
            label={t("entity.event")}
            icon={GitBranch}
            iconClassName="text-ink-secondary"
            title={eventTitle(entity.event)}
            onClick={() => onNavigateToEntity?.("timeline", entity.event!)}
          />
        )}
        {entity["timeline-after"] && (
          <RelField
            label={t("scenes.after")}
            icon={GitBranch}
            iconClassName="text-ink-secondary"
            title={afterTitle(entity["timeline-after"])}
            onClick={() =>
              onNavigateToEntity?.(
                isEventId(entity["timeline-after"]!) ? "timeline" : "scenes",
                entity["timeline-after"]!
              )
            }
          />
        )}
        {entity.characters?.length ? (
          <div className="flex items-start gap-2 text-sm">
            <span className="text-ink-muted w-24 shrink-0 pt-1">{t("scenes.present")}</span>
            <div className="flex flex-wrap gap-1.5">
              {entity.characters.map((cid) => (
                <RelationRow
                  key={cid}
                  icon={Users}
                  iconClassName="text-ink-secondary"
                  title={charTitle(cid)}
                  onClick={() => onNavigateToEntity?.("characters", cid)}
                />
              ))}
            </div>
          </div>
        ) : null}
      </>
    );
  }

  // WICHTIG: `draft.focus ?? entity.focus` würde bei undefined auf den alten
  // entity-Wert zurückfallen — dann ließe sich ein Feld nicht auf "kein Wert"
  // zurücksetzen (Picker bliebe auf dem alten Eintrag). Stattdessen prüfen,
  // ob der Key im Draft überhaupt gesetzt ist (auch auf undefined).
  const draftHas = (k: keyof Entity) => Object.prototype.hasOwnProperty.call(draft, k);
  const focusId = draftHas("focus") ? (draft.focus ?? "") : (entity.focus ?? "");
  const locationId = draftHas("location") ? (draft.location ?? "") : (entity.location ?? "");
  const eventId = draftHas("event") ? (draft.event ?? "") : (entity.event ?? "");
  const afterId = draftHas("timeline-after")
    ? (draft["timeline-after"] ?? "")
    : (entity["timeline-after"] ?? "");
  const present = draft.characters ?? entity.characters ?? [];

  // "Nach" ist gescoped, damit keine Kante entstehen kann, die die Timeline
  // still ignoriert (siehe docs/devlog.md, "Timeline-Dualismus"):
  // - MIT Event: nur Geschwister-Szenen desselben Events (Reihenfolge
  //   innerhalb des Events; full_timeline() sortiert diese Gruppe eigenständig
  //   nach ihrer eigenen timeline-after-Kette).
  // - OHNE Event: Events + andere eventlose Szenen. Eine Szene, die bereits
  //   zu einem ANDEREN Event gehört, ist auf der Timeline kein eigener
  //   Knoten -- ein "Nach" darauf würde die Kante still verwerfen.
  const eventIcon = <CalendarClock size={11} className="text-amber-400 shrink-0" />;
  const sceneIcon = <BookOpen size={11} className="text-sky-400 shrink-0" />;
  const afterOptions = eventId
    ? scenes
        .filter((s) => s.id !== entity.id && s.event === eventId)
        .map((s) => ({ id: s.id, title: s.title || s.id, icon: sceneIcon }))
    : [
        ...events.map((e) => ({ id: e.id, title: e.title, icon: eventIcon })),
        ...scenes
          .filter((s) => s.id !== entity.id && !s.event)
          .map((s) => ({ id: s.id, title: s.title || s.id, icon: sceneIcon })),
      ];

  // Ein bisheriges "Nach" gehörte fast immer zum ALTEN Kontext (anderes
  // Event, kein Event, ...) und wäre im neuen Kontext nur noch eine still
  // ignorierte Leiche im Frontmatter -- deshalb bei jedem Event-Wechsel
  // (gesetzt, gewechselt oder entfernt) mit löschen, statt sie stehen zu
  // lassen. Die neu gescopte Dropdown lädt zum bewussten Neu-Setzen ein.
  function setEvent(id: string) {
    onChange({ ...draft, event: id || undefined, "timeline-after": undefined });
  }

  return (
    <>
      <EntityPickerField
        label={t("editor.focus")}
        value={focusId}
        options={characters.map((c) => ({ id: c.id, title: c.title }))}
        editing
        placeholder={t("sceneContext.noFocus")}
        onChange={(id) => onChange({ ...draft, focus: id || undefined })}
      />
      <EntityPickerField
        label={t("entity.location")}
        value={locationId}
        options={locations.map((l) => ({ id: l.id, title: l.title }))}
        editing
        placeholder={t("sceneContext.noLocation")}
        onChange={(id) => onChange({ ...draft, location: id || undefined })}
      />
      <EntityPickerField
        label={t("entity.event")}
        value={eventId}
        options={events.map((e) => ({ id: e.id, title: e.title }))}
        editing
        placeholder={t("sceneContext.noEvent")}
        onChange={setEvent}
      />
      <EntityPickerField
        label={t("scenes.after")}
        value={afterId}
        options={afterOptions}
        editing
        placeholder={eventId ? t("scenes.firstInEvent") : t("scenes.noPredecessor")}
        onChange={(id) => onChange({ ...draft, "timeline-after": id || undefined })}
      />
      {eventId && (
        <p className="text-xs text-ink-muted pl-[6.5rem]">
          <GitBranch size={10} className="inline mr-1" />
          {t("scenes.eventOrder")}
        </p>
      )}

      <MultiEntityPickerField
        label={t("sceneContext.present")}
        value={present}
        options={characters.map((c) => ({ id: c.id, title: c.title }))}
        onChange={(ids) => onChange({ ...draft, characters: ids })}
      />
    </>
  );
}

export function CreateSceneModal({
  onCancel,
  onCreate,
  existingIds,
  events,
  scenes,
  initialEvent,
}: {
  onCancel: () => void;
  onCreate: (sceneId: string, title: string, after: string, event: string) => Promise<void>;
  existingIds: string[];
  events: Entity[];
  scenes: Entity[];
  initialEvent?: string;
}) {
  const { t } = useTranslation();
  const [sceneId, setSceneId] = useState("");
  const [title, setTitle] = useState("");
  const [after, setAfter] = useState("");
  const [event] = useState(initialEvent ?? "");
  const [busy, setBusy] = useState(false);

  useEscapeKey(onCancel);

  // Titel zuerst, ID daraus abgeleitet (wie CreateChapterModal in
  // ChaptersPage.tsx) — dieses Modal war das letzte mit ID-Feld vor dem
  // Titel und ohne Auto-Slug, ein Rest aus der Zeit vor diesem Muster.
  function onTitleChange(v: string) {
    setTitle(v);
    setSceneId(slugify(v));
  }

  const fullId = sceneId.trim();
  const finalId = fullId.startsWith("scene-") ? fullId : fullId ? `scene-${fullId}` : "";
  const duplicate = existingIds.includes(finalId);

  // Gleiches Scoping wie in SceneRelationFields: mit Event nur Geschwister-
  // Szenen desselben Events, ohne Event nur Events + andere eventlose Szenen
  // (sonst entsteht eine Kante, die die Timeline still ignoriert).
  const afterOptions = event
    ? scenes
        .filter((s) => s.event === event)
        .map((s) => ({
          value: s.id,
          label: s.title || s.id,
          icon: <BookOpen size={12} className="text-sky-400 shrink-0" />,
          colorClass: "text-sky-300",
        }))
    : [
        ...events.map((e) => ({
          value: e.id,
          label: e.title || e.id,
          icon: <CalendarClock size={12} className="text-amber-400 shrink-0" />,
          colorClass: "text-amber-300",
        })),
        ...scenes
          .filter((s) => !s.event)
          .map((s) => ({
            value: s.id,
            label: s.title || s.id,
            icon: <BookOpen size={12} className="text-sky-400 shrink-0" />,
            colorClass: "text-sky-300",
          })),
      ];

  async function submit() {
    if (!finalId || !title.trim() || duplicate) return;
    setBusy(true);
    try {
      await onCreate(finalId, title.trim(), after.trim(), event.trim());
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onClick={onCancel}>
      <div
        className="w-[26rem] max-w-[90vw] border border-line-strong bg-surface-1 rounded-lg shadow-xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-ink">{t("sceneCreate.new")}</h3>
          <button onClick={onCancel} aria-label={t("app.close")} className="text-ink-muted hover:text-ink">
            <X size={16} />
          </button>
        </div>

        <label className="block text-xs text-ink-secondary mb-1">{t("app.title")}</label>
        <input
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          placeholder={t("sceneCreate.title")}
          autoFocus
          className="w-full bg-surface-2 border border-line-strong rounded px-3 py-1.5 text-sm text-ink mb-3 focus:outline-none focus:border-ink-muted"
        />

        <label className="block text-xs text-ink-secondary mb-1">{t("entryForm.id")}</label>
        <input
          value={sceneId}
          onChange={(e) => setSceneId(slugify(e.target.value))}
          placeholder="105"
          className="w-full bg-surface-2 border border-line-strong rounded px-3 py-1.5 text-sm text-ink mb-3 focus:outline-none focus:border-ink-muted"
        />
        {finalId && <p className="text-xs text-ink-muted mb-2">{t("entryForm.resolvedId", { id: finalId })}</p>}
        {duplicate && <p className="text-xs text-red-400 mb-2">{t("entryForm.duplicateId")}</p>}

        <label className="block text-xs text-ink-secondary mb-1">{t("sceneCreate.after")}</label>
        <Dropdown
          value={after}
          options={afterOptions}
          onChange={setAfter}
          placeholder={t("entryForm.start")}
          className="w-full mb-4"
        />

        {event && (
          <div className="flex items-center gap-2 mb-4 text-xs text-ink-secondary">
            <CalendarClock size={12} className="text-amber-400 shrink-0" />
            <span>
              {t("sceneCreate.willAssign", { event: events.find((item) => item.id === event)?.title || event })}
            </span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          <button onClick={onCancel} className="text-xs text-ink-secondary hover:text-ink px-3 py-1.5 rounded">
            {t("app.cancel")}
          </button>
          <button
            onClick={submit}
            disabled={busy || !finalId || !title.trim() || duplicate}
            className="text-xs bg-zinc-100 text-zinc-900 hover:bg-zinc-200 px-3 py-1.5 rounded font-medium disabled:opacity-50"
          >
            {t(busy ? "app.creating" : "app.create")}
          </button>
        </div>
      </div>
    </div>
  );
}

function CreateVersionModal({
  sceneTitle,
  onCancel,
  onCreate,
}: {
  sceneTitle: string;
  onCancel: () => void;
  onCreate: (versionId: string, label: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [versionId, setVersionId] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);

  useEscapeKey(onCancel);

  async function submit() {
    if (!versionId.trim()) return;
    setBusy(true);
    try {
      await onCreate(versionId.trim(), label.trim());
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onClick={onCancel}>
      <div
        className="w-[26rem] max-w-[90vw] border border-line-strong bg-surface-1 rounded-lg shadow-xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-ink">{t("scenes.newVersion")}</h3>
          <button onClick={onCancel} className="text-ink-muted hover:text-ink">
            <X size={16} />
          </button>
        </div>
        <p className="text-xs text-ink-muted mb-3">{t("scenes.aboutScene", { title: sceneTitle })}</p>

        <label className="block text-xs text-ink-secondary mb-1">{t("scenes.versionId")}</label>
        <input
          value={versionId}
          onChange={(e) => setVersionId(e.target.value)}
          placeholder={t("scenes.versionExample")}
          className="w-full bg-surface-2 border border-line-strong rounded px-3 py-1.5 text-sm text-ink mb-3 focus:outline-none focus:border-ink-muted"
        />

        <label className="block text-xs text-ink-secondary mb-1">{t("scenes.labelOptional")}</label>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={t("scenes.labelExample")}
          className="w-full bg-surface-2 border border-line-strong rounded px-3 py-1.5 text-sm text-ink mb-4 focus:outline-none focus:border-ink-muted"
        />

        <div className="flex items-center justify-end gap-2">
          <button onClick={onCancel} className="text-xs text-ink-secondary hover:text-ink px-3 py-1.5 rounded">
            {t("app.cancel")}
          </button>
          <button
            onClick={submit}
            disabled={busy || !versionId.trim()}
            className="text-xs bg-zinc-100 text-zinc-900 hover:bg-zinc-200 px-3 py-1.5 rounded font-medium disabled:opacity-50"
          >
            {t(busy ? "app.creating" : "app.create")}
          </button>
        </div>
      </div>
    </div>
  );
}

