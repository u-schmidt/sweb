/** EventModal — Anlegen/Bearbeiten eines Events auf der Timeline. */

import { useState } from "react";
import { invoke } from "../runtime/tauri";
import { X, Trash2, CalendarClock, BookOpen } from "lucide-react";
import type { TimelineItem, Entity } from "../types";
import Dropdown, { type DropdownOption } from "./Dropdown";
import { STATUS_DROPDOWN_OPTIONS } from "../lib/statusMeta";
import MultiEntityPickerField from "./shared/MultiEntityPickerField";
import ConfirmDeleteInline from "./shared/ConfirmDeleteInline";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { slugify } from "../lib/slugify";

interface Props {
  storyPath: string;
  storySlug: string;
  items: TimelineItem[];      // für das "nach Element"-Dropdown (after) — nur Events
  scenes: Entity[];           // alle Szenen der Story (für die Szenen-Zuordnung)
  bodies: Record<string, string>; // id -> Body, zum Erhalt beim Umhängen einer Szene
  editing: Extract<TimelineItem, { type: "event" }> | null; // null = neues Event, sonst Bearbeiten-Modus
  initialAfter?: string;      // Vorausgewählter "Nach"-Wert bei neuem Event (von "+"-Klick auf der Achse)
  onClose: () => void;
  onSaved: () => void;        // nach dem Speichern neu laden
  onDeleted: () => void;      // nach dem Löschen neu laden
  onScenesChanged: () => void; // nach Szenen-Zuordnung neu laden (ohne Modal zu schließen)
}

// category-Feld mit Autocomplete: zeigt bekannte Kategorien als Vorschläge,
// erlaubt aber Freitext. Analog zu ConceptsPage's KindField.
function CategoryField({
  value,
  suggestions,
  onChange,
}: {
  value: string;
  suggestions: string[];
  onChange: (v: string) => void;
}) {
  const [showSuggestions, setShowSuggestions] = useState(false);
  const filtered = suggestions.filter((s) =>
    s.toLowerCase().includes(value.toLowerCase())
  );

  return (
    <div className="relative">
      <input
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setShowSuggestions(true);
        }}
        onFocus={() => setShowSuggestions(true)}
        onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
        placeholder="z.B. Politik, Beziehung, Mystery…"
        className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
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
  );
}

export default function EventModal({ storyPath, storySlug, items, scenes, bodies, editing, initialAfter, onClose, onSaved, onDeleted, onScenesChanged }: Props) {
  const isEdit = editing !== null;
  const [id, setId] = useState(editing ? editing.id : "");
  const [title, setTitle] = useState(editing ? editing.title : "");
  const [description, setDescription] = useState(
    editing && editing.type === "event" ? editing.description : ""
  );
  const [after, setAfter] = useState(editing ? editing.after : (initialAfter ?? ""));
  const [date, setDate] = useState(editing ? editing.date : "");
  const [importance, setImportance] = useState(editing ? editing.importance : 3);
  const [category, setCategory] = useState(editing ? editing.category : "");
  const [status, setStatus] = useState(editing ? editing.status : "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEscapeKey(onClose);

  // Welche Szenen aktuell diesem Event zugeordnet sind (per `scene.event`).
  // Lokal gehalten und nach jeder Änderung direkt aktualisiert, statt bei
  // jedem Reload aus `scenes` neu abzuleiten — vermeidet ein Flackern, falls
  // der Reload einen Moment braucht.
  const [attachedSceneIds, setAttachedSceneIds] = useState<string[]>(() =>
    editing ? scenes.filter((s) => s.event === editing.id).map((s) => s.id) : []
  );
  const [savingScenes, setSavingScenes] = useState(false);

  // Szenen-Optionen für die Zuordnung: alle Szenen der Story, Szenen, die
  // bereits an einem anderen Event hängen, bekommen einen Hinweis im Titel
  // (Auswahl hängt sie dann einfach um, statt eine Fehlermeldung zu zeigen).
  const sceneOptions = scenes.map((s) => {
    const otherEvent =
      s.event && s.event !== editing?.id
        ? items.find((i): i is Extract<TimelineItem, { type: "event" }> => i.type === "event" && i.id === s.event)
        : null;
    return {
      id: s.id,
      title: otherEvent ? `${s.title || s.id} (bei „${otherEvent.title}“)` : s.title || s.id,
    };
  });

  async function setAttachedScenes(ids: string[]) {
    if (!editing) return;
    const added = ids.filter((sid) => !attachedSceneIds.includes(sid));
    const removed = attachedSceneIds.filter((sid) => !ids.includes(sid));
    setSavingScenes(true);
    setError(null);
    try {
      for (const sceneId of added) {
        const scene = scenes.find((s) => s.id === sceneId);
        if (!scene) continue;
        await invoke("update_entity", {
          path: storyPath,
          entity: { ...scene, event: editing.id },
          body: bodies[sceneId] ?? "",
        });
      }
      for (const sceneId of removed) {
        const scene = scenes.find((s) => s.id === sceneId);
        if (!scene) continue;
        await invoke("update_entity", {
          path: storyPath,
          entity: { ...scene, event: undefined },
          body: bodies[sceneId] ?? "",
        });
      }
      setAttachedSceneIds(ids);
      onScenesChanged();
    } catch (e) {
      setError(String(e));
    } finally {
      setSavingScenes(false);
    }
  }

  // Bekannte Kategorien aller Events (für Autocomplete), dedupliziert + sortiert.
  const knownCategories = Array.from(
    new Set(
      items
        .filter((i): i is Extract<TimelineItem, { type: "event" }> => i.type === "event")
        .map((i) => i.category)
        .filter(Boolean)
    )
  ).sort();

  // Beim Anlegen: ID aus dem Titel ableiten, sobald er getippt wird.
  function onTitleChange(value: string) {
    setTitle(value);
    if (!isEdit) setId(slugify(value));
  }

  // Präfix in der Id selbst, nicht nur im Dateinamen -- sonst könnten ein
  // Event und z.B. ein Kapitel mit gleichem Titel dieselbe Id bekommen (siehe
  // docs/ux-workflow-notes.md, "Timeline-Dualismus"-Fund — genau das ließ ein
  // frisch angelegtes Event stillschweigend aus der Timeline verschwinden).
  const fullId = id.trim();
  const finalId = fullId.startsWith("event-") ? fullId : fullId ? `event-${fullId}` : "";
  const duplicateId =
    !isEdit &&
    items.some((item) => item.type === "event" && item.id === finalId);

  // Die Timeline-Einträge als Dropdown-Optionen (mit Icon + Farbe): Events
  // UND standalone Szenen -- beides sind gültige Vorgänger-Knoten in
  // full_timeline()'s Kahn-Sortierung (siehe docs/ux-workflow-notes.md,
  // "Timeline-Dualismus"). Szenen, die bereits zu einem ANDEREN Event
  // gehören, sind absichtlich NICHT dabei -- die sind kein eigener Knoten,
  // ein "Nach" darauf würde die Kante still verwerfen.
  // Das aktuell bearbeitete Event wird ausgeschlossen, damit man nicht
  // "nach sich selbst" wählen kann (würde die Kette zu einem Zyklus machen).
  const afterOptions: DropdownOption[] = items
    .filter(
      (item): item is Extract<TimelineItem, { type: "event" | "standalone_scene" }> =>
        item.type === "event" || item.type === "standalone_scene"
    )
    .filter((item) => !isEdit || item.id !== editing.id)
    .map((item) =>
      item.type === "event"
        ? {
            value: item.id,
            label: item.title,
            icon: <CalendarClock size={12} className="text-amber-400 shrink-0" />,
            colorClass: "text-amber-300",
          }
        : {
            value: item.id,
            label: item.title || item.id,
            icon: <BookOpen size={12} className="text-sky-400 shrink-0" />,
            colorClass: "text-sky-300",
          }
    );

  async function save() {
    if (!title.trim()) {
      setError("Titel darf nicht leer sein.");
      return;
    }
    if (!isEdit && !finalId) {
      setError("ID darf nicht leer sein (wird aus dem Titel abgeleitet).");
      return;
    }
    if (!isEdit && duplicateId) {
      setError("ID existiert bereits.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (isEdit) {
        await invoke("update_event", {
          path: storyPath,
          id: editing.id,
          title: title.trim(),
          description: description.trim(),
          after: after.trim(),
          date: date.trim(),
          importance,
          category: category.trim(),
          status,
        });
      } else {
        await invoke("create_event", {
          path: storyPath,
          id: finalId,
          story: storySlug,
          title: title.trim(),
          description: description.trim(),
          after: after.trim(),
          date: date.trim(),
          importance,
          category: category.trim(),
          status,
        });
      }
      onSaved();
    } catch (e) {
      setError(String(e));
      setSaving(false);
    }
  }

  async function remove() {
    if (!isEdit) return;
    setSaving(true);
    setError(null);
    try {
      await invoke("delete_event", { path: storyPath, id: editing.id });
      onDeleted();
    } catch (e) {
      setError(String(e));
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div
        className="w-[420px] max-h-[80vh] overflow-auto border border-line-strong bg-surface-1 rounded-lg shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-line">
          <h2 className="text-sm font-semibold text-ink">
            {isEdit ? "Event bearbeiten" : "Neues Event"}
          </h2>
          <button onClick={onClose} className="text-ink-muted hover:text-ink">
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div>
            <label className="block text-xs text-ink-muted mb-1">Titel</label>
            <input
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder="z.B. Erstkontakt"
              className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
            />
          </div>

          {!isEdit && (
            <div>
              <label className="block text-xs text-ink-muted mb-1">ID</label>
              <input
                value={id}
                onChange={(e) => setId(slugify(e.target.value))}
                placeholder="z.B. erstkontakt"
                className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
              />
              {finalId && <p className="text-[11px] text-ink-faint mt-1">Wird zu: {finalId}</p>}
              {duplicateId && <p className="text-[11px] text-red-400 mt-1">ID existiert bereits.</p>}
            </div>
          )}

          <div>
            <label className="block text-xs text-ink-muted mb-1">Beschreibung</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="Was passiert in diesem Event?"
              className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none resize-none"
            />
          </div>

          <div>
            <label className="block text-xs text-ink-muted mb-1">
              Nach welchem Element? (optional)
            </label>
            <Dropdown
              value={after}
              options={afterOptions}
              onChange={setAfter}
              placeholder="— Anfang (vor allem) —"
            />
          </div>

          <div>
            <label className="block text-xs text-ink-muted mb-1">Datum (optional)</label>
            <input
              value={date}
              onChange={(e) => setDate(e.target.value)}
              placeholder="z.B. 2024-05-04"
              className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
            />
          </div>

          <div>
            <label className="block text-xs text-ink-muted mb-1">
              Wichtigkeit
            </label>
            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => setImportance(level)}
                  title={`Wichtigkeit ${level}`}
                  className={`flex-1 text-xs py-1.5 rounded border transition-colors ${
                    level === importance
                      ? "border-amber-500 bg-amber-500/20 text-amber-300"
                      : "border-line-strong text-ink-muted hover:border-ink-muted hover:text-ink-secondary"
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-ink-faint mt-1">
              1 = kleines Detail, 5 = zentrales Story-Ereignis
            </p>
          </div>

          <div>
            <label className="block text-xs text-ink-muted mb-1">
              Kategorie (optional)
            </label>
            <CategoryField value={category} suggestions={knownCategories} onChange={setCategory} />
          </div>

          <div>
            <label className="block text-xs text-ink-muted mb-1">Status</label>
            <Dropdown
              value={status}
              options={STATUS_DROPDOWN_OPTIONS}
              onChange={setStatus}
              showEmptyOption={false}
              className="w-full"
            />
          </div>

          {isEdit && (
            <div>
              <MultiEntityPickerField
                label="Szenen"
                value={attachedSceneIds}
                options={sceneOptions}
                onChange={setAttachedScenes}
                placeholder="Szene zuordnen…"
              />
              {savingScenes && (
                <p className="text-[11px] text-ink-faint mt-1">Speichert…</p>
              )}
            </div>
          )}

          {error && <p className="text-red-400 text-xs">{error}</p>}
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-line">
          {/* Löschen (nur im Bearbeiten-Modus) */}
          {isEdit && (
            confirmingDelete ? (
              <ConfirmDeleteInline onConfirm={remove} onCancel={() => setConfirmingDelete(false)} saving={saving} />
            ) : (
              <button
                onClick={() => setConfirmingDelete(true)}
                className="text-xs text-red-400 hover:text-red-300 px-2 py-1.5 rounded inline-flex items-center gap-1"
              >
                <Trash2 size={12} />
                Löschen
              </button>
            )
          )}

          {/* Ausgeblendet während der Lösch-Bestätigung: sonst stünden zwei
              "Abbrechen"-Buttons mit unterschiedlicher Wirkung (Löschen
              abbrechen vs. Modal schließen) nebeneinander. */}
          {!confirmingDelete && (
            <div className="flex items-center gap-2 ml-auto">
              <button
                onClick={onClose}
                className="text-xs text-ink-muted hover:text-ink-secondary px-3 py-1.5 rounded"
              >
                Abbrechen
              </button>
              <button
                onClick={save}
                disabled={saving || (!isEdit && (!title.trim() || !finalId || duplicateId))}
                className="text-xs bg-zinc-200 hover:bg-white text-zinc-900 px-3 py-1.5 rounded font-medium disabled:opacity-50"
              >
                {saving ? "Speichern…" : isEdit ? "Änderungen speichern" : "Event anlegen"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
