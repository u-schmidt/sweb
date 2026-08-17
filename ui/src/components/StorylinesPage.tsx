/** StorylinesPage — Master-Detail: Storylines-Liste links, Detail rechts.
 *  Storyline = "Story-in-Story", thematischer Bogen (nicht an einen einzelnen
 *  Charakter gebunden). Bündelt Szenen + Charaktere. Anders als beim Kapitel
 *  geht es hier NICHT um Reihenfolge, nur um Zugehörigkeit.
 *
 *  Datenmodell: `Storyline.scenes`/`characters` sind die Wahrheit. Das
 *  `scene.storylines`-Feld wird als synchroner Cache mitgezogen, damit andere
 *  Sichten die Zugehörigkeit weiter anzeigen. Diese Referenz-Listen berühren
 *  mehrere Entitäten pro Änderung und bleiben deshalb Storyline-spezifisch —
 *  der Rest (Titel-Edit, Body, Bilder, Löschen) kommt aus useEntityCrud
 *  (geteilt mit CharactersPage/LocationsPage/ChaptersPage/ConceptsPage). */

import { invoke } from "../runtime/tauri";
import { GitBranch, ExternalLink } from "lucide-react";
import type { Entity } from "../types";
import MarkdownEditor from "./MarkdownEditor";
import EntityModal from "./EntityModal";
import ImagesSection from "./ImagesSection";
import InlineField from "./shared/InlineField";
import EntityListColumn from "./shared/EntityListColumn";
import EntityDetailHeader from "./shared/EntityDetailHeader";
import MultiEntityPickerField from "./shared/MultiEntityPickerField";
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

export default function StorylinesPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange, onOpenEditor, initialSelectedId }: Props) {
  const {
    items: storylines,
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
    setError,
    saving,
    setSaving,
    confirmDelete,
    setConfirmDelete,
    saveBody,
    saveImages,
    deleteSelected,
  } = useEntityCrud({
    entities,
    entityType: "storyline",
    bodies,
    storyPath,
    onReload,
    onFocusChange,
    initialSelectedId,
    buildDrafts: (e) => ({ title: e.title, status: e.status ?? "" }),
    applyDrafts: (e, d) => ({ ...e, title: d.title ?? e.title, status: d.status ?? e.status ?? "" }),
  });

  const allScenes = entities.filter((e) => e.type === "scene");
  const allCharacters = entities.filter((e) => e.type === "character");

  // Schreibt die neue Szenen-Liste ins Storyline UND hält scene.storylines
  // synchron (Cache). `scenes` ist die Wahrheit. Alles in EINER Batch
  // (update_entities_batch): schlägt einer der Schreibvorgänge mittendrin
  // fehl, rollt das Backend die ganze Charge zurück — sonst könnte
  // Storyline.scenes aktualisiert sein, aber nur ein Teil der Szenen
  // (halb-synchronisierter Zustand).
  async function saveScenes(newScenes: string[]) {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      const newSet = new Set(newScenes);
      const toAdd = allScenes.filter(
        (s) => newSet.has(s.id) && !(s.storylines ?? []).includes(selected.id)
      );
      const toRemove = allScenes.filter(
        (s) => (s.storylines ?? []).includes(selected.id) && !newSet.has(s.id)
      );

      const updates = [
        { entity: { ...selected, scenes: newScenes }, body: bodies[selected.id] ?? "" },
        ...toAdd.map((s) => ({
          entity: { ...s, storylines: [...(s.storylines ?? []), selected.id] },
          body: bodies[s.id] ?? "",
        })),
        ...toRemove.map((s) => ({
          entity: { ...s, storylines: (s.storylines ?? []).filter((id) => id !== selected.id) },
          body: bodies[s.id] ?? "",
        })),
      ];
      await invoke("update_entities_batch", { path: storyPath, updates });
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  // Schreibt die neue Charaktere-Liste ins Storyline (nur dort, keine
  // Rück-Referenz nötig — Character hat kein storylines-Feld).
  async function saveCharacters(newCharacters: string[]) {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...selected, characters: newCharacters },
        body: bodies[selected.id] ?? "",
      });
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex h-full">
      <EntityListColumn
        icon={<GitBranch size={14} className="text-ink-muted" />}
        label="Storylines"
        items={storylines}
        selectedId={selectedId}
        onSelect={select}
        onCreate={() => setCreateOpen(true)}
        createTitle="Neue Storyline"
        emptyText="Noch keine Storylines."
        renderSubtitle={(sl) => (sl.scenes?.length ?? 0) > 0 ? <div className="text-xs text-ink-muted truncate">{sl.scenes!.length} Szenen</div> : null}
        showSort
        showStatusFilter
        showStatusDot
      />

      {/* Rechte Spalte: Detail */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-ink-muted text-sm">Wähle eine Storyline.</p>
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
                  entityLabel="Storyline"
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

            {/* Charaktere + Szenen (Referenz-Listen) */}
            <div className="mt-6 space-y-3">
              <MultiEntityPickerField
                label="Charaktere"
                value={selected.characters ?? []}
                options={allCharacters.map((c) => ({ id: c.id, title: c.title }))}
                onChange={saveCharacters}
                placeholder="Charakter hinzufügen…"
              />
              <MultiEntityPickerField
                label="Szenen"
                value={selected.scenes ?? []}
                options={allScenes.map((s) => ({ id: s.id, title: s.title }))}
                onChange={saveScenes}
                placeholder="Szene hinzufügen…"
                chipClassName="bg-sky-200 text-zinc-900 border-sky-200"
              />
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

      {/* Neue-Storyline-Modal */}
      {createOpen && (
        <EntityModal
          title="Neue Storyline"
          prefix="arc"
          type="storyline"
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
