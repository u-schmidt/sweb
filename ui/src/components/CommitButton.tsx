/** CommitButton — manueller Git-Commit aus der Seitenleiste ("Sichern").
 *
 *  Die automatischen Checkpoints laufen nur rund um Chat-Turns und einige
 *  riskante Aktionen (Teilen, Löschen). Wer ohne den Chat schreibt, braucht
 *  einen eigenen Sicherungspunkt: Klick öffnet ein kleines Feld für die
 *  Nachricht, Enter committet. Ein Punkt am Button zeigt, ob es seit dem
 *  letzten Commit Änderungen gibt. Ist die Git-Versionierung in den
 *  Einstellungen aus, blendet sich der Button aus.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { GitCommitHorizontal } from "lucide-react";
import { invoke } from "../runtime/tauri";
import { editorDraftStore } from "../lib/draftStore";

interface Props {
  storyPath: string | null;
  // Ändert sich bei jedem Neuladen der Story — Anlass, den Status neu zu prüfen.
  refreshKey: unknown;
}

type Feedback =
  | { kind: "ok"; id: string }
  | { kind: "info" }
  | { kind: "error"; detail?: string };

export default function CommitButton({ storyPath, refreshKey }: Props) {
  const { t } = useTranslation();
  // null = Versionierung aus oder noch unbekannt
  const [hasChanges, setHasChanges] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const currentPath = useRef(storyPath);
  currentPath.current = storyPath;
  const checking = useRef(false);
  const checkAgain = useRef(false);
  const [checkRevision, setCheckRevision] = useState(0);

  const check = useCallback(async () => {
    // A slow hash must not queue more hashes on every save/focus event.
    // Remember one trailing refresh so changes during a check are still seen.
    if (checking.current) {
      checkAgain.current = true;
      return;
    }
    if (!storyPath) return setHasChanges(null);
    checking.current = true;
    try {
      const result = await invoke<boolean | null>("git_has_changes", { path: storyPath });
      if (currentPath.current === storyPath) setHasChanges(result);
    } catch {
      if (currentPath.current === storyPath) setHasChanges(null);
    } finally {
      checking.current = false;
      if (checkAgain.current) {
        checkAgain.current = false;
        setCheckRevision((revision) => revision + 1);
      }
    }
  }, [storyPath]);

  // Beim Story-Wechsel gilt der alte Status nicht mehr: lieber kurz nichts
  // anzeigen als den Stand der vorherigen Story.
  useEffect(() => setHasChanges(null), [storyPath]);

  // Entprellt: beim Tippen/Speichern kommen Reloads in schneller Folge.
  useEffect(() => {
    const t = window.setTimeout(check, 600);
    return () => window.clearTimeout(t);
  }, [check, refreshKey, checkRevision]);
  useEffect(() => {
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [check]);

  useEffect(() => {
    if (!feedback || feedback.kind === "error") return;
    const t = window.setTimeout(() => setFeedback(null), 3500);
    return () => window.clearTimeout(t);
  }, [feedback]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  async function commit() {
    if (!storyPath || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      // Offene Editor-Entwürfe zuerst auf die Platte, sonst fehlt genau der
      // Text, den man gerade sichern will.
      const flushed = await editorDraftStore.flushStory(storyPath);
      if (!flushed) {
        setFeedback({ kind: "error" });
        return;
      }
      const result = await invoke<{ short_id: string } | null>("git_commit_manual", {
        path: storyPath,
        message: message.trim() || "Manuell gesichert",
      });
      if (result) {
        setFeedback({ kind: "ok", id: result.short_id.slice(0, 7) });
        setMessage("");
        setOpen(false);
      } else {
        setFeedback({ kind: "info" });
      }
      await check();
    } catch (e) {
      setFeedback({ kind: "error", detail: String(e) });
    } finally {
      setBusy(false);
    }
  }

  if (!storyPath || hasChanges === null) return null;

  return (
    <div className="flex flex-col">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={t(hasChanges ? "checkpoint.dirtyTip" : "checkpoint.cleanTip")}
        className="w-full flex items-center gap-3 px-4 py-2 text-sm transition-colors cursor-pointer text-ink-muted hover:text-ink-secondary border-l-2 border-transparent hover:bg-surface-1/50"
      >
        <GitCommitHorizontal size={16} className="shrink-0" />
        <span className="flex-1 text-left truncate">{t("checkpoint.checkpoint")}</span>
        {hasChanges && <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" aria-label={t("checkpoint.dirty")} />}
      </button>
      {open && (
        <form
          className="px-3 pb-2 flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void commit();
          }}
        >
          <input
            ref={inputRef}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
            }}
            placeholder={t("checkpoint.message")}
            maxLength={200}
            className="w-full text-xs bg-surface-1 border border-line-strong rounded px-2 py-1 text-ink placeholder:text-ink-faint focus:outline-none focus:border-ink-muted"
          />
          <button
            type="submit"
            disabled={busy}
            className="self-end text-xs border border-line-strong hover:border-ink-muted px-2 py-0.5 rounded text-ink-secondary hover:text-ink disabled:opacity-50"
          >
            {t(busy ? "checkpoint.saving" : "checkpoint.commit")}
          </button>
        </form>
      )}
      {feedback && (
        <p
          role="status"
          className={`px-4 pb-2 text-[11px] ${
            feedback.kind === "error" ? "text-red-400" : feedback.kind === "ok" ? "text-emerald-400" : "text-ink-muted"
          }`}
        >
          {feedback.kind === "ok" && t("checkpoint.saved", { id: feedback.id })}
          {feedback.kind === "info" && t("checkpoint.noChanges")}
          {feedback.kind === "error" && (feedback.detail ?? t("checkpoint.draftFailed"))}
        </p>
      )}
    </div>
  );
}
