import { useTranslation } from "react-i18next";
import type { EditorDraft, DraftSnapshot } from "../../lib/draftStore";
import { draftErrorMessage } from "../../lib/commandError";

/** Visible even after leaving edit mode; a failed save must not disappear with its input. */
export default function DraftFeedback({ draft, snapshot, showSaved = false }: { draft: EditorDraft; snapshot: DraftSnapshot; showSaved?: boolean }) {
  const { t } = useTranslation();
  const { status, error, externalChange, recoveryError, isSaving } = snapshot;
  if (status === "saved" && !showSaved && !recoveryError) return null;
  return (
    <div className="text-[11px] mt-2 space-y-1" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <span className={status === "error" ? "text-red-400" : status === "pending" || status === "conflict" ? "text-amber-300" : "text-ink-faint"}>
          {t(`draft.${status}`)}
        </span>
        {(status === "pending" || status === "error") && (
          <button disabled={isSaving} onClick={() => void draft.flush()} className="underline disabled:opacity-40">
            {t(status === "error" ? "draft.retry" : "draft.saveNow")}
          </button>
        )}
      </div>
      {error && <p className="text-red-400">{draftErrorMessage(error, t)}</p>}
      {externalChange !== null && (
        <div className="text-amber-300 space-y-1">
          <p>{t("draft.paused")}</p>
          <details>
            <summary className="cursor-pointer">{t("draft.viewExternal")}</summary>
            <pre className="whitespace-pre-wrap max-h-48 overflow-auto text-ink-secondary">{externalChange || t("draft.emptyText")}</pre>
          </details>
          <div className="flex flex-wrap gap-2">
            <button disabled={isSaving} onClick={() => draft.adoptExternal()} title={t("draft.useExternalTip")} className="underline disabled:opacity-40">{t("draft.useExternal")}</button>
            <button disabled={isSaving} onClick={() => { draft.keepLocal(); void draft.flush(); }} title={t("draft.keepLocalTip")} className="underline disabled:opacity-40">{t("draft.keepLocal")}</button>
          </div>
        </div>
      )}
      {recoveryError && <p className="text-amber-300">{t("draft.recoveryError", { detail: recoveryError })}</p>}
    </div>
  );
}
