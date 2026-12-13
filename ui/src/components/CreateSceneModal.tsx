/** CreateSceneModal — title, ID and place on the timeline for a new scene. Used
 *  by the timeline (with the event it belongs to) and the manuscript; the
 *  outline in Schreiben creates scenes by title alone. */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, CalendarClock, X } from "lucide-react";
import type { Entity } from "../types";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { slugify } from "../lib/slugify";
import Dropdown from "./Dropdown";

export default function CreateSceneModal({
  onCancel,
  onCreate,
  existingIds,
  events,
  scenes,
  initialEvent,
}: {
  onCancel: () => void;
  onCreate: (sceneId: string, title: string, after: string, event: string) => Promise<void>;
  existingIds: string[];
  events: Entity[];
  scenes: Entity[];
  initialEvent?: string;
}) {
  const { t } = useTranslation();
  const [sceneId, setSceneId] = useState("");
  const [title, setTitle] = useState("");
  const [after, setAfter] = useState("");
  const [event] = useState(initialEvent ?? "");
  const [busy, setBusy] = useState(false);

  useEscapeKey(onCancel);

  // Titel zuerst, ID daraus abgeleitet (wie CreateChapterModal in
  // ChaptersPage.tsx) — dieses Modal war das letzte mit ID-Feld vor dem
  // Titel und ohne Auto-Slug, ein Rest aus der Zeit vor diesem Muster.
  function onTitleChange(v: string) {
    setTitle(v);
    setSceneId(slugify(v));
  }

  const fullId = sceneId.trim();
  const finalId = fullId.startsWith("scene-") ? fullId : fullId ? `scene-${fullId}` : "";
  const duplicate = existingIds.includes(finalId);

  // Mit Event nur Geschwister-Szenen desselben Events, ohne Event nur Events + andere eventlose Szenen
  // (sonst entsteht eine Kante, die die Timeline still ignoriert).
  const afterOptions = event
    ? scenes
        .filter((s) => s.event === event)
        .map((s) => ({
          value: s.id,
          label: s.title || s.id,
          icon: <BookOpen size={12} className="text-sky-400 shrink-0" />,
          colorClass: "text-sky-300",
        }))
    : [
        ...events.map((e) => ({
          value: e.id,
          label: e.title || e.id,
          icon: <CalendarClock size={12} className="text-amber-400 shrink-0" />,
          colorClass: "text-amber-300",
        })),
        ...scenes
          .filter((s) => !s.event)
          .map((s) => ({
            value: s.id,
            label: s.title || s.id,
            icon: <BookOpen size={12} className="text-sky-400 shrink-0" />,
            colorClass: "text-sky-300",
          })),
      ];

  async function submit() {
    if (!finalId || !title.trim() || duplicate) return;
    setBusy(true);
    try {
      await onCreate(finalId, title.trim(), after.trim(), event.trim());
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onClick={onCancel}>
      <div
        className="w-[26rem] max-w-[90vw] border border-line-strong bg-surface-1 rounded-lg shadow-xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-ink">{t("sceneCreate.new")}</h3>
          <button onClick={onCancel} aria-label={t("app.close")} className="text-ink-muted hover:text-ink">
            <X size={16} />
          </button>
        </div>

        <label className="block text-xs text-ink-secondary mb-1">{t("app.title")}</label>
        <input
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          placeholder={t("sceneCreate.title")}
          autoFocus
          className="w-full bg-surface-2 border border-line-strong rounded px-3 py-1.5 text-sm text-ink mb-3 focus:outline-none focus:border-ink-muted"
        />

        <label className="block text-xs text-ink-secondary mb-1">{t("entryForm.id")}</label>
        <input
          value={sceneId}
          onChange={(e) => setSceneId(slugify(e.target.value))}
          placeholder="105"
          className="w-full bg-surface-2 border border-line-strong rounded px-3 py-1.5 text-sm text-ink mb-3 focus:outline-none focus:border-ink-muted"
        />
        {finalId && <p className="text-xs text-ink-muted mb-2">{t("entryForm.resolvedId", { id: finalId })}</p>}
        {duplicate && <p className="text-xs text-red-400 mb-2">{t("entryForm.duplicateId")}</p>}

        <label className="block text-xs text-ink-secondary mb-1">{t("sceneCreate.after")}</label>
        <Dropdown
          value={after}
          options={afterOptions}
          onChange={setAfter}
          placeholder={t("entryForm.start")}
          className="w-full mb-4"
        />

        {event && (
          <div className="flex items-center gap-2 mb-4 text-xs text-ink-secondary">
            <CalendarClock size={12} className="text-amber-400 shrink-0" />
            <span>
              {t("sceneCreate.willAssign", { event: events.find((item) => item.id === event)?.title || event })}
            </span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          <button onClick={onCancel} className="text-xs text-ink-secondary hover:text-ink px-3 py-1.5 rounded">
            {t("app.cancel")}
          </button>
          <button
            onClick={submit}
            disabled={busy || !finalId || !title.trim() || duplicate}
            className="text-xs bg-zinc-100 text-zinc-900 hover:bg-zinc-200 px-3 py-1.5 rounded font-medium disabled:opacity-50"
          >
            {t(busy ? "app.creating" : "app.create")}
          </button>
        </div>
      </div>
    </div>
  );
}
