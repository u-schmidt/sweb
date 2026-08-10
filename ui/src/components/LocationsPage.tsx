/** LocationsPage — Master-Detail: Orte-Liste links, Detail + Szenen rechts.
 *  Editierfunktion (2 Ebenen): Inline-Edit der kurzen Metadaten (Titel, Parent)
 *  + "Open in Editor" für den langen Markdown-Body. CRUD-Zustand kommt aus
 *  useEntityCrud (geteilt mit CharactersPage/ChaptersPage/ConceptsPage/
 *  StorylinesPage). */

import { MapPin, BookOpen, FolderTree, ExternalLink } from "lucide-react";
import type { Entity } from "../types";
import MarkdownEditor from "./MarkdownEditor";
import EntityModal from "./EntityModal";
import ImagesSection from "./ImagesSection";
import InlineField from "./shared/InlineField";
import EntityListColumn from "./shared/EntityListColumn";
import EntityDetailHeader from "./shared/EntityDetailHeader";
import { useEntityCrud } from "../hooks/useEntityCrud";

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
}

export default function LocationsPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange }: Props) {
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
    buildDrafts: (e) => ({ title: e.title, parent: e.parent ?? "" }),
    applyDrafts: (e, d) => ({
      ...e,
      title: d.title ?? e.title,
      parent: (d.parent ?? "").trim() ? d.parent : undefined,
    }),
  });

  // Eltern-Ort auflösen (für die Anzeige des Parent-Felds als Name).
  const parentName = selected?.parent
    ? locations.find((l) => l.id === selected.parent)?.title ?? selected.parent
    : null;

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
          const sub = l.parent ? locations.find((x) => x.id === l.parent)?.title ?? l.parent : null;
          return sub ? <div className="text-xs text-zinc-500 truncate">in {sub}</div> : null;
        }}
      />

      {/* Rechte Spalte: Detail + Beziehungen */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-zinc-500 text-sm">Wähle einen Ort.</p>
        ) : (
          <>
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
            <div className="mt-4 space-y-1.5">
              <InlineField label="Titel" value={editing ? (drafts.title ?? selected.title) : selected.title} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, title: v }))} />
              <InlineField label="Übergeordnet" value={editing ? (drafts.parent ?? selected.parent ?? "") : (parentName ?? "")} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, parent: v }))} />
            </div>
            {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

            {/* Body (Markdown) — lesend */}
            <div className="mt-6">
              <div className="flex items-center gap-2 mb-2">
                <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide">
                  Beschreibung
                </h2>
                <button
                  onClick={() => setEditorOpen(true)}
                  className="text-[11px] text-zinc-500 hover:text-zinc-300 inline-flex items-center gap-1"
                >
                  <ExternalLink size={11} />
                  Im Editor öffnen
                </button>
              </div>
              {body.trim() ? (
                <div className="text-sm text-zinc-300 whitespace-pre-wrap leading-relaxed">
                  {body}
                </div>
              ) : (
                <p className="text-sm text-zinc-600">Keine Beschreibung.</p>
              )}
            </div>

            {/* Bilder */}
            <ImagesSection
              images={selected.images ?? []}
              imagePoolPath={imagePoolPath}
              onChange={saveImages}
              onPickPool={onPickImagePool}
              onLoading={onImagePoolLoading}
            />

            {/* Kind-Orte */}
            <div className="mt-6">
              <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide mb-2">
                Untergeordnete Orte ({childLocations.length})
              </h2>
              {childLocations.length === 0 ? (
                <p className="text-sm text-zinc-600">Keine untergeordneten Orte.</p>
              ) : (
                <div className="space-y-2">
                  {childLocations.map((cl) => (
                    <div
                      key={cl.id}
                      className="border border-zinc-800 rounded-lg p-3 hover:border-zinc-600 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <FolderTree size={13} className="text-emerald-400 shrink-0" />
                        <span className="text-sm font-medium text-zinc-200">{cl.title}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Szenen an diesem Ort */}
            <div className="mt-6">
              <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide mb-2">
                Szenen ({scenes.length})
              </h2>
              {scenes.length === 0 ? (
                <p className="text-sm text-zinc-600">Keine Szenen an diesem Ort.</p>
              ) : (
                <div className="space-y-2">
                  {scenes.map((s) => (
                    <div
                      key={s.id}
                      className="border border-zinc-800 rounded-lg p-3 hover:border-zinc-600 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <BookOpen size={13} className="text-sky-400 shrink-0" />
                        <span className="text-sm font-medium text-zinc-200">{s.title}</span>
                      </div>
                      {s.focus && (
                        <div className="mt-1 text-xs text-zinc-500">
                          Fokus:{" "}
                          {entities.find((c) => c.id === s.focus)?.title ?? s.focus}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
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
