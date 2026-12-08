import { useTranslation } from "react-i18next";
/** EventModal — Anlegen/Bearbeiten eines Events auf der Timeline. */

import { useState } from "react";
import { invoke } from "../runtime/tauri";
import { X, Trash2, CalendarClock, BookOpen } from "lucide-react";
import type { TimelineItem, Entity } from "../types";
import Dropdown, { type DropdownOption } from "./Dropdown";
import { STATUS_DROPDOWN_OPTIONS, statusStage } from "../lib/statusMeta";
import MultiEntityPickerField from "./shared/MultiEntityPickerField";
import ConfirmDeleteInline from "./shared/ConfirmDeleteInline";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { slugify } from "../lib/slugify";

interface Props {
  storyPath: string;
  storySlug: string;
  items: TimelineItem[];      // für das "nach Element"-Dropdown (after) — nur Events
  scenes: Entity[];           // alle Szenen der Story (für die Szenen-Zuordnung)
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
  const { t } = useTranslation();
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
        placeholder={t("event.categoryExample")}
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

export default function EventModal({ storyPath, storySlug, items, scenes, editing, initialAfter, onClose, onSaved, onDeleted, onScenesChanged }: Props) {
  const { t } = useTranslation();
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
      title: otherEvent ? t("event.sceneAtEvent", { scene: s.title || s.id, event: otherEvent.title }) : s.title || s.id,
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
          base: scene,
        });
      }
      for (const sceneId of removed) {
        const scene = scenes.find((s) => s.id === sceneId);
        if (!scene) continue;
        await invoke("update_entity", {
          path: storyPath,
          entity: { ...scene, event: undefined },
          base: scene,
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
  // docs/devlog.md, "Timeline-Dualismus"-Fund — genau das ließ ein
  // frisch angelegtes Event stillschweigend aus der Timeline verschwinden).
  const fullId = id.trim();
  const finalId = fullId.startsWith("event-") ? fullId : fullId ? `event-${fullId}` : "";
  const duplicateId =
    !isEdit &&
    items.some((item) => item.type === "event" && item.id === finalId);

  // Die Timeline-Einträge als Dropdown-Optionen (mit Icon + Farbe): Events
  // UND standalone Szenen -- beides sind gültige Vorgänger-Knoten in
  // full_timeline()'s Kahn-Sortierung (siehe docs/devlog.md,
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
      setError(t("event.missingTitle"));
      return;
    }
    if (!isEdit && !finalId) {
      setError(t("event.missingId"));
      return;
    }
    if (!isEdit && duplicateId) {
      setError(t("entryForm.duplicateId"));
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
          // The form as it opened: only fields changed here are written (writer::update_event_fields).
          base: {
            title: editing.title,
            description: editing.type === "event" ? editing.description : "",
            after: editing.after,
            date: editing.date,
            importance: editing.importance,
            category: editing.category,
            status: editing.status,
          },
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
            {t(isEdit ? "event.edit" : "event.new")}
          </h2>
          <button onClick={onClose} aria-label={t("app.close")} className="text-ink-muted hover:text-ink">
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div>
            <label className="block text-xs text-ink-muted mb-1">{t("app.title")}</label>
            <input
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder={t("event.titleExample")}
              className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
            />
          </div>

          {!isEdit && (
            <div>
              <label className="block text-xs text-ink-muted mb-1">{t("entryForm.id")}</label>
              <input
                value={id}
                onChange={(e) => setId(slugify(e.target.value))}
                placeholder={t("event.idExample")}
                className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
              />
              {finalId && <p className="text-[11px] text-ink-faint mt-1">{t("entryForm.resolvedId", { id: finalId })}</p>}
              {duplicateId && <p className="text-[11px] text-red-400 mt-1">{t("entryForm.duplicateId")}</p>}
            </div>
          )}

          <div>
            <label className="block text-xs text-ink-muted mb-1">{t("story.description")}</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder={t("event.descriptionPlaceholder")}
              className="font-editor w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none resize-none"
            />
          </div>

          <div>
            <label className="block text-xs text-ink-muted mb-1">
              {t("event.afterOptional")}
            </label>
            <Dropdown
              value={after}
              options={afterOptions}
              onChange={setAfter}
              placeholder={t("entryForm.start")}
            />
          </div>

          <div>
            <label className="block text-xs text-ink-muted mb-1">{t("event.dateOptional")}</label>
            <input
              value={date}
              onChange={(e) => setDate(e.target.value)}
              placeholder={t("event.dateExample")}
              className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
            />
          </div>

          <div>
            <label className="block text-xs text-ink-muted mb-1">
              {t("timeline.importance")}
            </label>
            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => setImportance(level)}
                  title={t("timeline.importanceValue", { level })}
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
              {t("event.importanceHint")}
            </p>
          </div>

          <div>
            <label className="block text-xs text-ink-muted mb-1">
              {t("event.categoryOptional")}
            </label>
            <CategoryField value={category} suggestions={knownCategories} onChange={setCategory} />
          </div>

          <div>
            <label className="block text-xs text-ink-muted mb-1">{t("entryForm.status")}</label>
            <Dropdown
              value={statusStage(status).key}
              options={STATUS_DROPDOWN_OPTIONS.map((option) => ({ ...option, label: t(`status.${option.value || "new"}`) }))}
              onChange={setStatus}
              showEmptyOption={false}
              className="w-full"
            />
          </div>

          {isEdit && (
            <div>
              <MultiEntityPickerField
                label={t("nav.scenes")}
                value={attachedSceneIds}
                options={sceneOptions}
                onChange={setAttachedScenes}
                placeholder={t("event.attachScene")}
              />
              {savingScenes && (
                <p className="text-[11px] text-ink-faint mt-1">{t("draft.saving")}</p>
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
                {t("entryForm.delete")}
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
                {t("app.cancel")}
              </button>
              <button
                onClick={save}
                disabled={saving || (!isEdit && (!title.trim() || !finalId || duplicateId))}
                className="text-xs bg-zinc-200 hover:bg-white text-zinc-900 px-3 py-1.5 rounded font-medium disabled:opacity-50"
              >
                {t(saving ? "draft.saving" : isEdit ? "event.saveChanges" : "event.create")}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
