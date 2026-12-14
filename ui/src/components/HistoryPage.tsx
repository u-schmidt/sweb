/** HistoryPage — das Sicherheitsnetz als eigene Seite ("Verlauf").
 *
 *  Oben: was seit dem letzten Sicherungspunkt ungesichert ist, als Einträge
 *  (Szene, Figur, Ort …) mit geänderten Feldern und Text-Diff, darunter das
 *  Nachrichtenfeld zum Sichern. Einzelne Änderungen lassen sich verwerfen.
 *
 *  Darunter: alle Sicherungspunkte, neueste zuerst, nach Tagen gruppiert.
 *  Eigene Punkte stehen einzeln da, mehrere automatische hintereinander
 *  (Chat-Turns, riskante Aktionen) sind zu einer Zeile zusammengeklappt.
 *  Aufgeklappt zeigt ein Punkt, was er geändert hat; von dort lässt sich ein
 *  einzelner Eintrag oder die ganze Story auf diesen Stand zurückholen.
 *
 *  Jede Wiederherstellung legt vorher selbst einen Sicherungspunkt an
 *  (siehe restore_snapshot/restore_entry in src/versioning.rs) — nichts geht
 *  dabei verloren. Die geänderten Dateien kommen über den Datei-Watcher an.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ChevronDown, ChevronRight, RotateCcw, Save, Undo2 } from "lucide-react";
import { invoke } from "../runtime/tauri";
import { editorDraftStore } from "../lib/draftStore";
import { EntityCard, useChangeTitle, type EntityDiff } from "./chat/EntityDiffView";
import BodyDiffModal from "./chat/BodyDiffModal";
import { GIT_CHANGED_EVENT } from "./HistoryNavItem";

interface LogEntry {
  id: string;
  short_id: string;
  parent: string | null;
  message: string;
  timestamp: number;
  manual: boolean;
}

interface WorktreeDiff {
  head: string | null;
  entities: EntityDiff[];
  other_files: string[];
}

const PAGE_SIZE = 100;

interface Props {
  storyPath: string;
  // Ändert sich bei jedem Neuladen der Story (auch nach einer
  // Wiederherstellung, über den Watcher) — Anlass, alles neu zu lesen.
  refreshKey: unknown;
}

export default function HistoryPage({ storyPath, refreshKey }: Props) {
  const { t, i18n } = useTranslation();
  const changeTitle = useChangeTitle();
  const [worktree, setWorktree] = useState<WorktreeDiff | null>(null);
  const [log, setLog] = useState<LogEntry[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [diffTarget, setDiffTarget] = useState<EntityDiff | null>(null);
  const currentPath = useRef(storyPath);
  currentPath.current = storyPath;

  const loadWorktree = useCallback(async () => {
    // Offene Entwürfe zuerst auf die Platte, sonst fehlt genau der Text, an
    // dem man gerade schreibt.
    await editorDraftStore.flushStory(storyPath);
    const result = await invoke<WorktreeDiff>("git_diff_worktree", { path: storyPath });
    if (currentPath.current === storyPath) setWorktree(result);
  }, [storyPath]);

  const loadLog = useCallback(async () => {
    const entries = await invoke<LogEntry[]>("git_log", { path: storyPath, start: null, limit: PAGE_SIZE });
    if (currentPath.current !== storyPath) return;
    setLog(entries);
    setHasMore(entries.length === PAGE_SIZE && entries[entries.length - 1].parent !== null);
  }, [storyPath]);

  const reload = useCallback(async () => {
    try {
      setError(null);
      await Promise.all([loadWorktree(), loadLog()]);
    } catch (e) {
      setError(String(e));
    }
  }, [loadWorktree, loadLog]);

  // Entprellt wie der Punkt in der Seitenleiste: beim Tippen kommen Reloads
  // in schneller Folge.
  useEffect(() => {
    const timer = window.setTimeout(() => void reload(), 300);
    return () => window.clearTimeout(timer);
  }, [reload, refreshKey]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  async function loadMore() {
    const last = log?.[log.length - 1];
    if (!last?.parent) return;
    try {
      const entries = await invoke<LogEntry[]>("git_log", { path: storyPath, start: last.parent, limit: PAGE_SIZE });
      setLog((prev) => [...(prev ?? []), ...entries]);
      setHasMore(entries.length === PAGE_SIZE && entries[entries.length - 1].parent !== null);
    } catch (e) {
      setError(String(e));
    }
  }

  // Gemeinsamer Rahmen für alles, was den Git-Stand ändert.
  async function run(action: () => Promise<string | null>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const flushed = await editorDraftStore.flushStory(storyPath);
      if (!flushed) {
        setError(t("checkpoint.draftFailed"));
        return;
      }
      const done = await action();
      if (done) setNotice(done);
      await reload();
      window.dispatchEvent(new Event(GIT_CHANGED_EVENT));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const suggestion = useMemo(() => suggestMessage(worktree, changeTitle, t), [worktree, changeTitle, t]);

  function commit() {
    void run(async () => {
      const result = await invoke<{ short_id: string } | null>("git_commit_manual", {
        path: storyPath,
        message: message.trim() || suggestion,
      });
      setMessage("");
      return result ? t("history.saved") : t("checkpoint.noChanges");
    });
  }

  function restoreEntry(commitId: string, change: EntityDiff) {
    void run(async () => {
      await invoke("git_restore_entry", {
        path: storyPath,
        commitId,
        filePath: change.path ?? "",
        entityId: change.entity_id,
        title: changeTitle(change),
      });
      return t("history.entryRestored", { title: changeTitle(change) });
    });
  }

  function restoreAll(entry: LogEntry) {
    void run(async () => {
      await invoke("git_restore", { path: storyPath, commitId: entry.id });
      return t("history.storyRestored", { time: formatTime(entry.timestamp) });
    });
  }

  // ⌘S / Strg+S sichert, solange die Seite offen ist.
  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        commitRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const changeCount = (worktree?.entities.length ?? 0) + (worktree?.other_files.length ?? 0);
  const groups = useMemo(() => groupByDay(log ?? [], t, i18n.language), [log, t, i18n.language]);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="shrink-0 px-6 py-3 border-b border-line">
        <div className="max-w-3xl flex items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight">{t("nav.history")}</h1>
          <div className="flex-1" />
          {notice && <span role="status" className="text-xs text-emerald-400">{notice}</span>}
          {worktree && changeCount > 0 && !notice && (
            <span className="text-xs text-amber-500">{t("history.unsavedCount", { count: changeCount })}</span>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="max-w-3xl px-6 py-5 flex flex-col gap-8">
          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}

          <section aria-labelledby="history-unsaved">
            <h2 id="history-unsaved" className="text-xs uppercase tracking-wider text-ink-muted mb-2">
              {t("history.unsaved")}
            </h2>
            {!worktree ? (
              <p className="text-sm text-ink-faint">{t("history.loading")}</p>
            ) : changeCount === 0 ? (
              <p className="text-sm text-ink-faint">{t("history.allSaved")}</p>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="bg-surface-1 border border-line rounded-lg px-3 py-2.5">
                  {worktree.entities.map((change) => (
                    <EntityCard
                      key={change.path ?? change.entity_id}
                      change={change}
                      onShowDiff={setDiffTarget}
                      actions={
                        worktree.head && (
                          <ConfirmButton
                            icon={<Undo2 size={11} />}
                            label={t("history.discard")}
                            confirmLabel={t("history.discardConfirm")}
                            title={t("history.discardTip")}
                            disabled={busy}
                            onConfirm={() => restoreEntry(worktree.head!, change)}
                          />
                        )
                      }
                    />
                  ))}
                  {worktree.other_files.length > 0 && (
                    <div className="border-t border-line pt-2.5 mt-2.5 first:border-t-0 first:pt-0 first:mt-0 text-[12px] text-ink-muted">
                      <div className="mb-0.5">{t("history.otherFiles", { count: worktree.other_files.length })}</div>
                      <ul className="text-ink-faint">
                        {worktree.other_files.slice(0, 8).map((file) => (
                          <li key={file} className="truncate">{file}</li>
                        ))}
                        {worktree.other_files.length > 8 && <li>…</li>}
                      </ul>
                    </div>
                  )}
                </div>
                <form
                  className="flex items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    commit();
                  }}
                >
                  <input
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder={suggestion}
                    maxLength={200}
                    aria-label={t("checkpoint.message")}
                    className="flex-1 min-w-0 text-sm bg-surface-1 border border-line-strong rounded px-2.5 py-1.5 text-ink placeholder:text-ink-faint focus:outline-none focus:border-ink-muted"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    title={t("history.saveTip")}
                    className="text-xs border border-amber-600 text-amber-400 hover:text-amber-300 hover:border-amber-500 px-3 py-1.5 rounded inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Save size={12} />
                    {t(busy ? "checkpoint.saving" : "history.save")}
                  </button>
                </form>
              </div>
            )}
          </section>

          <section aria-labelledby="history-points">
            <h2 id="history-points" className="text-xs uppercase tracking-wider text-ink-muted mb-2">
              {t("history.points")}
            </h2>
            {!log ? (
              <p className="text-sm text-ink-faint">{t("history.loading")}</p>
            ) : log.length === 0 ? (
              <p className="text-sm text-ink-faint">{t("history.noPoints")}</p>
            ) : (
              <div className="flex flex-col gap-5">
                {groups.map((group) => (
                  <div key={group.label}>
                    <h3 className="text-xs text-ink-secondary mb-1">{group.label}</h3>
                    <div className="flex flex-col">
                      {group.runs.map((run) =>
                        run.length === 1 || run[0].manual ? (
                          run.map((entry) => (
                            <PointRow
                              key={entry.id}
                              storyPath={storyPath}
                              entry={entry}
                              isHead={entry.id === log[0].id}
                              busy={busy}
                              onShowDiff={setDiffTarget}
                              onRestoreEntry={restoreEntry}
                              onRestoreAll={restoreAll}
                            />
                          ))
                        ) : (
                          <AutoRun
                            key={run[0].id}
                            entries={run}
                            render={(entry) => (
                              <PointRow
                                key={entry.id}
                                storyPath={storyPath}
                                entry={entry}
                                isHead={entry.id === log[0].id}
                                busy={busy}
                                onShowDiff={setDiffTarget}
                                onRestoreEntry={restoreEntry}
                                onRestoreAll={restoreAll}
                              />
                            )}
                          />
                        ),
                      )}
                    </div>
                  </div>
                ))}
                {hasMore && (
                  <button
                    onClick={() => void loadMore()}
                    className="self-start text-xs text-ink-muted hover:text-ink-secondary"
                  >
                    {t("history.loadMore")}
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {diffTarget && (
        <BodyDiffModal
          title={changeTitle(diffTarget)}
          before={diffTarget.body_before}
          after={diffTarget.body_after}
          onClose={() => setDiffTarget(null)}
        />
      )}
    </div>
  );
}

// Mehrere automatische Punkte hintereinander als eine aufklappbare Zeile.
function AutoRun({ entries, render }: { entries: LogEntry[]; render: (entry: LogEntry) => React.ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const first = entries[entries.length - 1];
  const last = entries[0];
  return (
    <div>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center gap-2.5 py-1.5 text-left text-xs text-ink-faint hover:text-ink-muted"
      >
        <span className="w-10 shrink-0 tabular-nums">{formatTime(last.timestamp)}</span>
        <span className="w-2.5 h-2.5 rounded-full border border-ink-faint shrink-0" />
        <span className="flex-1 truncate">
          {t("history.autoRun", { count: entries.length, from: formatTime(first.timestamp), to: formatTime(last.timestamp) })}
        </span>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>
      {open && <div className="ml-4 border-l border-line pl-2">{entries.map(render)}</div>}
    </div>
  );
}

function PointRow({
  storyPath,
  entry,
  isHead,
  busy,
  onShowDiff,
  onRestoreEntry,
  onRestoreAll,
}: {
  storyPath: string;
  entry: LogEntry;
  isHead: boolean;
  busy: boolean;
  onShowDiff: (change: EntityDiff) => void;
  onRestoreEntry: (commitId: string, change: EntityDiff) => void;
  onRestoreAll: (entry: LogEntry) => void;
}) {
  const changeTitle = useChangeTitle();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [changes, setChanges] = useState<EntityDiff[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || changes || !entry.parent) return;
    invoke<EntityDiff[]>("git_diff_turn", { path: storyPath, before: entry.parent, after: entry.id })
      .then(setChanges)
      .catch((e) => setError(String(e)));
  }, [open, changes, entry, storyPath]);

  return (
    <div>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`w-full flex items-center gap-2.5 py-1.5 text-left text-sm hover:bg-surface-1/50 rounded ${
          entry.manual ? "text-ink" : "text-ink-muted"
        }`}
      >
        <span className="w-10 shrink-0 text-xs text-ink-faint tabular-nums">{formatTime(entry.timestamp)}</span>
        <span
          className={`w-2.5 h-2.5 rounded-full shrink-0 ${entry.manual ? "bg-ink-secondary" : "border border-ink-faint"}`}
          title={t(entry.manual ? "history.manualTip" : "history.autoTip")}
        />
        <span className={`flex-1 truncate ${entry.manual ? "" : "text-xs"}`}>{entry.message}</span>
        {isHead && <span className="text-[10px] text-ink-faint shrink-0">{t("history.current")}</span>}
        {open ? <ChevronDown size={12} className="shrink-0 text-ink-faint" /> : <ChevronRight size={12} className="shrink-0 text-ink-faint" />}
      </button>
      {open && (
        <div className="ml-[3.25rem] mb-3 mt-1 flex flex-col gap-2">
          {!entry.parent ? (
            <p className="text-xs text-ink-faint">{t("history.firstPoint")}</p>
          ) : error ? (
            <p className="text-xs text-red-400">{error}</p>
          ) : !changes ? (
            <p className="text-xs text-ink-faint">{t("history.loading")}</p>
          ) : changes.length === 0 ? (
            <p className="text-xs text-ink-faint">{t("history.noEntryChanges")}</p>
          ) : (
            <div className="bg-surface-1 border border-line rounded-lg px-3 py-2.5">
              {changes.map((change) => {
                // Gelöscht an diesem Punkt: zurückholen heißt den Stand davor.
                const removed = change.kind === "removed";
                return (
                  <EntityCard
                    key={change.path ?? change.entity_id}
                    change={change}
                    onShowDiff={onShowDiff}
                    actions={
                      !isHead || removed ? (
                        <ConfirmButton
                          icon={<RotateCcw size={11} />}
                          label={t(removed ? "history.bringBack" : "history.restoreEntry")}
                          confirmLabel={t("history.restoreConfirm")}
                          title={t(removed ? "history.bringBackTip" : "history.restoreEntryTip", {
                            title: changeTitle(change),
                          })}
                          disabled={busy}
                          onConfirm={() => onRestoreEntry(removed ? entry.parent! : entry.id, change)}
                        />
                      ) : undefined
                    }
                  />
                );
              })}
            </div>
          )}
          {!isHead && (
            <div>
              <ConfirmButton
                icon={<RotateCcw size={11} />}
                label={t("history.restoreAll")}
                confirmLabel={t("history.restoreAllConfirm")}
                title={t("history.restoreAllTip")}
                disabled={busy}
                onConfirm={() => onRestoreAll(entry)}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Zweistufig: erster Klick fragt nach, zweiter führt aus.
function ConfirmButton({
  icon,
  label,
  confirmLabel,
  title,
  disabled,
  onConfirm,
}: {
  icon: React.ReactNode;
  label: string;
  confirmLabel: string;
  title: string;
  disabled: boolean;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const timer = window.setTimeout(() => setAsking(false), 5000);
    return () => window.clearTimeout(timer);
  }, [asking]);

  if (asking) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px]">
        <button
          onClick={() => {
            setAsking(false);
            onConfirm();
          }}
          disabled={disabled}
          className="text-amber-400 hover:text-amber-300 disabled:opacity-50"
        >
          {confirmLabel}
        </button>
        <button onClick={() => setAsking(false)} className="text-ink-faint hover:text-ink-secondary">
          {t("history.cancel")}
        </button>
      </span>
    );
  }
  return (
    <button
      onClick={() => setAsking(true)}
      disabled={disabled}
      title={title}
      className="text-[11px] text-ink-faint hover:text-ink-secondary inline-flex items-center gap-1 disabled:opacity-50"
    >
      {icon}
      {label}
    </button>
  );
}

function formatTime(timestamp: number): string {
  return new Date(timestamp * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

// Tage (Heute, Gestern, Datum), darin Läufe: jeder eigene Punkt für sich,
// aufeinanderfolgende automatische Punkte zusammen.
function groupByDay(entries: LogEntry[], t: TFunction, language: string) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const groups: { label: string; runs: LogEntry[][] }[] = [];
  for (const entry of entries) {
    const date = new Date(entry.timestamp * 1000);
    const label = sameDay(date, today)
      ? t("history.today")
      : sameDay(date, yesterday)
        ? t("history.yesterday")
        : date.toLocaleDateString(language, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    let group = groups[groups.length - 1];
    if (!group || group.label !== label) {
      group = { label, runs: [] };
      groups.push(group);
    }
    const run = group.runs[group.runs.length - 1];
    if (run && !entry.manual && !run[0].manual) run.push(entry);
    else group.runs.push([entry]);
  }
  return groups;
}

// Vorschlag für die Nachricht aus den geänderten Einträgen.
function suggestMessage(worktree: WorktreeDiff | null, changeTitle: (change: EntityDiff) => string, t: TFunction) {
  const titles = [...new Set((worktree?.entities ?? []).map(changeTitle))];
  if (titles.length === 0) return t("history.defaultMessage");
  const shown = titles.slice(0, 3).join(", ");
  return titles.length > 3 ? t("history.suggestionMore", { titles: shown, count: titles.length - 3 }) : shown;
}
