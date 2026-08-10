/** CharactersPage — Master-Detail: Charaktere-Liste links, Detail + Szenen rechts.
 *  Editierfunktion (2 Ebenen): Inline-Edit der kurzen Metadaten + "Open in Editor"
 *  für den langen Markdown-Body. CRUD-Zustand kommt aus useEntityCrud (geteilt
 *  mit LocationsPage/ChaptersPage/ConceptsPage/StorylinesPage). */

import { Users, BookOpen, MapPin, ExternalLink } from "lucide-react";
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

export default function CharactersPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange }: Props) {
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
    entityType: "character",
    bodies,
    storyPath,
    onReload,
    onFocusChange,
    buildDrafts: (e) => ({
      title: e.title,
      role: e.role ?? "",
      kind: e.kind ?? "",
      aliases: e.aliases?.join(", ") ?? "",
    }),
    applyDrafts: (e, d) => ({
      ...e,
      title: d.title ?? e.title,
      role: (d.role ?? "").trim() ? d.role : undefined,
      kind: (d.kind ?? "").trim() ? d.kind : undefined,
      aliases: (d.aliases ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    }),
  });

  // Alle Szenen, in denen der Charakter vorkommt (als Fokus ODER anwesend).
  const scenes = selected
    ? entities.filter(
        (e) =>
          e.type === "scene" &&
          (e.focus === selected.id || e.characters?.includes(selected.id))
      )
    : [];

  return (
    <div className="flex h-full">
      <EntityListColumn
        icon={<Users size={14} className="text-zinc-500" />}
        label="Charaktere"
        items={characters}
        selectedId={selectedId}
        onSelect={select}
        onCreate={() => setCreateOpen(true)}
        createTitle="Neuer Charakter"
        emptyText="Noch keine Charaktere."
        renderSubtitle={(c) => c.role ? <div className="text-xs text-zinc-500 truncate">{c.role}</div> : null}
      />

      {/* Rechte Spalte: Detail + Szenen */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-zinc-500 text-sm">Wähle einen Charakter.</p>
        ) : (
          <>
            <EntityDetailHeader
              title={selected.title}
              entityLabel="Charakter"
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
              <InlineField label="Rolle" value={editing ? (drafts.role ?? selected.role ?? "") : (selected.role ?? "")} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, role: v }))} />
              <InlineField label="Art" value={editing ? (drafts.kind ?? selected.kind ?? "") : (selected.kind ?? "")} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, kind: v }))} />
              <InlineField label="Aliase" value={editing ? (drafts.aliases ?? selected.aliases?.join(", ") ?? "") : (selected.aliases?.join(", ") ?? "")} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, aliases: v }))} />
            </div>
            {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

            {/* Body (Markdown) — lesend */}
            <div className="mt-6">
              <div className="flex items-center gap-2 mb-2">
                <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide">
                  Notizen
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
                <p className="text-sm text-zinc-600">Keine Notizen.</p>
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

            {/* Szenen des Charakters */}
            <div className="mt-6">
              <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide mb-2">
                Szenen ({scenes.length})
              </h2>
              {scenes.length === 0 ? (
                <p className="text-sm text-zinc-600">
                  Dieser Charakter kommt in keiner Szene vor.
                </p>
              ) : (
                <div className="space-y-2">
                  {scenes.map((s) => (
                    <div
                      key={s.id}
                      className="border border-zinc-800 rounded-lg p-3 hover:border-zinc-600 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <BookOpen size={13} className="text-sky-400 shrink-0" />
                        <span className="text-sm font-medium text-zinc-200">
                          {s.title}
                        </span>
                        {s.focus === selected.id && (
                          <span className="text-[10px] uppercase tracking-wide text-amber-400 border border-amber-500/40 rounded px-1.5 py-0.5">
                            Fokus
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-3 text-xs text-zinc-500">
                        {s.location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin size={11} />
                            {s.location}
                          </span>
                        )}
                        {s.chapter && <span>Kapitel: {s.chapter}</span>}
                      </div>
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
          title={`${selected.title} — Notizen`}
          initialBody={bodies[selected.id] ?? ""}
          onSave={saveBody}
          onClose={() => setEditorOpen(false)}
        />
      )}

      {/* Neuer-Charakter-Modal */}
      {createOpen && (
        <EntityModal
          title="Neuer Charakter"
          prefix="char"
          type="character"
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
