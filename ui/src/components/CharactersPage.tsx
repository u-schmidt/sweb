/** CharactersPage — Master-Detail: Charaktere-Liste links, Detail + Szenen rechts.
 *  Editierfunktion (2 Ebenen): Inline-Edit der kurzen Metadaten + "Open in Editor"
 *  für den langen Markdown-Body. CRUD-Zustand kommt aus useEntityCrud (geteilt
 *  mit LocationsPage/ChaptersPage/ConceptsPage/StorylinesPage). */

import { useEffect, useState } from "react";
import { Users, BookOpen, ExternalLink, Link2, Plus, Route, X } from "lucide-react";
import type { Entity } from "../types";
import { invoke } from "../runtime/tauri";
import MarkdownEditor from "./MarkdownEditor";
import EntityModal from "./EntityModal";
import ImagesSection from "./ImagesSection";
import InlineField from "./shared/InlineField";
import EntityListColumn from "./shared/EntityListColumn";
import EntityDetailHeader from "./shared/EntityDetailHeader";
import EntityPickerField from "./shared/EntityPickerField";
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
  onShowPath?: (id: string) => void;
  focusRequestId?: string | null;
  onConsumeFocusRequest?: () => void;
  initialSelectedId?: string | null;
}

export default function CharactersPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange, onNavigateToEntity, onOpenEditor, onShowPath, focusRequestId, onConsumeFocusRequest, initialSelectedId }: Props) {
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

  // "Beziehung hinzufügen"-Formular — bewusst außerhalb des Titel/Rolle/Art-
  // Inline-Edit-Modus (wie ImagesSection/saveImages), damit man Beziehungen
  // pflegen kann, ohne den Charakter insgesamt in den Edit-Modus zu schalten.
  const [addingRelationship, setAddingRelationship] = useState(false);
  const [newRelationTarget, setNewRelationTarget] = useState("");
  const [newRelationLabel, setNewRelationLabel] = useState("");
  const [newRelationReverseLabel, setNewRelationReverseLabel] = useState("");
  useEffect(() => {
    setAddingRelationship(false);
    setNewRelationTarget("");
    setNewRelationLabel("");
    setNewRelationReverseLabel("");
  }, [selectedId]);

  // Beziehungen werden nur auf EINER Seite gespeichert (auf der Entität, an
  // der sie angelegt wurden) — hier auf beide betroffenen Charakterseiten
  // vereinheitlicht: eigene Einträge (relationships) + Einträge ANDERER
  // Charaktere, die auf den gewählten Charakter zeigen (Backlink, analog zu
  // den Szenen-Backlinks oben).
  const relationshipEntries = selected
    ? characters.flatMap((c) =>
        (c.relationships ?? [])
          .filter((r) => (c.id === selected.id) !== (r.target === selected.id)) // XOR: genau eine Seite ist der gewählte Charakter
          .map((r) => {
            // otherId/otherTitle sind für Anzeige + Navigation (die jeweils
            // ANDERE Seite aus Sicht von `selected`); relationshipTarget ist
            // IMMER r.target — das braucht removeRelationship, um den Eintrag
            // im relationships-Array des Owners wiederzufinden. Bei einem
            // Backlink (c ist Owner, nicht selected) sind das zwei
            // verschiedene IDs: otherId zeigt auf den Owner (c), aber
            // r.target zeigt auf `selected` selbst.
            const otherId = c.id === selected.id ? r.target : c.id;
            const otherTitle = characters.find((x) => x.id === otherId)?.title ?? otherId;
            // Auf der eigenen Seite (c === selected, ich bin Besitzer) gilt
            // `label` (meine Rolle in der Beziehung); beim Backlink gilt
            // `reverse_label` — fällt auf `label` zurück, wenn die Beziehung
            // symmetrisch ist (z.B. "Geschwister") und kein Gegenlabel gesetzt wurde.
            const label = c.id === selected.id ? r.label : r.reverse_label || r.label;
            return { ownerId: c.id, relationshipTarget: r.target, otherId, otherTitle, label };
          })
      )
    : [];

  // Entfernt eine Beziehung von der Entität, die sie tatsächlich besitzt
  // (ownerId) — das kann der gewählte Charakter selbst sein ODER der andere,
  // je nachdem, wer den Eintrag ursprünglich angelegt hat. `target` ist immer
  // der rohe relationships[].target-Wert des zu entfernenden Eintrags.
  async function removeRelationship(ownerId: string, target: string) {
    const owner = entities.find((e) => e.id === ownerId);
    if (!owner) return;
    setSaving(true);
    setError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...owner, relationships: (owner.relationships ?? []).filter((r) => r.target !== target) },
        body: bodies[owner.id] ?? "",
      });
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  // Neue Einträge werden immer auf dem gerade gewählten Charakter angelegt.
  async function addRelationship() {
    if (!selected || !newRelationTarget || !newRelationLabel.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: {
          ...selected,
          relationships: [
            ...(selected.relationships ?? []),
            {
              target: newRelationTarget,
              label: newRelationLabel.trim(),
              reverse_label: newRelationReverseLabel.trim() || undefined,
            },
          ],
        },
        body: bodies[selected.id] ?? "",
      });
      setAddingRelationship(false);
      setNewRelationTarget("");
      setNewRelationLabel("");
      setNewRelationReverseLabel("");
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
                <button
                  onClick={() => onShowPath?.(selected.id)}
                  className="text-[11px] text-ink-muted hover:text-ink-secondary inline-flex items-center gap-1"
                >
                  <Route size={11} />
                  Pfad anzeigen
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

            {/* Beziehungen zu anderen Charakteren (benannt, z.B. "Mentor von") */}
            <div className="mt-4">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-ink-muted shrink-0">Beziehungen:</span>
                {relationshipEntries.length === 0 && !addingRelationship && (
                  <span className="text-xs text-ink-faint">Keine.</span>
                )}
                {relationshipEntries.map((r) => (
                  <span
                    key={`${r.ownerId}-${r.otherId}`}
                    className="text-xs pl-2 pr-1.5 py-1 rounded-full border border-line bg-surface-1 inline-flex items-center gap-1.5"
                  >
                    <Link2 size={11} className="text-pink-400 shrink-0" />
                    <button onClick={() => onNavigateToEntity?.("characters", r.otherId)} className="text-ink hover:underline">
                      {r.otherTitle}
                    </button>
                    <span className="text-ink-muted">— {r.label}</span>
                    <button onClick={() => removeRelationship(r.ownerId, r.relationshipTarget)} title="Entfernen" className="text-ink-faint hover:opacity-70">
                      <X size={11} />
                    </button>
                  </span>
                ))}
                {!addingRelationship && (
                  <button
                    onClick={() => setAddingRelationship(true)}
                    className="text-xs px-2 py-1 rounded-full border border-dashed border-line-strong text-ink-secondary hover:border-ink-muted hover:text-ink inline-flex items-center gap-1"
                  >
                    <Plus size={11} />
                    Beziehung
                  </button>
                )}
              </div>

              {addingRelationship && (
                <div className="mt-2 border border-line rounded-lg p-2.5 space-y-2">
                  <EntityPickerField
                    label="Charakter"
                    value={newRelationTarget}
                    editing
                    options={characters.filter((c) => c.id !== selected.id).map((c) => ({ id: c.id, title: c.title }))}
                    onChange={setNewRelationTarget}
                  />
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-ink-muted w-24 shrink-0">Label:</span>
                    <input
                      value={newRelationLabel}
                      onChange={(e) => setNewRelationLabel(e.target.value)}
                      placeholder="z.B. Mentor von"
                      className="flex-1 bg-surface-0 border border-line-strong rounded px-2 py-1 text-sm text-ink placeholder:text-ink-faint outline-none focus:border-ink-muted"
                    />
                  </div>
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-ink-muted w-24 shrink-0">Rückrichtung:</span>
                    <input
                      value={newRelationReverseLabel}
                      onChange={(e) => setNewRelationReverseLabel(e.target.value)}
                      placeholder="optional, z.B. Schüler von"
                      className="flex-1 bg-surface-0 border border-line-strong rounded px-2 py-1 text-sm text-ink placeholder:text-ink-faint outline-none focus:border-ink-muted"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button onClick={() => setAddingRelationship(false)} className="text-xs text-ink-muted hover:text-ink px-2 py-1.5">
                      Abbrechen
                    </button>
                    <button
                      onClick={addRelationship}
                      disabled={!newRelationTarget || !newRelationLabel.trim()}
                      className="text-xs bg-zinc-200 hover:bg-white text-zinc-900 px-3 py-1.5 rounded font-medium disabled:opacity-50 shrink-0"
                    >
                      Hinzufügen
                    </button>
                  </div>
                </div>
              )}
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
