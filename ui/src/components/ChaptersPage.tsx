/** ChaptersPage — Master-Detail: Kapitel-Liste links, Detail + Szenen rechts.
 *  Editierfunktion (2 Ebenen): Inline-Edit der kurzen Metadaten (Titel, order)
 *  + "Open in Editor" für den langen Markdown-Body. Gleiche Struktur wie
 *  CharactersPage/LocationsPage — verifiziert das generische Editing-Muster
 *  für die Chapter-Entität. */

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BookOpen, Pencil, ExternalLink, Plus, Trash2, ChevronUp, ChevronDown, X } from "lucide-react";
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
// controlled input: die Drafts liegen zentral in ChaptersPage, "Fertig"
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

export default function ChaptersPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange }: Props) {
  const chapters = entities.filter((e) => e.type === "chapter");
  const [selectedId, setSelectedId] = useState<string | null>(
    chapters[0]?.id ?? null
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

  const selected = chapters.find((c) => c.id === selectedId) ?? null;
  const body = selected ? (bodies[selected.id] ?? "") : "";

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

  // Beim Wechsel des Kapitels: Edit-Modus + Drafts zurücksetzen.
  function selectChapter(id: string) {
    setSelectedId(id);
    setEditing(false);
    setEditorOpen(false);
    setDrafts({});
    onFocusChange?.(id);
  }

  // "Bearbeiten": Drafts aus der aktuellen Entity initialisieren.
  function startEditing() {
    if (!selected) return;
    setDrafts({
      title: selected.title,
    });
    setEditing(true);
  }

  // "Fertig": alle Drafts sammeln, einmal speichern, Edit-Modus beenden.
  async function finishEditing() {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      const updated: Entity = {
        ...selected,
        title: drafts.title ?? selected.title,
      };
      await invoke("update_entity", {
        path: storyPath,
        entity: updated,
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

  // Schreibt die neue order-Liste ins Chapter UND hält scene.chapter synchron.
  // `order` ist die Wahrheit; scene.chapter wird als Cache mitgezogen, damit
  // andere Sichten (z.B. CharactersPage) die Zugehörigkeit weiter anzeigen.
  async function saveOrder(newOrder: string[]) {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      // 1) Chapter.order aktualisieren.
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...selected, order: newOrder },
        body: bodies[selected.id] ?? "",
      });
      // 2) scene.chapter für alle betroffenen Szenen synchron halten:
      //    - Szenen in der neuen Liste -> chapter = selected.id
      //    - Szenen, die vorher hier waren, aber rausgeflogen -> chapter = undefined
      const newSet = new Set(newOrder);
      const toAssign = allScenes.filter((s) => newSet.has(s.id));
      const toUnassign = allScenes.filter(
        (s) => s.chapter === selected.id && !newSet.has(s.id)
      );
      for (const s of toAssign) {
        if (s.chapter !== selected.id) {
          await invoke("update_entity", {
            path: storyPath,
            entity: { ...s, chapter: selected.id },
            body: bodies[s.id] ?? "",
          });
        }
      }
      for (const s of toUnassign) {
        await invoke("update_entity", {
          path: storyPath,
          entity: { ...s, chapter: undefined },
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
      throw e; // an den MarkdownEditor weiterreichen (zeigt den Fehler dort)
    } finally {
      setSaving(false);
    }
  }

  // Speichert die Bilder-Referenzen (Hashes) einer Entität.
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

  // Löscht das gewählte Kapitel (2-Stufen-Bestätigung).
  async function deleteChapter() {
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
      {/* Linke Spalte: Kapitel-Liste */}
      <div className="w-64 shrink-0 border-r border-zinc-800 overflow-auto">
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2">
          <BookOpen size={14} className="text-zinc-500" />
          <span className="text-sm font-semibold text-zinc-200">Kapitel</span>
          <span className="text-xs text-zinc-600 ml-auto">{chapters.length}</span>
          <button
            onClick={() => setCreateOpen(true)}
            title="Neues Kapitel"
            className="text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 p-1 rounded transition-colors"
          >
            <Plus size={14} />
          </button>
        </div>
        {chapters.length === 0 && (
          <p className="p-4 text-sm text-zinc-500">Noch keine Kapitel.</p>
        )}
        {chapters.map((c) => {
          const active = c.id === selectedId;
          return (
            <button
              key={c.id}
              onClick={() => selectChapter(c.id)}
              className={`w-full text-left px-4 py-2.5 border-b border-zinc-800/50 transition-colors ${
                active
                  ? "bg-zinc-900 text-zinc-100"
                  : "text-zinc-400 hover:bg-zinc-900/50 hover:text-zinc-200"
              }`}
            >
              <div className="text-sm font-medium">{c.title}</div>
              {c.order && c.order.length > 0 && (
                <div className="text-xs text-zinc-500 truncate">
                  {c.order.length} Szenen
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Rechte Spalte: Detail + Szenen */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-zinc-500 text-sm">Wähle ein Kapitel.</p>
        ) : (
          <>
            {/* Titel + Edit-Buttons */}
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight">{selected.title}</h1>
              {confirmDelete ? (
                <div className="ml-auto flex items-center gap-2">
                  <span className="text-xs text-red-400">Wirklich löschen?</span>
                  <button
                    onClick={deleteChapter}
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
                    title="Kapitel löschen"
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
          title={`${selected.title} — Notizen`}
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
