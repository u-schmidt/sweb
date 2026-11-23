import { useTranslation } from "react-i18next";
/** CharactersPage — Master-Detail: Charaktere-Liste links, Detail + Szenen rechts.
 *  Editierfunktion (2 Ebenen): Inline-Edit der kurzen Metadaten + "Open in Editor"
 *  für den langen Markdown-Body. CRUD-Zustand kommt aus useEntityCrud (geteilt
 *  mit LocationsPage/ChaptersPage/ConceptsPage). */

import { useEffect, useMemo, useState } from "react";
import { Users, ExternalLink, Route } from "lucide-react";
import type { Entity, Edge, TimelineItem } from "../types";
import { invoke } from "../runtime/tauri";
import EntityModal from "./EntityModal";
import ImagesSection from "./ImagesSection";
import InlineField from "./shared/InlineField";
import EntityListColumn from "./shared/EntityListColumn";
import EntityDetailHeader from "./shared/EntityDetailHeader";
import { CharacterPathTab } from "./CharacterPathTab";
import { useEntityCrud } from "../hooks/useEntityCrud";
import { renderMarkdown } from "../lib/markdown";
import { useCharacterColors } from "../lib/characterColors";
import { usePublishSidePanelTabs, type SidePanelTab } from "../lib/sidePanel";
import { useKontextTab } from "./SceneContextRail";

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

export default function CharactersPage({ entities, edges, bodies, revisions, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange, onNavigateToEntity, onOpenEditor, focusRequestId, onConsumeFocusRequest, initialSelectedId }: Props) {
  const { t } = useTranslation();
  const {
    items: characters,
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
    entityType: "character",
    bodies,
    storyPath,
    onReload,
    onFocusChange,
    focusRequestId,
    onConsumeFocusRequest,
    initialSelectedId,
    buildDrafts: (e) => ({
      title: e.title,
      role: e.role ?? "",
      kind: e.kind ?? "",
      aliases: e.aliases?.join(", ") ?? "",
      status: e.status ?? "",
    }),
    applyDrafts: (e, d) => ({
      ...e,
      title: d.title ?? e.title,
      role: (d.role ?? "").trim() ? d.role : undefined,
      kind: (d.kind ?? "").trim() ? d.kind : undefined,
      aliases: (d.aliases ?? "").split(",").map((s) => s.trim()).filter(Boolean),
      status: d.status ?? e.status ?? "",
    }),
  });

  // Alle Szenen, in denen der Charakter vorkommt (als Fokus ODER anwesend).
  // Pfad-Tab (siehe CharacterPathTab.tsx) — derselbe vertikale Pfad wie im
  // Editor-Rail, hier für den gerade gewählten Charakter statt für den
  // Fokus-Charakter einer Szene. `full_timeline` wird nur geladen, wenn
  // überhaupt ein Charakter gewählt ist (nicht bei jedem Seitenaufruf ohne
  // Auswahl) — dieselbe Quelle wie SceneContextRail, kein zweiter eigener
  // chronologischer Aufbau.
  //
  // WICHTIG: `entities`/`edges` gehören in die Abhängigkeitsliste, obwohl der
  // Effekt sie selbst gar nicht liest — sonst bleibt `timeline` nach einem
  // Reload (Watcher oder "Neu laden") auf dem Stand hängen, an dem der
  // Charakter zuerst ausgewählt wurde: `storyPath`/`hasSelection` ändern sich
  // bei einem Reload nicht, der Effekt liefe also nie erneut, während
  // `entities`/`edges` (Props, längst frisch) und `timeline` (dieser
  // eigenständige Fetch) leise auseinanderdriften — genau das Symptom, das
  // beim Debuggen des Cache-Rough-Edge unten aufgetreten ist ("Neu laden"
  // half nicht, erst ein View-Wechsel/Remount holte frische Daten). App.tsx
  // ersetzt bei jedem `loadStory()` das komplette `story`-Objekt, `entities`/
  // `edges` bekommen dadurch neue Array-Referenzen — genau das richtige
  // Signal für React, den Effekt erneut laufen zu lassen.
  const [timeline, setTimeline] = useState<TimelineItem[] | null>(null);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const characterColors = useCharacterColors(entities, edges);
  const hasSelection = Boolean(selected);
  useEffect(() => {
    if (!hasSelection) return;
    let cancelled = false;
    invoke<TimelineItem[]>("full_timeline", { path: storyPath })
      .then((items) => {
        if (!cancelled) setTimeline(items);
      })
      .catch((e) => {
        if (!cancelled) setTimelineError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [storyPath, hasSelection, entities, edges]);

  // Kontext (the character's links, browsable) and Pfad in the side panel;
  // Kontext replaced the former Szenen and Beziehungen tabs, including adding
  // and removing relationships.
  const kontext = useKontextTab({
    rootId: selected?.id ?? null,
    owner: "characters",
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
  const railTabs: SidePanelTab[] = useMemo(() => {
    if (!selected || !kontext) return [];
    return [
      kontext,
      {
        id: "path",
        label: t("sceneContext.path"),
        icon: Route,
        render: () => (
          <CharacterPathTab
            subjectId={selected.id}
            timeline={timeline}
            timelineError={timelineError}
            entities={entities}
            edges={edges}
            colorMap={characterColors}
            onSelectSubject={select}
            onNavigateToEntity={onNavigateToEntity}
          />
        ),
      },
    ];
  }, [t, selected, kontext, timeline, timelineError, entities, edges, characterColors, select, onNavigateToEntity]);
  usePublishSidePanelTabs("characters-page", railTabs);

  return (
    <div className="flex h-full">
      <EntityListColumn
        icon={<Users size={14} className="text-ink-muted" />}
        label={t("nav.characters")}
        items={characters}
        selectedId={selectedId}
        onSelect={select}
        onCreate={() => setCreateOpen(true)}
        createTitle={t("characters.new")}
        emptyText={t("characters.empty")}
        renderSubtitle={(c) => c.role ? <div className="text-xs text-ink-muted truncate">{c.role}</div> : null}
        showSort
        showStatusFilter
        showStatusDot
      />

      {/* Rechte Spalte: Detail + Szenen */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-ink-muted text-sm">{t("characters.choose")}</p>
        ) : (
          <div className="max-w-3xl">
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
                  entityLabel={t("entity.character")}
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
                  <InlineField label={t("characters.role")} value={editing ? (drafts.role ?? selected.role ?? "") : (selected.role ?? "")} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, role: v }))} />
                  <InlineField label={t("characters.kind")} value={editing ? (drafts.kind ?? selected.kind ?? "") : (selected.kind ?? "")} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, kind: v }))} />
                  <InlineField label={t("characters.aliases")} value={editing ? (drafts.aliases ?? selected.aliases?.join(", ") ?? "") : (selected.aliases?.join(", ") ?? "")} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, aliases: v }))} />
                </div>
              </div>
            </div>
            {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

            {/* Beschreibung — das Hauptcontent-Feld dieser Entität, deshalb
                volle Breite und eine eigene, klar umrandete Karte. Szenen und
                Beziehungen laufen als Tabs im globalen SidePanel statt hier
                im Hauptbereich (siehe railTabs oben und
                docs/devlog.md, Problem 1). */}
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
          </div>
        )}
      </div>

      {/* Neuer-Charakter-Modal */}
      {createOpen && (
        <EntityModal
          title={t("characters.new")}
          prefix="char"
          type="character"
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
