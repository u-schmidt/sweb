/** CharactersPage — Master-Detail: Charaktere-Liste links, Detail + Szenen rechts.
 *  Editierfunktion (2 Ebenen): Inline-Edit der kurzen Metadaten + "Open in Editor"
 *  für den langen Markdown-Body. CRUD-Zustand kommt aus useEntityCrud (geteilt
 *  mit LocationsPage/ChaptersPage/ConceptsPage/StorylinesPage). */

import { Users, BookOpen, ExternalLink } from "lucide-react";
import type { Entity } from "../types";
import MarkdownEditor from "./MarkdownEditor";
import EntityModal from "./EntityModal";
import ImagesSection from "./ImagesSection";
import InlineField from "./shared/InlineField";
import EntityListColumn from "./shared/EntityListColumn";
import EntityDetailHeader from "./shared/EntityDetailHeader";
import RelationRow from "./shared/RelationRow";
import { useEntityCrud } from "../hooks/useEntityCrud";
import { renderMarkdown } from "../lib/markdown";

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
  onOpenEditor?: (id: string) => void;
  focusRequestId?: string | null;
  onConsumeFocusRequest?: () => void;
  initialSelectedId?: string | null;
}

export default function CharactersPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange, onNavigateToEntity, onOpenEditor, focusRequestId, onConsumeFocusRequest, initialSelectedId }: Props) {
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
        icon={<Users size={14} className="text-ink-muted" />}
        label="Charaktere"
        items={characters}
        selectedId={selectedId}
        onSelect={select}
        onCreate={() => setCreateOpen(true)}
        createTitle="Neuer Charakter"
        emptyText="Noch keine Charaktere."
        renderSubtitle={(c) => c.role ? <div className="text-xs text-ink-muted truncate">{c.role}</div> : null}
        showSort
        showStatusFilter
        showStatusDot
      />

      {/* Rechte Spalte: Detail + Szenen */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-ink-muted text-sm">Wähle einen Charakter.</p>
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
                  entityLabel="Charakter"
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
                  <InlineField label="Titel" value={editing ? (drafts.title ?? selected.title) : selected.title} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, title: v }))} />
                  <InlineField label="Rolle" value={editing ? (drafts.role ?? selected.role ?? "") : (selected.role ?? "")} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, role: v }))} />
                  <InlineField label="Art" value={editing ? (drafts.kind ?? selected.kind ?? "") : (selected.kind ?? "")} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, kind: v }))} />
                  <InlineField label="Aliase" value={editing ? (drafts.aliases ?? selected.aliases?.join(", ") ?? "") : (selected.aliases?.join(", ") ?? "")} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, aliases: v }))} />
                </div>
              </div>
            </div>
            {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

            {/* Beschreibung — das Hauptcontent-Feld dieser Entität, deshalb
                volle Breite und eine eigene, klar umrandete Karte statt loser
                Fließtext. Szenen laufen bewusst als Chip-Zeile darunter statt
                als feste Seitenspalte — bei Sidebar + Entitäten-Liste +
                Chat-Panel ist links/rechts ohnehin wenig Platz übrig. */}
            <div className="mt-6">
              <div className="flex items-center gap-2 mb-2">
                <h2 className="text-sm font-semibold text-ink-secondary">Beschreibung</h2>
                <button
                  onClick={() => onOpenEditor?.(selected.id)}
                  className="text-[11px] text-ink-muted hover:text-ink-secondary inline-flex items-center gap-1"
                >
                  <ExternalLink size={11} />
                  Im Editor öffnen
                </button>
              </div>
              <div className="border border-line rounded-lg p-4 min-h-[8rem]">
                {body.trim() ? (
                  renderMarkdown(body)
                ) : (
                  <p className="text-sm text-ink-faint">Keine Beschreibung.</p>
                )}
              </div>
            </div>

            {/* Szenen des Charakters */}
            {scenes.length === 0 ? (
              <p className="mt-4 text-xs text-ink-faint">Kommt in keiner Szene vor.</p>
            ) : (
              <div className="mt-4 flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-ink-muted shrink-0">Szenen:</span>
                {scenes.map((s) => {
                  const locationTitle = s.location
                    ? entities.find((e) => e.id === s.location)?.title ?? s.location
                    : null;
                  const chapterTitle = s.chapter
                    ? entities.find((e) => e.id === s.chapter)?.title ?? s.chapter
                    : null;
                  const subtitle = [locationTitle, chapterTitle].filter(Boolean).join(" · ");
                  return (
                    <RelationRow
                      key={s.id}
                      icon={BookOpen}
                      iconClassName="text-sky-400"
                      title={s.title}
                      subtitle={subtitle || undefined}
                      badge={s.focus === selected.id ? "Fokus" : undefined}
                      onClick={() => onNavigateToEntity?.("scenes", s.id)}
                    />
                  );
                })}
              </div>
            )}
          </div>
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
