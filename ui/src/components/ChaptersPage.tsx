/** ChaptersPage — Master-Detail: Kapitel-Liste links, Detail + Szenen rechts.
 *  Editierfunktion (2 Ebenen): Inline-Edit der kurzen Metadaten (Titel)
 *  + "Open in Editor" für den langen Markdown-Body. CRUD-Zustand kommt aus
 *  useEntityCrud (geteilt mit CharactersPage/LocationsPage/ConceptsPage/
 *  StorylinesPage). Die geordnete Szenen-Liste (order) bleibt Chapter-
 *  spezifisch: sie berührt mehrere Entitäten pro Änderung (Chapter.order +
 *  scene.chapter) und passt nicht in die generische Einzel-Entity-CRUD. */

import { invoke } from "../runtime/tauri";
import { BookOpen, ExternalLink, ChevronUp, ChevronDown, X } from "lucide-react";
import type { Entity } from "../types";
import MarkdownEditor from "./MarkdownEditor";
import EntityModal from "./EntityModal";
import ImagesSection from "./ImagesSection";
import Dropdown from "./Dropdown";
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
  initialSelectedId?: string | null;
}

export default function ChaptersPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange, initialSelectedId }: Props) {
  const {
    items: chapters,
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
    entityType: "chapter",
    bodies,
    storyPath,
    onReload,
    onFocusChange,
    initialSelectedId,
    buildDrafts: (e) => ({ title: e.title, status: e.status ?? "" }),
    applyDrafts: (e, d) => ({ ...e, title: d.title ?? e.title, status: d.status ?? e.status ?? "" }),
  });

  // Alle Szenen der Story (für das Hinzufügen-Dropdown).
  const allScenes = entities.filter((e) => e.type === "scene");

  // Die Szenen dieses Kapitels in der Reihenfolge aus `order` (Wahrheit).
  // Szenen, die per scene.chapter zugeordnet sind, aber nicht in order stehen,
  // werden ans Ende angehängt (Konsistenz-Fallback).
  const scenes = selected
    ? (() => {
        const ordered = (selected.order ?? [])
          .map((id) => allScenes.find((s) => s.id === id))
          .filter((s): s is Entity => !!s);
        const orderedIds = new Set(ordered.map((s) => s.id));
        const extra = allScenes.filter(
          (s) => s.chapter === selected.id && !orderedIds.has(s.id)
        );
        return [...ordered, ...extra];
      })()
    : [];

  // Szenen, die noch keinem Kapitel zugeordnet sind (fürs Hinzufügen).
  const unassignedScenes = allScenes.filter(
    (s) => !s.chapter || s.chapter === selected?.id
  );

  // Schreibt die neue order-Liste ins Chapter UND hält scene.chapter synchron.
  // `order` ist die Wahrheit; scene.chapter wird als Cache mitgezogen, damit
  // andere Sichten (z.B. CharactersPage) die Zugehörigkeit weiter anzeigen.
  // Alles in EINER Batch (update_entities_batch): schlägt einer der Schreib-
  // vorgänge mittendrin fehl, rollt das Backend die ganze Charge zurück —
  // sonst könnte Chapter.order aktualisiert sein, aber nur ein Teil der
  // Szenen (halb-synchronisierter Zustand).
  async function saveOrder(newOrder: string[]) {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      const newSet = new Set(newOrder);
      // Szenen in der neuen Liste, die noch nicht auf dieses Kapitel zeigen.
      const toAssign = allScenes.filter((s) => newSet.has(s.id) && s.chapter !== selected.id);
      // Szenen, die vorher hier waren, aber rausgeflogen sind.
      const toUnassign = allScenes.filter(
        (s) => s.chapter === selected.id && !newSet.has(s.id)
      );

      const updates = [
        { entity: { ...selected, order: newOrder }, body: bodies[selected.id] ?? "" },
        ...toAssign.map((s) => ({ entity: { ...s, chapter: selected.id }, body: bodies[s.id] ?? "" })),
        ...toUnassign.map((s) => ({ entity: { ...s, chapter: undefined }, body: bodies[s.id] ?? "" })),
      ];
      await invoke("update_entities_batch", { path: storyPath, updates });
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  // Fügt eine Szene ans Ende der Reihenfolge hinzu.
  async function addScene(sceneId: string) {
    if (!selected || !sceneId) return;
    const current = selected.order ?? [];
    if (current.includes(sceneId)) return;
    await saveOrder([...current, sceneId]);
  }

  // Entfernt eine Szene aus dem Kapitel (aus order + scene.chapter).
  async function removeScene(sceneId: string) {
    if (!selected) return;
    const current = selected.order ?? [];
    await saveOrder(current.filter((id) => id !== sceneId));
  }

  // Verschiebt eine Szene um eine Position nach oben/unten.
  async function moveScene(index: number, dir: -1 | 1) {
    if (!selected) return;
    const current = [...(selected.order ?? [])];
    const target = index + dir;
    if (target < 0 || target >= current.length) return;
    [current[index], current[target]] = [current[target], current[index]];
    await saveOrder(current);
  }

  return (
    <div className="flex h-full">
      <EntityListColumn
        icon={<BookOpen size={14} className="text-zinc-500" />}
        label="Kapitel"
        items={chapters}
        selectedId={selectedId}
        onSelect={select}
        onCreate={() => setCreateOpen(true)}
        createTitle="Neues Kapitel"
        emptyText="Noch keine Kapitel."
        renderSubtitle={(c) => (c.order?.length ?? 0) > 0 ? <div className="text-xs text-zinc-500 truncate">{c.order!.length} Szenen</div> : null}
      />

      {/* Rechte Spalte: Detail + Szenen */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-zinc-500 text-sm">Wähle ein Kapitel.</p>
        ) : (
          <>
            <EntityDetailHeader
              title={selected.title}
              entityLabel="Kapitel"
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
            <div className="mt-4 space-y-1.5">
              <InlineField label="Titel" value={editing ? (drafts.title ?? selected.title) : selected.title} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, title: v }))} />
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
              storyPath={storyPath}
              onChange={saveImages}
              onPickPool={onPickImagePool}
              onLoading={onImagePoolLoading}
            />

            {/* Szenen des Kapitels (geordnete Liste) */}
            <div className="mt-6">
              <div className="flex items-center gap-2 mb-2">
                <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide">
                  Szenen ({scenes.length})
                </h2>
                <div className="ml-auto w-48">
                  <Dropdown
                    value=""
                    options={unassignedScenes.map((s) => ({
                      value: s.id,
                      label: s.title || s.id,
                    }))}
                    onChange={(id) => addScene(id)}
                    placeholder="Szene hinzufügen…"
                    showEmptyOption={false}
                    className="w-full"
                  />
                </div>
              </div>
              {scenes.length === 0 ? (
                <p className="text-sm text-zinc-600">
                  Diesem Kapitel sind noch keine Szenen zugeordnet. Füge oben eine Szene hinzu.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {scenes.map((s, index) => (
                    <div
                      key={s.id}
                      className="flex items-center gap-2 border border-zinc-800 rounded-lg px-3 py-2 hover:border-zinc-600 transition-colors"
                    >
                      <span className="text-xs text-zinc-600 w-5 shrink-0 text-right">
                        {index + 1}
                      </span>
                      <BookOpen size={13} className="text-sky-400 shrink-0" />
                      <span className="text-sm font-medium text-zinc-200 flex-1 truncate">
                        {s.title}
                      </span>
                      {s.event && (
                        <span className="text-[10px] text-zinc-500 shrink-0">
                          {s.event}
                        </span>
                      )}
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          onClick={() => moveScene(index, -1)}
                          disabled={index === 0 || saving}
                          title="Nach oben"
                          className="text-zinc-500 hover:text-zinc-200 disabled:opacity-30 p-1 rounded hover:bg-zinc-800"
                        >
                          <ChevronUp size={14} />
                        </button>
                        <button
                          onClick={() => moveScene(index, 1)}
                          disabled={index === scenes.length - 1 || saving}
                          title="Nach unten"
                          className="text-zinc-500 hover:text-zinc-200 disabled:opacity-30 p-1 rounded hover:bg-zinc-800"
                        >
                          <ChevronDown size={14} />
                        </button>
                        <button
                          onClick={() => removeScene(s.id)}
                          disabled={saving}
                          title="Aus Kapitel entfernen"
                          className="text-zinc-500 hover:text-red-400 disabled:opacity-30 p-1 rounded hover:bg-zinc-800"
                        >
                          <X size={14} />
                        </button>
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
          title={`${selected.title} — Beschreibung`}
          initialBody={bodies[selected.id] ?? ""}
          onSave={saveBody}
          onClose={() => setEditorOpen(false)}
        />
      )}

      {/* Neues-Kapitel-Modal */}
      {createOpen && (
        <EntityModal
          title="Neues Kapitel"
          prefix="chap"
          type="chapter"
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
