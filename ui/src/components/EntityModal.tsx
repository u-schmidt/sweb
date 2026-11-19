import { useTranslation } from "react-i18next";
/** EntityModal — Modal zum Anlegen einer neuen Entität (Character/Location/
 *  Concept). Fragt Titel + ID (auto aus Titel abgeleitet, editierbar) ab und
 *  ruft `create_entity` auf. Wiederverwendbar für alle drei Entitätstypen.
 *
 *  `prefix` (z.B. "char"/"loc"/"concept") fließt in die ID selbst ein
 *  ("char-felix"), nicht nur in den Dateinamen — sonst könnten zwei
 *  Entitäten unterschiedlichen Typs (z.B. ein Charakter und ein Konzept mit
 *  gleichem Titel) dieselbe Id bekommen, was Lookups anderswo in der App
 *  (z.B. full_timeline für Events) stillschweigend die falsche Entität
 *  treffen lässt. Siehe docs/devlog.md. */

import { useId, useState } from "react";
import { invoke } from "../runtime/tauri";
import { X } from "lucide-react";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { slugify } from "../lib/slugify";

interface Props {
  title: string;          // Modal-Titel, z.B. "Neuer Charakter"
  prefix: string;         // Id-/Datei-Präfix, z.B. "char"
  type: string;           // YAML-type, z.B. "character"
  storySlug: string;      // story-Referenz für das Frontmatter
  storyPath: string;
  onSaved: (id: string) => Promise<void>;
  onClose: () => void;
}

export default function EntityModal({
  title,
  prefix,
  type,
  storySlug,
  storyPath,
  onSaved,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const titleInputId = useId();
  const slugInputId = useId();
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeKey(onClose);

  function onNameChange(v: string) {
    setName(v);
    setId(slugify(v)); // ID auto aus dem Namen ableiten
  }

  const fullId = id.trim();
  const finalId = fullId.startsWith(`${prefix}-`) ? fullId : fullId ? `${prefix}-${fullId}` : "";

  async function save() {
    if (!name.trim() || !finalId) {
      setError(t("document.missingFields"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await invoke("create_entity", {
        path: storyPath,
        entityType: type,
        id: finalId,
        story: storySlug,
        title: name,
      });
      await onSaved(finalId);
    } catch (e) {
      setError(String(e));
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onClick={onClose}>
      <div
        className="w-[30rem] max-w-[90vw] border border-line-strong bg-surface-1 rounded-lg shadow-xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          <button onClick={onClose} aria-label={t("app.close")} className="text-ink-muted hover:text-ink">
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label htmlFor={titleInputId} className="block text-xs text-ink-muted mb-1">{t("app.title")}</label>
            <input
              id={titleInputId}
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              autoFocus
              className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
            />
          </div>
          <div>
            <label htmlFor={slugInputId} className="block text-xs text-ink-muted mb-1">{t("entryForm.slug")}</label>
            <input
              id={slugInputId}
              value={id}
              onChange={(e) => setId(slugify(e.target.value))}
              className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
            />
            {finalId && <p className="text-xs text-ink-muted mt-1">{t("entryForm.resolvedId", { id: finalId })}</p>}
          </div>
        </div>

        {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

        <div className="flex items-center justify-end gap-2 mt-5">
          <button
            onClick={onClose}
            className="text-xs text-ink-muted hover:text-ink-secondary px-3 py-1.5 rounded"
          >
            {t("app.cancel")}
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="text-xs bg-zinc-200 hover:bg-white text-zinc-900 px-3 py-1.5 rounded font-medium disabled:opacity-50"
          >
            {t(saving ? "app.creating" : "app.create")}
          </button>
        </div>
      </div>
    </div>
  );
}
