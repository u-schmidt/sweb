import { useTranslation } from "react-i18next";
/** EntityDetailHeader — Titel + Bearbeiten/Löschen-Buttons mit
 *  2-Stufen-Löschbestätigung. War identisch in CharactersPage/LocationsPage/
 *  ChaptersPage/ConceptsPage dupliziert; jetzt eine
 *  gemeinsame Komponente.
 *
 *  Kein "Editor"-Button mehr — redundant zum "Im Editor öffnen"-Link bei
 *  der Beschreibung, und hat lange Titel + Status-Badge + 3 Buttons in
 *  schmalen Containern zum Umbrechen gebracht. Löschen ist jetzt icon-only
 *  (mit Tooltip), da die 2-stufige Bestätigung ohnehin vor Fehlklicks schützt. */

import { Pencil, Trash2 } from "lucide-react";
import { STATUS_DROPDOWN_OPTIONS, statusStage } from "../../lib/statusMeta";
import Dropdown from "../Dropdown";
import ConfirmDeleteInline from "./ConfirmDeleteInline";

interface Props {
  title: string;
  entityLabel: string; // z.B. "Charakter" — nur für den Löschen-Tooltip
  editing: boolean;
  saving: boolean;
  confirmDelete: boolean;
  onToggleEdit: () => void;
  onRequestDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  // Fortschritts-Status (siehe lib/statusMeta.ts). Optional, damit die
  // Komponente auch ohne Status-Unterstützung nutzbar bleibt.
  status?: string;
  onStatusChange?: (status: string) => void;
}

export default function EntityDetailHeader({
  title,
  entityLabel,
  editing,
  saving,
  confirmDelete,
  onToggleEdit,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
  status,
  onStatusChange,
}: Props) {
  const { t } = useTranslation();
  const stage = statusStage(status);
  return (
    <div className="flex items-center gap-3 min-w-0">
      <h1 className="text-2xl font-bold tracking-tight truncate min-w-0" title={title}>
        {title}
      </h1>
      {onStatusChange && (
        editing ? (
          <Dropdown
            value={stage.key}
            options={STATUS_DROPDOWN_OPTIONS.map((option) => ({ ...option, label: t(`status.${option.value || "new"}`) }))}
            onChange={onStatusChange}
            showEmptyOption={false}
            className="w-36 shrink-0"
          />
        ) : (
          stage.key !== "" && (
            <span className={`shrink-0 text-xs px-2 py-0.5 rounded-full border ${stage.badgeClass}`}>
              {t(`status.${stage.key || "new"}`)}
            </span>
          )
        )
      )}
      {confirmDelete ? (
        <div className="ml-auto shrink-0">
          <ConfirmDeleteInline onConfirm={onConfirmDelete} onCancel={onCancelDelete} saving={saving} />
        </div>
      ) : (
        <>
          <button
            onClick={onToggleEdit}
            disabled={saving}
            className={`shrink-0 text-xs border px-2 py-1 rounded inline-flex items-center gap-1 transition-colors disabled:opacity-50 ${
              editing
                ? "border-ink-secondary text-ink"
                : "border-line-strong text-ink-secondary hover:border-ink-muted hover:text-ink"
            }`}
          >
            <Pencil size={12} />
            {t(editing ? (saving ? "draft.saving" : "entryForm.done") : "markdownEditor.edit")}
          </button>
          <button
            onClick={onRequestDelete}
            title={t("entryForm.deleteNamed", { entity: entityLabel })}
            aria-label={t("entryForm.deleteNamed", { entity: entityLabel })}
            className="shrink-0 border border-line text-ink-faint hover:text-red-400 hover:border-red-500/50 p-1.5 rounded ml-auto"
          >
            <Trash2 size={12} />
          </button>
        </>
      )}
    </div>
  );
}
