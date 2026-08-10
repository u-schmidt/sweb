/** LocationsPage — Master-Detail: Orte-Liste links, Detail + Szenen rechts.
 *  Editierfunktion (2 Ebenen): Inline-Edit der kurzen Metadaten (Titel, Parent)
 *  + "Open in Editor" für den langen Markdown-Body. CRUD-Zustand kommt aus
 *  useEntityCrud (geteilt mit CharactersPage/ChaptersPage/ConceptsPage/
 *  StorylinesPage). */

import type { LucideIcon } from "lucide-react";
import { MapPin, BookOpen, FolderTree, ExternalLink, ChevronRight } from "lucide-react";
import type { Entity } from "../types";
import MarkdownEditor from "./MarkdownEditor";
import EntityModal from "./EntityModal";
import ImagesSection from "./ImagesSection";
import InlineField from "./shared/InlineField";
import EntityPickerField from "./shared/EntityPickerField";
import EntityListColumn from "./shared/EntityListColumn";
import EntityDetailHeader from "./shared/EntityDetailHeader";
import { useEntityCrud } from "../hooks/useEntityCrud";
import { renderMarkdown } from "../lib/markdown";

// Eine anklickbare Zeile in der Beziehungen-Seitenleiste (Kind-Ort, Szene, ...).
function RelationRow({
  icon: Icon,
  iconClassName,
  title,
  subtitle,
  onClick,
}: {
  icon: LucideIcon;
  iconClassName: string;
  title: string;
  subtitle?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-2 text-left px-2 py-1.5 rounded hover:bg-zinc-900 transition-colors"
    >
      <Icon size={13} className={`shrink-0 ${iconClassName}`} />
      <div className="min-w-0 flex-1">
        <div className="text-sm text-zinc-200 truncate">{title}</div>
        {subtitle && <div className="text-xs text-zinc-500 truncate">{subtitle}</div>}
      </div>
    </button>
  );
}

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
  bodies: Record<string, string>;
  storyPath: string;
  storySlug: string;
  imagePoolPath: string;
  onPickImagePool: () => Promise<void>;
  onImagePoolLoading: (msg: string | null) => void;
  onReload: () => Promise<void>;
  onFocusChange?: (id: string | null) => void;
  onNavigateToEntity?: (view: string, id: string) => void;
  focusRequestId?: string | null;
  onConsumeFocusRequest?: () => void;
}

export default function LocationsPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange, onNavigateToEntity, focusRequestId, onConsumeFocusRequest }: Props) {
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
    editorOpen,
    setEditorOpen,
    createOpen,
    setCreateOpen,
    error,
    saving,
    confirmDelete,
    setConfirmDelete,
    saveBody,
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
    buildDrafts: (e) => ({ title: e.title, parent: e.parent ?? "" }),
    applyDrafts: (e, d) => ({
      ...e,
      title: d.title ?? e.title,
      parent: (d.parent ?? "").trim() ? d.parent : undefined,
    }),
  });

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
        icon={<MapPin size={14} className="text-zinc-500" />}
        label="Orte"
        items={locations}
        selectedId={selectedId}
        onSelect={select}
        onCreate={() => setCreateOpen(true)}
        createTitle="Neuer Ort"
        emptyText="Noch keine Orte."
        renderSubtitle={(l) => {
          const chain = ancestorChain(locations, l);
          if (chain.length === 0) return null;
          return (
            <div className="text-xs text-zinc-500 truncate">
              in {chain.map((a) => a.title).join(" → ")}
            </div>
          );
        }}
      />

      {/* Rechte Spalte: Detail + Beziehungen */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-zinc-500 text-sm">Wähle einen Ort.</p>
        ) : (
          <>
            {ancestors.length > 0 && (
              <div className="flex items-center flex-wrap gap-1 text-xs text-zinc-500 mb-1.5">
                {ancestors.map((a) => (
                  <span key={a.id} className="flex items-center gap-1">
                    <button
                      onClick={() => select(a.id)}
                      className="hover:text-zinc-300 hover:underline"
                    >
                      {a.title}
                    </button>
                    <ChevronRight size={11} className="text-zinc-700" />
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
                onChange={saveImages}
                onPickPool={onPickImagePool}
                onLoading={onImagePoolLoading}
              />
              <div className="flex-1 min-w-0">
                <EntityDetailHeader
                  title={selected.title}
                  entityLabel="Ort"
                  editing={editing}
                  saving={saving}
                  confirmDelete={confirmDelete}
                  onToggleEdit={() => (editing ? finishEditing() : startEditing())}
                  onOpenEditor={() => setEditorOpen(true)}
                  onRequestDelete={() => setConfirmDelete(true)}
                  onConfirmDelete={deleteSelected}
                  onCancelDelete={() => setConfirmDelete(false)}
                />

                {/* Metadaten (inline editierbar) */}
                <div className="mt-3 space-y-1.5">
                  <InlineField label="Titel" value={editing ? (drafts.title ?? selected.title) : selected.title} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, title: v }))} />
                  <EntityPickerField
                    label="Übergeordnet"
                    value={editing ? (drafts.parent ?? selected.parent ?? "") : (selected.parent ?? "")}
                    options={parentOptions}
                    editing={editing}
                    placeholder="Kein übergeordneter Ort"
                    onChange={(v) => setDrafts((d) => ({ ...d, parent: v }))}
                  />
                </div>
              </div>
            </div>
            {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

            {/* Hauptspalte (Beschreibung) + Seitenleiste (Beziehungen) */}
            <div className="mt-6 flex items-start gap-6">
              {/* Beschreibung — das Hauptcontent-Feld dieser Entität, deshalb
                  eigene, klar umrandete Karte statt loser Fließtext zwischen
                  Metadaten und Beziehungen. */}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-2">
                  <h2 className="text-sm font-semibold text-zinc-300">Beschreibung</h2>
                  <button
                    onClick={() => setEditorOpen(true)}
                    className="text-[11px] text-zinc-500 hover:text-zinc-300 inline-flex items-center gap-1"
                  >
                    <ExternalLink size={11} />
                    Im Editor öffnen
                  </button>
                </div>
                <div className="border border-zinc-800 rounded-lg p-4 min-h-[8rem]">
                  {body.trim() ? (
                    renderMarkdown(body)
                  ) : (
                    <p className="text-sm text-zinc-600">Keine Beschreibung.</p>
                  )}
                </div>
              </div>

              {/* Beziehungen */}
              <div className="w-60 shrink-0 space-y-6">
                <div>
                  <h2 className="text-xs font-semibold text-zinc-500 uppercase tracking-wide mb-1.5 px-2">
                    Untergeordnete Orte ({childLocations.length})
                  </h2>
                  {childLocations.length === 0 ? (
                    <p className="text-xs text-zinc-600 px-2">Keine.</p>
                  ) : (
                    <div className="space-y-0.5">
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
                </div>

                <div>
                  <h2 className="text-xs font-semibold text-zinc-500 uppercase tracking-wide mb-1.5 px-2">
                    Szenen ({scenes.length})
                  </h2>
                  {scenes.length === 0 ? (
                    <p className="text-xs text-zinc-600 px-2">Keine.</p>
                  ) : (
                    <div className="space-y-0.5">
                      {scenes.map((s) => (
                        <RelationRow
                          key={s.id}
                          icon={BookOpen}
                          iconClassName="text-sky-400"
                          title={s.title}
                          subtitle={
                            s.focus
                              ? `Fokus: ${entities.find((c) => c.id === s.focus)?.title ?? s.focus}`
                              : undefined
                          }
                          onClick={() => onNavigateToEntity?.("scenes", s.id)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Markdown-Editor-Modal */}
      {editorOpen && selected && (
        <MarkdownEditor
          title={`${selected.title} — Beschreibung`}
          initialBody={bodies[selected.id] ?? ""}
          onSave={saveBody}
          onClose={() => setEditorOpen(false)}
        />
      )}

      {/* Neuer-Ort-Modal */}
      {createOpen && (
        <EntityModal
          title="Neuer Ort"
          prefix="loc"
          type="location"
          storySlug={storySlug}
          storyPath={storyPath}
          onSaved={async () => {
            setCreateOpen(false);
            await onReload();
          }}
          onClose={() => setCreateOpen(false)}
        />
      )}
    </div>
  );
}
