/** LocationsPage — Master-Detail: Orte-Liste links, Detail + Szenen rechts.
 *  Editierfunktion (2 Ebenen): Inline-Edit der kurzen Metadaten (Titel, Parent)
 *  + "Open in Editor" für den langen Markdown-Body. Gleiche Struktur wie
 *  CharactersPage — verifiziert das generische Editing-Muster für weitere
 *  Entitäten (Schritt: Location vor der komplexen Szenen-Sicht). */

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { MapPin, BookOpen, FolderTree, Pencil, ExternalLink, Plus, Trash2 } from "lucide-react";
import type { Entity } from "../types";
import MarkdownEditor from "./MarkdownEditor";
import EntityModal from "./EntityModal";
import ImagesSection from "./ImagesSection";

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
// controlled input: die Drafts liegen zentral in LocationsPage, "Fertig"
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

export default function LocationsPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange }: Props) {
  const locations = entities.filter((e) => e.type === "location");
  const [selectedId, setSelectedId] = useState<string | null>(
    locations[0]?.id ?? null
  );
  const [editing, setEditing] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const selected = locations.find((l) => l.id === selectedId) ?? null;
  const body = selected ? (bodies[selected.id] ?? "") : "";

  // Beim Mount die initiale Auswahl dem Chat-Kontext melden.
  useEffect(() => {
    if (selectedId) onFocusChange?.(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  function selectLocation(id: string) {
    setSelectedId(id);
    setEditing(false);
    setEditorOpen(false);
    setDrafts({});
    onFocusChange?.(id);
  }

  function startEditing() {
    if (!selected) return;
    setDrafts({
      title: selected.title,
      parent: selected.parent ?? "",
    });
    setEditing(true);
  }

  async function finishEditing() {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      const updated: Entity = {
        ...selected,
        title: drafts.title ?? selected.title,
        parent: (drafts.parent ?? "").trim() ? drafts.parent : undefined,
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

  // Löscht den gewählten Ort (2-Stufen-Bestätigung).
  async function deleteLocation() {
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

  // Speichert die Bilder-Referenzen (Hashes) eines Orts.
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

  return (
    <div className="flex h-full">
      {/* Linke Spalte: Orte-Liste */}
      <div className="w-64 shrink-0 border-r border-zinc-800 overflow-auto">
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2">
          <MapPin size={14} className="text-zinc-500" />
          <span className="text-sm font-semibold text-zinc-200">Orte</span>
          <span className="text-xs text-zinc-600 ml-auto">{locations.length}</span>
          <button
            onClick={() => setCreateOpen(true)}
            title="Neuer Ort"
            className="text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 p-1 rounded transition-colors"
          >
            <Plus size={14} />
          </button>
        </div>
        {locations.length === 0 && (
          <p className="p-4 text-sm text-zinc-500">Noch keine Orte.</p>
        )}
        {locations.map((l) => {
          const active = l.id === selectedId;
          const sub = l.parent
            ? locations.find((x) => x.id === l.parent)?.title ?? l.parent
            : null;
          return (
            <button
              key={l.id}
              onClick={() => selectLocation(l.id)}
              className={`w-full text-left px-4 py-2.5 border-b border-zinc-800/50 transition-colors ${
                active
                  ? "bg-zinc-900 text-zinc-100"
                  : "text-zinc-400 hover:bg-zinc-900/50 hover:text-zinc-200"
              }`}
            >
              <div className="text-sm font-medium">{l.title}</div>
              {sub && (
                <div className="text-xs text-zinc-500 truncate">in {sub}</div>
              )}
            </button>
          );
        })}
      </div>

      {/* Rechte Spalte: Detail + Beziehungen */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-zinc-500 text-sm">Wähle einen Ort.</p>
        ) : (
          <>
            {/* Titel + Edit-Buttons */}
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight">{selected.title}</h1>
              {confirmDelete ? (
                <div className="ml-auto flex items-center gap-2">
                  <span className="text-xs text-red-400">Wirklich löschen?</span>
                  <button
                    onClick={deleteLocation}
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
                    title="Ort löschen"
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
