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
import { GitBranch, ExternalLink, X } from "lucide-react";
import type { Entity } from "../types";
import MarkdownEditor from "./MarkdownEditor";
import EntityModal from "./EntityModal";
import ImagesSection from "./ImagesSection";
import Dropdown from "./Dropdown";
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
  initialSelectedId?: string | null;
}

// Kleine wiederverwendbare Referenz-Liste mit Dropdown-Hinzufügen + X-Entfernen.
function ReferenceList({
  title,
  items,
  options,
  saving,
  onAdd,
  onRemove,
}: {
  title: string;
  items: Entity[];
  options: Entity[];
  saving: boolean;
  onAdd: (id: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}) {
  return (
    <div className="mt-6">
      <div className="flex items-center gap-2 mb-2">
        <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide">
          {title} ({items.length})
        </h2>
        <div className="ml-auto w-48">
          <Dropdown
            value=""
            options={options.map((o) => ({ value: o.id, label: o.title || o.id }))}
            onChange={(id) => onAdd(id)}
            placeholder="Hinzufügen…"
            showEmptyOption={false}
            className="w-full"
          />
        </div>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-zinc-600">Noch keine Einträge.</p>
      ) : (
        <div className="space-y-1.5">
          {items.map((it) => (
            <div
              key={it.id}
              className="flex items-center gap-2 border border-zinc-800 rounded-lg px-3 py-2 hover:border-zinc-600 transition-colors"
            >
              <span className="text-sm font-medium text-zinc-200 flex-1 truncate">
                {it.title || it.id}
              </span>
              <button
                onClick={() => onRemove(it.id)}
                disabled={saving}
                title={`Aus ${title} entfernen`}
                className="text-zinc-500 hover:text-red-400 disabled:opacity-30 p-1 rounded hover:bg-zinc-800 shrink-0"
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function StorylinesPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange, initialSelectedId }: Props) {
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

  // Szenen + Charaktere dieser Storyline (laut `scenes`/`characters`).
  const scenes = selected
    ? (selected.scenes ?? [])
        .map((id) => allScenes.find((s) => s.id === id))
        .filter((s): s is Entity => !!s)
    : [];
  const characters = selected
    ? (selected.characters ?? [])
        .map((id) => allCharacters.find((c) => c.id === id))
        .filter((c): c is Entity => !!c)
    : [];

  // Verfügbare Szenen/Charaktere fürs Hinzufügen (noch nicht drin).
  const sceneOptions = allScenes.filter(
    (s) => !(selected?.scenes ?? []).includes(s.id)
  );
  const characterOptions = allCharacters.filter(
    (c) => !(selected?.characters ?? []).includes(c.id)
  );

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

  async function addScene(id: string) {
    if (!selected || !id) return;
    const current = selected.scenes ?? [];
    if (current.includes(id)) return;
    await saveScenes([...current, id]);
  }

  async function removeScene(id: string) {
    if (!selected) return;
    await saveScenes((selected.scenes ?? []).filter((s) => s !== id));
  }

  async function addCharacter(id: string) {
    if (!selected || !id) return;
    const current = selected.characters ?? [];
    if (current.includes(id)) return;
    await saveCharacters([...current, id]);
  }

  async function removeCharacter(id: string) {
    if (!selected) return;
    await saveCharacters((selected.characters ?? []).filter((c) => c !== id));
  }

  return (
    <div className="flex h-full">
      <EntityListColumn
        icon={<GitBranch size={14} className="text-zinc-500" />}
        label="Storylines"
        items={storylines}
        selectedId={selectedId}
        onSelect={select}
        onCreate={() => setCreateOpen(true)}
        createTitle="Neue Storyline"
        emptyText="Noch keine Storylines."
        renderSubtitle={(sl) => (sl.scenes?.length ?? 0) > 0 ? <div className="text-xs text-zinc-500 truncate">{sl.scenes!.length} Szenen</div> : null}
      />

      {/* Rechte Spalte: Detail */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-zinc-500 text-sm">Wähle eine Storyline.</p>
        ) : (
          <>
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
                  onOpenEditor={() => setEditorOpen(true)}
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

            {/* Charaktere + Szenen (Referenz-Listen) */}
            <ReferenceList
              title="Charaktere"
              items={characters}
              options={characterOptions}
              saving={saving}
              onAdd={addCharacter}
              onRemove={removeCharacter}
            />
            <ReferenceList
              title="Szenen"
              items={scenes}
              options={sceneOptions}
              saving={saving}
              onAdd={addScene}
              onRemove={removeScene}
            />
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
