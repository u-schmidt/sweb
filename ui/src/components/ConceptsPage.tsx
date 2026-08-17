/** ConceptsPage — Master-Detail: Konzepte-Liste links, Detail rechts.
 *  Concept = flexibler Restkorb (alles was nicht Chapter/Scene/Location/Event/
 *  Character ist). Der Subtyp `kind` ist frei vergebbar (species, technology,
 *  rule, ...): die UI schlägt bekannte Werte vor (Autocomplete), erlaubt aber
 *  Freitext. In v1 keine Verknüpfungen — nur Titel, kind, Notizen, Bilder.
 *  CRUD-Zustand kommt aus useEntityCrud (geteilt mit CharactersPage/
 *  LocationsPage/ChaptersPage/StorylinesPage). */

import { useState } from "react";
import { Lightbulb, ExternalLink } from "lucide-react";
import type { Entity } from "../types";
import MarkdownEditor from "./MarkdownEditor";
import EntityModal from "./EntityModal";
import ImagesSection from "./ImagesSection";
import InlineField from "./shared/InlineField";
import EntityListColumn from "./shared/EntityListColumn";
import EntityDetailHeader from "./shared/EntityDetailHeader";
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
  onOpenEditor?: (id: string) => void;
  initialSelectedId?: string | null;
}

// kind-Feld mit Autocomplete: zeigt bekannte kinds als Vorschläge, erlaubt aber
// Freitext. Beim Tippen werden passende Vorschläge unter dem Feld eingeblendet.
function KindField({
  value,
  suggestions,
  editing,
  onChange,
}: {
  value: string;
  suggestions: string[];
  editing: boolean;
  onChange: (v: string) => void;
}) {
  const [showSuggestions, setShowSuggestions] = useState(false);

  if (!editing) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <span className="text-ink-muted w-24 shrink-0">Typ:</span>
        {value ? (
          <span className="text-xs text-amber-400 border border-amber-500/40 rounded px-1.5 py-0.5">
            {value}
          </span>
        ) : (
          <span className="text-ink-secondary">—</span>
        )}
      </div>
    );
  }

  const filtered = suggestions.filter((s) =>
    s.toLowerCase().includes(value.toLowerCase())
  );

  return (
    <div className="flex items-center gap-2 text-sm relative">
      <span className="text-ink-muted w-24 shrink-0">Typ:</span>
      <div className="flex-1 relative">
        <input
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setShowSuggestions(true);
          }}
          onFocus={() => setShowSuggestions(true)}
          onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
          placeholder="z.B. species, technology, rule…"
          className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1 text-ink focus:border-ink-muted outline-none"
        />
        {showSuggestions && filtered.length > 0 && (
          <div className="absolute left-0 right-0 top-full mt-1 z-20 border border-line-strong bg-surface-1 rounded shadow-lg max-h-40 overflow-auto">
            {filtered.map((s) => (
              <button
                key={s}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(s);
                  setShowSuggestions(false);
                }}
                className="w-full text-left px-2 py-1.5 text-xs text-ink-secondary hover:bg-surface-2"
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function ConceptsPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange, onOpenEditor, initialSelectedId }: Props) {
  const {
    items: concepts,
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
    entityType: "concept",
    bodies,
    storyPath,
    onReload,
    onFocusChange,
    initialSelectedId,
    buildDrafts: (e) => ({ title: e.title, kind: e.kind ?? "", status: e.status ?? "" }),
    applyDrafts: (e, d) => ({
      ...e,
      title: d.title ?? e.title,
      kind: (d.kind ?? "").trim() ? d.kind : undefined,
      status: d.status ?? e.status ?? "",
    }),
  });

  // Alle bekannten kinds (für Autocomplete), dedupliziert und sortiert.
  const knownKinds = Array.from(
    new Set(concepts.map((c) => c.kind).filter((k): k is string => !!k))
  ).sort();

  return (
    <div className="flex h-full">
      <EntityListColumn
        icon={<Lightbulb size={14} className="text-ink-muted" />}
        label="Konzepte"
        items={concepts}
        selectedId={selectedId}
        onSelect={select}
        onCreate={() => setCreateOpen(true)}
        createTitle="Neues Konzept"
        emptyText="Noch keine Konzepte."
        renderSubtitle={(c) => c.kind ? <div className="text-xs text-amber-400/80 truncate">{c.kind}</div> : null}
        showSort
        showStatusFilter
        showStatusDot
      />

      {/* Rechte Spalte: Detail */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-ink-muted text-sm">Wähle ein Konzept.</p>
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
                  entityLabel="Konzept"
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
                  <KindField
                    value={editing ? (drafts.kind ?? "") : (selected.kind ?? "")}
                    suggestions={knownKinds}
                    editing={editing}
                    onChange={(v) => setDrafts((d) => ({ ...d, kind: v }))}
                  />
                </div>
              </div>
            </div>
            {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

            {/* Beschreibung — das Hauptcontent-Feld dieser Entität, deshalb
                volle Breite und eine eigene, klar umrandete Karte statt loser
                Fließtext. */}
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

      {/* Neues-Konzept-Modal */}
      {createOpen && (
        <EntityModal
          title="Neues Konzept"
          prefix="concept"
          type="concept"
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
