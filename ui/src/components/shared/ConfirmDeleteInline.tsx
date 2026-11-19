import { useTranslation } from "react-i18next";
/** ConfirmDeleteInline — die 2-stufige Lösch-Bestätigung ("Wirklich löschen?"
 *  + "Ja, löschen"/"Abbrechen"). War in EntityDetailHeader, EventModal und
 *  ScenesView (Versions-Löschen) mit leicht abweichendem Wortlaut ("Nein"
 *  statt "Abbrechen", "Löschen?" statt "Wirklich löschen?") separat
 *  implementiert — jetzt eine gemeinsame Komponente mit einheitlichem Text.
 *  `variant="text"` ist die kompakte Textlink-Variante für enge Zeilen (z.B.
 *  neben den Versions-Tabs), `variant="buttons"` (Default) die Button-
 *  Variante für Kopfzeilen/Modal-Footer. */

interface Props {
  onConfirm: () => void;
  onCancel: () => void;
  saving?: boolean;
  variant?: "buttons" | "text";
  // Für andere destruktive Aktionen als Löschen wiederverwendbar (z.B.
  // Git-Wiederherstellung) — Defaults entsprechen dem bisherigen Löschtext,
  // bestehende Aufrufer sind also unverändert.
  prompt?: string;
  confirmLabel?: string;
}

export default function ConfirmDeleteInline({
  onConfirm,
  onCancel,
  saving = false,
  variant = "buttons",
  prompt,
  confirmLabel,
}: Props) {
  const { t } = useTranslation();
  if (variant === "text") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs">
        <span className="text-ink-secondary">{prompt ?? t("confirm.deleteQuestion")}</span>
        <button
          onClick={onConfirm}
          disabled={saving}
          className="text-red-400 hover:text-red-300 font-medium disabled:opacity-50"
        >
          {confirmLabel ?? t("confirm.delete")}
        </button>
        <button onClick={onCancel} className="text-ink-muted hover:text-ink-secondary">
          {t("app.cancel")}
        </button>
      </span>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-red-400">{prompt ?? t("confirm.deleteQuestion")}</span>
      <button
        onClick={onConfirm}
        disabled={saving}
        className="text-xs bg-red-600 hover:bg-red-500 text-white px-2 py-1 rounded disabled:opacity-50"
      >
        {confirmLabel ?? t("confirm.delete")}
      </button>
      <button onClick={onCancel} className="text-xs text-ink-secondary hover:text-ink px-2 py-1">
        {t("app.cancel")}
      </button>
    </div>
  );
}
