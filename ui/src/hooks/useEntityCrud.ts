/** useEntityCrud — gemeinsame CRUD-Zustandsmaschine für die "einfachen"
 *  Master-Detail-Sichten (Character/Location/Chapter/Concept/Storyline):
 *  Auswahl, Inline-Edit-Drafts, Body-Editor, Bilder, Löschen (2-Stufen).
 *
 *  War vorher in jeder der 5 Seiten separat implementiert (copy-paste) — mit
 *  demselben Bug überall: Wechselte man während offener Inline-Edits die
 *  Auswahl, gingen die Drafts kommentarlos verloren. `select()` fragt jetzt
 *  nach, wenn ungespeicherte Änderungen offen sind.
 */

import { useEffect, useState } from "react";
import { invoke } from "../runtime/tauri";
import type { Entity } from "../types";

export interface UseEntityCrudArgs {
  entities: Entity[];
  entityType: string;
  bodies: Record<string, string>;
  storyPath: string;
  onReload: () => Promise<void>;
  onFocusChange?: (id: string | null) => void;
  // Baut die initialen Drafts aus der Entity (beim Start des Edit-Modus).
  buildDrafts: (entity: Entity) => Record<string, string>;
  // Wendet die Drafts beim Speichern auf die Entity an. Entscheidet pro Feld,
  // ob ein leerer Draft-String zu `undefined` wird (optionale Felder) oder
  // erhalten bleibt (z.B. Titel).
  applyDrafts: (entity: Entity, drafts: Record<string, string>) => Entity;
  // Cross-View-Deep-Link: wenn gesetzt (und ein Item mit dieser ID existiert),
  // wird es sofort ausgewählt — z.B. wenn man von der Orte-Detailseite auf
  // eine verknüpfte Szene klickt und dabei zur Szenen-Sicht wechselt.
  focusRequestId?: string | null;
  onConsumeFocusRequest?: () => void;
  // Zuletzt gewählte ID dieser Sicht (von App.tsx über onFocusChange gemerkt),
  // greift beim Mount nur, wenn kein focusRequestId ansteht — so bleibt die
  // Auswahl beim Zurückwechseln zu einer Sicht erhalten, statt immer wieder
  // auf das erste Element zurückzufallen.
  initialSelectedId?: string | null;
}

export function useEntityCrud({
  entities,
  entityType,
  bodies,
  storyPath,
  onReload,
  onFocusChange,
  buildDrafts,
  applyDrafts,
  focusRequestId,
  onConsumeFocusRequest,
  initialSelectedId,
}: UseEntityCrudArgs) {
  const items = entities.filter((e) => e.type === entityType);
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (focusRequestId && items.some((i) => i.id === focusRequestId)) return focusRequestId;
    if (initialSelectedId && items.some((i) => i.id === initialSelectedId)) return initialSelectedId;
    return items[0]?.id ?? null;
  });
  const [editing, setEditing] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const selected = items.find((i) => i.id === selectedId) ?? null;
  const body = selected ? bodies[selected.id] ?? "" : "";

  // Beim Mount die initiale Auswahl dem Chat-Kontext melden.
  useEffect(() => {
    if (selectedId) onFocusChange?.(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Deckt den Fall ab, dass die Seite schon gemountet ist und ein neuer
  // Deep-Link eintrifft (der useState-Initializer greift nur beim Mount).
  useEffect(() => {
    if (focusRequestId && items.some((i) => i.id === focusRequestId)) {
      setSelectedId(focusRequestId);
      setEditing(false);
      setDrafts({});
      onFocusChange?.(focusRequestId);
      onConsumeFocusRequest?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequestId]);

  // `startEditing` seedet `drafts` sofort mit ALLEN Feldern (buildDrafts) —
  // ein leeres/nicht-leeres `drafts`-Objekt sagt also nichts darüber aus, ob
  // der Nutzer tatsächlich etwas geändert hat. Deshalb `editBaseline`: der
  // Draft-Stand direkt beim Start des Edit-Modus, zum Vergleich.
  const [editBaseline, setEditBaseline] = useState<Record<string, string>>({});
  const isDirty =
    editing && Object.keys(drafts).some((k) => drafts[k] !== editBaseline[k]);

  // Fragt nach, wenn gerade ungespeicherte Änderungen offen sind. true = darf verwerfen.
  function guardDiscard(): boolean {
    if (!isDirty) return true;
    return window.confirm("Ungespeicherte Änderungen verwerfen?");
  }

  function select(id: string) {
    if (id === selectedId) return;
    if (!guardDiscard()) return;
    setSelectedId(id);
    setEditing(false);
    setDrafts({});
    setEditorOpen(false);
    setConfirmDelete(false);
    setError(null);
    onFocusChange?.(id);
  }

  function startEditing() {
    if (!selected) return;
    const base = buildDrafts(selected);
    setDrafts(base);
    setEditBaseline(base);
    setEditing(true);
  }

  async function finishEditing() {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      const updated = applyDrafts(selected, drafts);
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

  // Löscht die gewählte Entität (2-Stufen-Bestätigung liegt beim Aufrufer).
  async function deleteSelected() {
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

  return {
    items,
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
  };
}
