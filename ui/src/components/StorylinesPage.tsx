/** StorylinesPage — Master-Detail: Storylines-Liste links, Detail rechts.
 *  Storyline = "Story-in-Story", thematischer Bogen (nicht an einen einzelnen
 *  Charakter gebunden). Bündelt Szenen + Charaktere. Anders als beim Kapitel
 *  geht es hier NICHT um Reihenfolge, nur um Zugehörigkeit.
 *
 *  Datenmodell: `Storyline.scenes`/`characters` sind die Wahrheit. Das
 *  `scene.storylines`-Feld wird als synchroner Cache mitgezogen, damit andere
 *  Sichten die Zugehörigkeit weiter anzeigen. */

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { GitBranch, Pencil, ExternalLink, Plus, Trash2, X } from "lucide-react";
import type { Entity } from "../types";
import MarkdownEditor from "./MarkdownEditor";
import EntityModal from "./EntityModal";
import ImagesSection from "./ImagesSection";
import Dropdown from "./Dropdown";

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

// Inline-Feld als EIGENE Top-Level-Komponente (NICHT verschachtelt) — ein
// verschachteltes Feld würde bei jedem Re-Render der Parent als neuer Typ
// erzeugt und von React remountet (draft-State ginge verloren). Reiner
// controlled input: die Drafts liegen zentral in StorylinesPage, "Fertig"
// sammelt und speichert sie einmal explizit (kein onBlur-Race).
function InlineField({
  label,
  value,
  editing,
  onChange,
}: {
  label: string;
  value: string;
  editing: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-zinc-500 w-24 shrink-0">{label}:</span>
      {editing ? (
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="flex-1 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100 focus:border-zinc-500 outline-none"
        />
      ) : (
        <span className="text-zinc-400">{value || "—"}</span>
      )}
    </div>
  );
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

export default function StorylinesPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange }: Props) {
  const storylines = entities.filter((e) => e.type === "storyline");
  const [selectedId, setSelectedId] = useState<string | null>(
    storylines[0]?.id ?? null
  );

  // Beim Mount die initiale Auswahl dem Chat-Kontext melden.
  useEffect(() => {
    if (selectedId) onFocusChange?.(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [editing, setEditing] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const selected = storylines.find((c) => c.id === selectedId) ?? null;
  const body = selected ? (bodies[selected.id] ?? "") : "";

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

  // Beim Wechsel der Storyline: Edit-Modus + Drafts zurücksetzen.
  function selectStoryline(id: string) {
    setSelectedId(id);
    setEditing(false);
    setEditorOpen(false);
    setDrafts({});
    onFocusChange?.(id);
  }

  function startEditing() {
    if (!selected) return;
    setDrafts({ title: selected.title });
    setEditing(true);
  }

  async function finishEditing() {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...selected, title: drafts.title ?? selected.title },
        body: bodies[selected.id] ?? "",
      });
      setEditing(false);
      setDrafts({});
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  // Schreibt die neue Szenen-Liste ins Storyline UND hält scene.storylines
  // synchron (Cache). `scenes` ist die Wahrheit.
  async function saveScenes(newScenes: string[]) {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...selected, scenes: newScenes },
        body: bodies[selected.id] ?? "",
      });
      const newSet = new Set(newScenes);
      // scene.storylines für alle betroffenen Szenen aktualisieren.
      const toAdd = allScenes.filter((s) => newSet.has(s.id));
      const toRemove = allScenes.filter(
        (s) => (s.storylines ?? []).includes(selected.id) && !newSet.has(s.id)
      );
      for (const s of toAdd) {
        const list = s.storylines ?? [];
        if (!list.includes(selected.id)) {
          await invoke("update_entity", {
            path: storyPath,
            entity: { ...s, storylines: [...list, selected.id] },
            body: bodies[s.id] ?? "",
          });
        }
      }
      for (const s of toRemove) {
        const list = (s.storylines ?? []).filter((id) => id !== selected.id);
        await invoke("update_entity", {
          path: storyPath,
          entity: { ...s, storylines: list },
          body: bodies[s.id] ?? "",
        });
      }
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

  // Speichert den Body via update_entity (Entity unverändert, nur Body neu).
  async function saveBody(newBody: string) {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: selected,
        body: newBody,
      });
      await onReload();
    } catch (e) {
      setError(String(e));
      throw e;
    } finally {
      setSaving(false);
    }
  }

  async function saveImages(newImages: string[]) {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...selected, images: newImages },
        body: bodies[selected.id] ?? "",
      });
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  async function deleteStoryline() {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      await invoke("delete_entity", { path: storyPath, id: selected.id });
      setConfirmDelete(false);
      setSelectedId(null);
      await onReload();
    } catch (e) {
      setError(String(e));
      setConfirmDelete(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex h-full">
      {/* Linke Spalte: Storylines-Liste */}
      <div className="w-64 shrink-0 border-r border-zinc-800 overflow-auto">
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2">
          <GitBranch size={14} className="text-zinc-500" />
          <span className="text-sm font-semibold text-zinc-200">Storylines</span>
          <span className="text-xs text-zinc-600 ml-auto">{storylines.length}</span>
          <button
            onClick={() => setCreateOpen(true)}
            title="Neue Storyline"
            className="text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 p-1 rounded transition-colors"
          >
            <Plus size={14} />
          </button>
        </div>
        {storylines.length === 0 && (
          <p className="p-4 text-sm text-zinc-500">Noch keine Storylines.</p>
        )}
        {storylines.map((sl) => {
          const active = sl.id === selectedId;
          return (
            <button
              key={sl.id}
              onClick={() => selectStoryline(sl.id)}
              className={`w-full text-left px-4 py-2.5 border-b border-zinc-800/50 transition-colors ${
                active
                  ? "bg-zinc-900 text-zinc-100"
                  : "text-zinc-400 hover:bg-zinc-900/50 hover:text-zinc-200"
              }`}
            >
              <div className="text-sm font-medium">{sl.title}</div>
              {(sl.scenes?.length ?? 0) > 0 && (
                <div className="text-xs text-zinc-500 truncate">
                  {sl.scenes?.length} Szenen
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Rechte Spalte: Detail */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-zinc-500 text-sm">Wähle eine Storyline.</p>
        ) : (
          <>
            {/* Titel + Edit-Buttons */}
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight">{selected.title}</h1>
              {confirmDelete ? (
                <div className="ml-auto flex items-center gap-2">
                  <span className="text-xs text-red-400">Wirklich löschen?</span>
                  <button
                    onClick={deleteStoryline}
                    disabled={saving}
                    className="text-xs bg-red-600 hover:bg-red-500 text-white px-2 py-1 rounded disabled:opacity-50"
                  >
                    Ja, löschen
                  </button>
                  <button
                    onClick={() => setConfirmDelete(false)}
                    className="text-xs text-zinc-400 hover:text-zinc-200 px-2 py-1"
                  >
                    Abbrechen
                  </button>
                </div>
              ) : (
                <>
                  <button
                    onClick={() => (editing ? finishEditing() : startEditing())}
                    disabled={saving}
                    className={`text-xs border px-2 py-1 rounded inline-flex items-center gap-1 transition-colors disabled:opacity-50 ${
                      editing
                        ? "border-zinc-400 text-zinc-100"
                        : "border-zinc-700 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
                    }`}
                  >
                    <Pencil size={12} />
                    {editing ? (saving ? "Speichern…" : "Fertig") : "Bearbeiten"}
                  </button>
                  <button
                    onClick={() => setEditorOpen(true)}
                    className="text-xs border border-zinc-700 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200 px-2 py-1 rounded inline-flex items-center gap-1"
                  >
                    <ExternalLink size={12} />
                    Editor
                  </button>
                  <button
                    onClick={() => setConfirmDelete(true)}
                    title="Storyline löschen"
                    className="text-xs border border-zinc-800 text-zinc-600 hover:text-red-400 hover:border-red-500/50 px-2 py-1 rounded inline-flex items-center gap-1 ml-auto"
                  >
                    <Trash2 size={12} />
                    Löschen
                  </button>
                </>
              )}
            </div>

            {/* Metadaten (inline editierbar) */}
            <div className="mt-4 space-y-1.5">
              <InlineField label="Titel" value={editing ? (drafts.title ?? selected.title) : selected.title} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, title: v }))} />
            </div>
            {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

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
