/** LocationsPage — Master-Detail: Orte-Liste links, Detail + Szenen rechts.
 *  Editierfunktion (2 Ebenen): Inline-Edit der kurzen Metadaten (Titel, Parent)
 *  + "Open in Editor" für den langen Markdown-Body. CRUD-Zustand kommt aus
 *  useEntityCrud (geteilt mit CharactersPage/ChaptersPage/ConceptsPage). */

import { MapPin, BookOpen, FolderTree, ExternalLink, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useState } from "react";
import type { Edge, Entity, TimelineItem } from "../types";
import { invoke } from "../runtime/tauri";
import { usePublishSidePanelTabs, type SidePanelTab } from "../lib/sidePanel";
import { useKontextTab } from "./SceneContextRail";
import EntityModal from "./EntityModal";
import ImagesSection from "./ImagesSection";
import InlineField from "./shared/InlineField";
import EntityPickerField from "./shared/EntityPickerField";
import EntityListColumn from "./shared/EntityListColumn";
import EntityDetailHeader from "./shared/EntityDetailHeader";
import RelationRow from "./shared/RelationRow";
import { useEntityCrud } from "../hooks/useEntityCrud";
import { renderMarkdown } from "../lib/markdown";

// Alle Vorfahren eines Orts, von der Wurzel bis zum direkten Elternteil
// (für Breadcrumbs). `seen` schützt gegen kaputte/zirkuläre parent-Ketten,
// die theoretisch durch manuelle Markdown-Bearbeitung entstehen könnten.
function ancestorChain(locations: Entity[], loc: Entity): Entity[] {
  const chain: Entity[] = [];
  const seen = new Set<string>([loc.id]);
  let parentId = loc.parent;
  while (parentId && !seen.has(parentId)) {
    const parent = locations.find((l) => l.id === parentId);
    if (!parent) break;
    chain.unshift(parent);
    seen.add(parent.id);
    parentId = parent.parent;
  }
  return chain;
}

// Alle Nachfahren eines Orts (für den Parent-Picker: ein Ort darf nicht sich
// selbst oder einen seiner Nachfahren als Elternteil bekommen — das würde
// einen Zyklus in der Hierarchie erzeugen).
function descendantIds(locations: Entity[], rootId: string): Set<string> {
  const childrenOf = new Map<string, string[]>();
  for (const l of locations) {
    if (l.parent) childrenOf.set(l.parent, [...(childrenOf.get(l.parent) ?? []), l.id]);
  }
  const result = new Set<string>();
  const stack = [rootId];
  while (stack.length) {
    const current = stack.pop()!;
    for (const childId of childrenOf.get(current) ?? []) {
      if (!result.has(childId)) {
        result.add(childId);
        stack.push(childId);
      }
    }
  }
  return result;
}

interface Props {
  entities: Entity[];
  edges: Edge[];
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
  focusRequestId?: string | null;
  onConsumeFocusRequest?: () => void;
  initialSelectedId?: string | null;
}

export default function LocationsPage({ entities, edges, bodies, revisions, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange, onNavigateToEntity, onOpenEditor, focusRequestId, onConsumeFocusRequest, initialSelectedId }: Props) {
  const { t } = useTranslation();
  const {
    items: locations,
    selected,
    selectedId,
    select,
    body,
    editing,
    startEditing,
    finishEditing,
    drafts,
    setDrafts,
    createOpen,
    setCreateOpen,
    error,
    saving,
    confirmDelete,
    setConfirmDelete,
    saveImages,
    deleteSelected,
  } = useEntityCrud({
    entities,
    entityType: "location",
    bodies,
    storyPath,
    onReload,
    onFocusChange,
    focusRequestId,
    onConsumeFocusRequest,
    initialSelectedId,
    buildDrafts: (e) => ({ title: e.title, parent: e.parent ?? "", status: e.status ?? "" }),
    applyDrafts: (e, d) => ({
      ...e,
      title: d.title ?? e.title,
      parent: (d.parent ?? "").trim() ? d.parent : undefined,
      status: d.status ?? e.status ?? "",
    }),
  });

  // Kontext tab: the place's scenes (in timeline order), the people and events
  // there, browsable like in Schreiben. The timeline is reloaded with the story.
  const [timeline, setTimeline] = useState<TimelineItem[] | null>(null);
  const hasSelection = Boolean(selected);
  useEffect(() => {
    if (!hasSelection) return;
    let cancelled = false;
    invoke<TimelineItem[]>("full_timeline", { path: storyPath })
      .then((items) => { if (!cancelled) setTimeline(items); })
      .catch(() => { if (!cancelled) setTimeline(null); });
    return () => { cancelled = true; };
  }, [storyPath, hasSelection, entities, edges]);
  const kontext = useKontextTab({
    rootId: selected?.id ?? null,
    owner: "locations",
    timeline,
    hideRootCard: true,
    entities,
    edges,
    bodies,
    revisions,
    storyPath,
    onReload,
    onNavigateToEntity,
  });
  const railTabs = useMemo<SidePanelTab[]>(() => (kontext ? [kontext] : []), [kontext]);
  usePublishSidePanelTabs("locations-page", railTabs);

  // Breadcrumb-Kette (Wurzel...direkter Elternteil) für den gewählten Ort.
  const ancestors = selected ? ancestorChain(locations, selected) : [];

  // Auswahlmöglichkeiten für den Parent-Picker: alle Orte außer sich selbst
  // und den eigenen Nachfahren (verhindert Zyklen in der Hierarchie).
  const parentOptions = selected
    ? locations
        .filter((l) => l.id !== selected.id && !descendantIds(locations, selected.id).has(l.id))
        .map((l) => ({ id: l.id, title: l.title }))
    : [];

  // Kind-Orte (deren parent auf den gewählten Ort zeigt) + Szenen an diesem Ort.
  const childLocations = selected
    ? locations.filter((l) => l.parent === selected.id)
    : [];
  const scenes = selected
    ? entities.filter((e) => e.type === "scene" && e.location === selected.id)
    : [];

  return (
    <div className="flex h-full">
      <EntityListColumn
        icon={<MapPin size={14} className="text-ink-muted" />}
        label={t("nav.locations")}
        items={locations}
        selectedId={selectedId}
        onSelect={select}
        onCreate={() => setCreateOpen(true)}
        createTitle={t("locations.new")}
        emptyText={t("locations.empty")}
        renderSubtitle={(l) => {
          const chain = ancestorChain(locations, l);
          if (chain.length === 0) return null;
          return (
            <div className="text-xs text-ink-muted truncate">
              {t("locations.ancestry", { path: chain.map((a) => a.title).join(" → ") })}
            </div>
          );
        }}
        showSort
        showStatusFilter
        showStatusDot
      />

      {/* Rechte Spalte: Detail + Beziehungen */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-ink-muted text-sm">{t("locations.choose")}</p>
        ) : (
          <div className="max-w-3xl">
            {ancestors.length > 0 && (
              <div className="flex items-center flex-wrap gap-1 text-xs text-ink-muted mb-1.5">
                {ancestors.map((a) => (
                  <span key={a.id} className="flex items-center gap-1">
                    <button
                      onClick={() => select(a.id)}
                      className="hover:text-ink-secondary hover:underline"
                    >
                      {a.title}
                    </button>
                    <ChevronRight size={11} className="text-ink-faint" />
                  </span>
                ))}
              </div>
            )}
            {/* Kopf: Cover/Galerie-Streifen + Titel/Aktionen/Metadaten */}
            <div className="flex items-start gap-4">
              <ImagesSection
                compact
                images={selected.images ?? []}
                imagePoolPath={imagePoolPath}
                storyPath={storyPath}
                onChange={saveImages}
                onPickPool={onPickImagePool}
                onLoading={onImagePoolLoading}
              />
              <div className="flex-1 min-w-0">
                <EntityDetailHeader
                  title={selected.title}
                  entityLabel={t("entity.location")}
                  editing={editing}
                  saving={saving}
                  confirmDelete={confirmDelete}
                  onToggleEdit={() => (editing ? finishEditing() : startEditing())}
                  onRequestDelete={() => setConfirmDelete(true)}
                  onConfirmDelete={deleteSelected}
                  onCancelDelete={() => setConfirmDelete(false)}
                  status={editing ? (drafts.status ?? selected.status ?? "") : (selected.status ?? "")}
                  onStatusChange={(v) => setDrafts((d) => ({ ...d, status: v }))}
                />

                {/* Metadaten (inline editierbar) */}
                <div className="mt-3 space-y-1.5">
                  <InlineField label={t("app.title")} value={editing ? (drafts.title ?? selected.title) : selected.title} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, title: v }))} />
                  <EntityPickerField
                    label={t("locations.parent")}
                    value={editing ? (drafts.parent ?? selected.parent ?? "") : (selected.parent ?? "")}
                    options={parentOptions}
                    editing={editing}
                    placeholder={t("locations.noParent")}
                    onChange={(v) => setDrafts((d) => ({ ...d, parent: v }))}
                  />
                </div>
              </div>
            </div>
            {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

            {/* Beschreibung — das Hauptcontent-Feld dieser Entität, deshalb
                volle Breite und eine eigene, klar umrandete Karte statt loser
                Fließtext. Beziehungen laufen bewusst als Chip-Zeile darunter
                statt als feste Seitenspalte — bei Sidebar + Entitäten-Liste +
                Chat-Panel ist links/rechts ohnehin wenig Platz übrig. */}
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
              </div>
              <div className="border border-line rounded-lg p-4 min-h-[8rem]">
                {body.trim() ? (
                  renderMarkdown(body)
                ) : (
                  <p className="text-sm text-ink-faint">{t("story.noDescription")}</p>
                )}
              </div>
            </div>

            {/* Beziehungen */}
            {childLocations.length === 0 && scenes.length === 0 ? (
              <p className="mt-4 text-xs text-ink-faint">{t("locations.noLinks")}</p>
            ) : (
              <div className="mt-4 space-y-1.5">
                {childLocations.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-ink-muted shrink-0">{t("locations.childLocations")}</span>
                    {childLocations.map((cl) => (
                      <RelationRow
                        key={cl.id}
                        icon={FolderTree}
                        iconClassName="text-emerald-400"
                        title={cl.title}
                        onClick={() => select(cl.id)}
                      />
                    ))}
                  </div>
                )}
                {scenes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-ink-muted shrink-0">{t("locations.linkedScenes")}</span>
                    {scenes.map((s) => (
                      <RelationRow
                        key={s.id}
                        icon={BookOpen}
                        iconClassName="text-sky-400"
                        title={s.title}
                        subtitle={
                          s.focus
                            ? t("writing.focus", { name: entities.find((c) => c.id === s.focus)?.title ?? s.focus })
                            : undefined
                        }
                        onClick={() => onNavigateToEntity?.("scenes", s.id)}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Neuer-Ort-Modal */}
      {createOpen && (
        <EntityModal
          title={t("locations.new")}
          prefix="loc"
          type="location"
          storySlug={storySlug}
          storyPath={storyPath}
          onSaved={async (id) => {
            setCreateOpen(false);
            select(id);
            await onReload();
          }}
          onClose={() => setCreateOpen(false)}
        />
      )}
    </div>
  );
}
