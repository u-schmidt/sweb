/** ConceptsPage — Master-Detail: Konzepte-Liste links, Detail rechts.
 *  Concept = flexibler Restkorb (alles was nicht Chapter/Scene/Location/Event/
 *  Character ist). Der Subtyp `kind` ist frei vergebbar (species, technology,
 *  rule, ...): die UI schlägt bekannte Werte vor (Autocomplete), erlaubt aber
 *  Freitext. In v1 keine Verknüpfungen — nur Titel, kind, Notizen, Bilder. */

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Lightbulb, Pencil, ExternalLink, Plus, Trash2 } from "lucide-react";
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
// controlled input: die Drafts liegen zentral in ConceptsPage, "Fertig"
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
        <span className="text-zinc-500 w-24 shrink-0">Typ:</span>
        {value ? (
          <span className="text-xs text-amber-400 border border-amber-500/40 rounded px-1.5 py-0.5">
            {value}
          </span>
        ) : (
          <span className="text-zinc-400">—</span>
        )}
      </div>
    );
  }

  const filtered = suggestions.filter((s) =>
    s.toLowerCase().includes(value.toLowerCase())
  );

  return (
    <div className="flex items-center gap-2 text-sm relative">
      <span className="text-zinc-500 w-24 shrink-0">Typ:</span>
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
          className="w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100 focus:border-zinc-500 outline-none"
        />
        {showSuggestions && filtered.length > 0 && (
          <div className="absolute left-0 right-0 top-full mt-1 z-20 border border-zinc-700 bg-zinc-900 rounded shadow-lg max-h-40 overflow-auto">
            {filtered.map((s) => (
              <button
                key={s}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(s);
                  setShowSuggestions(false);
                }}
                className="w-full text-left px-2 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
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

export default function ConceptsPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange }: Props) {
  const concepts = entities.filter((e) => e.type === "concept");
  const [selectedId, setSelectedId] = useState<string | null>(
    concepts[0]?.id ?? null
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

  const selected = concepts.find((c) => c.id === selectedId) ?? null;
  const body = selected ? (bodies[selected.id] ?? "") : "";

  // Alle bekannten kinds (für Autocomplete), dedupliziert und sortiert.
  const knownKinds = Array.from(
    new Set(concepts.map((c) => c.kind).filter((k): k is string => !!k))
  ).sort();

  // Beim Wechsel des Konzepts: Edit-Modus + Drafts zurücksetzen.
  function selectConcept(id: string) {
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
      kind: selected.kind ?? "",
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
        kind: (drafts.kind ?? "").trim() ? drafts.kind : undefined,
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

  // Löscht das gewählte Konzept (2-Stufen-Bestätigung).
  async function deleteConcept() {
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
      {/* Linke Spalte: Konzepte-Liste */}
      <div className="w-64 shrink-0 border-r border-zinc-800 overflow-auto">
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2">
          <Lightbulb size={14} className="text-zinc-500" />
          <span className="text-sm font-semibold text-zinc-200">Konzepte</span>
          <span className="text-xs text-zinc-600 ml-auto">{concepts.length}</span>
          <button
            onClick={() => setCreateOpen(true)}
            title="Neues Konzept"
            className="text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 p-1 rounded transition-colors"
          >
            <Plus size={14} />
          </button>
        </div>
        {concepts.length === 0 && (
          <p className="p-4 text-sm text-zinc-500">Noch keine Konzepte.</p>
        )}
        {concepts.map((c) => {
          const active = c.id === selectedId;
          return (
            <button
              key={c.id}
              onClick={() => selectConcept(c.id)}
              className={`w-full text-left px-4 py-2.5 border-b border-zinc-800/50 transition-colors ${
                active
                  ? "bg-zinc-900 text-zinc-100"
                  : "text-zinc-400 hover:bg-zinc-900/50 hover:text-zinc-200"
              }`}
            >
              <div className="text-sm font-medium">{c.title}</div>
              {c.kind && (
                <div className="text-xs text-amber-400/80 truncate">{c.kind}</div>
              )}
            </button>
          );
        })}
      </div>

      {/* Rechte Spalte: Detail */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-zinc-500 text-sm">Wähle ein Konzept.</p>
        ) : (
          <>
            {/* Titel + Edit-Buttons */}
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight">{selected.title}</h1>
              {confirmDelete ? (
                <div className="ml-auto flex items-center gap-2">
                  <span className="text-xs text-red-400">Wirklich löschen?</span>
                  <button
                    onClick={deleteConcept}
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
                    title="Konzept löschen"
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
              <KindField
                value={editing ? (drafts.kind ?? "") : (selected.kind ?? "")}
                suggestions={knownKinds}
                editing={editing}
                onChange={(v) => setDrafts((d) => ({ ...d, kind: v }))}
              />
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
