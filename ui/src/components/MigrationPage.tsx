/** MigrationPage — stands in for every view of a story while its scenes still
 *  have the earlier format, with version files. Such a story can be read here
 *  and converted, but not changed: every command that writes refuses it
 *  (`story_needs_migration`).
 *
 *  It shows what the conversion would do before anything happens
 *  (preview_scene_migration). migrate_scenes makes a checkpoint first, so the
 *  history can bring the old state back.
 *
 *  An unsaved text of a scene cannot be written into the old files any more and
 *  its key means another text afterwards. Those texts are shown to be copied,
 *  and the conversion waits until none is left. */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { AlertCircle, Copy, Loader2, Trash2 } from "lucide-react";
import { invoke } from "../runtime/tauri";
import { editorDraftStore } from "../lib/draftStore";
import { resolveChapterScenes } from "../lib/manuscriptChapter";
import { renderMarkdown } from "../lib/markdown";
import type { Entity, StoryData } from "../types";

type Notice =
  | { kind: "section_to_notes"; heading: string; words: number }
  | { kind: "version_to_notes"; version: string }
  | { kind: "heading_dropped"; heading: string }
  | { kind: "field_dropped"; field: string; value: string }
  | { kind: "status_taken"; status: string };

type Problem =
  | { kind: "unreadable_file"; file: string }
  | { kind: "scene_missing"; file: string; scene: string }
  | { kind: "duplicate_scene"; scene: string; files: string[] }
  | { kind: "text_lost"; scene: string; lines: number };

interface Preview {
  scenes: number;
  beats: number;
  notes: number;
  version_files: number;
  prose_words: number;
  notices: { scene: string; notices: Notice[] }[];
  mentions: string[];
  problems: Problem[];
}

interface Props {
  storyPath: string;
  story: StoryData;
  onReload: () => Promise<void>;
  onOpenSettings: () => void;
}

const noticeText = ({ kind, ...values }: Notice, t: TFunction) => t(`migration.notice.${kind}`, values);

function problemText(problem: Problem, t: TFunction): string {
  const { kind, ...values } = problem;
  return t(`migration.problem.${kind}`, { ...values, files: problem.kind === "duplicate_scene" ? problem.files.join(", ") : undefined });
}

const BUTTON = "rounded border border-line-strong px-2 py-1 text-xs text-ink-secondary hover:text-ink hover:bg-surface-1 disabled:opacity-40";

export default function MigrationPage({ storyPath, story, onReload, onOpenSettings }: Props) {
  const { t, i18n } = useTranslation();
  const number = useMemo(() => new Intl.NumberFormat(i18n.resolvedLanguage), [i18n.resolvedLanguage]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);
  const [running, setRunning] = useState(false);
  const [, setDraftCount] = useState(0);
  useEffect(() => editorDraftStore.subscribe(() => setDraftCount((n) => n + 1)), []);

  const fail = useCallback((e: unknown) => {
    const code = (e as { failure?: { code?: string } } | null)?.failure?.code;
    setError({ message: String(e), code });
  }, []);

  // `story` is new after every reload, so the preview follows changed files.
  useEffect(() => {
    let cancelled = false;
    invoke<Preview>("preview_scene_migration", { path: storyPath })
      .then((result) => { if (!cancelled) setPreview(result); })
      .catch((e) => { if (!cancelled) fail(e); });
    return () => { cancelled = true; };
  }, [storyPath, story, fail]);

  const scenes = useMemo(() => {
    const all = story.entities.filter((e) => e.type === "scene");
    const placed = story.entities.filter((e) => e.type === "chapter").flatMap((chapter) => resolveChapterScenes(chapter, all));
    return [...new Set([...placed, ...all])];
  }, [story]);
  const sceneTitle = (id: string) => scenes.find((s) => s.id === id)?.title ?? id;

  const sceneIds = new Set(scenes.map((s) => s.id));
  const unsaved = editorDraftStore.unsaved(storyPath).filter(({ entityKey }) => sceneIds.has(entityKey.split("::")[0]));

  async function migrate() {
    if (running) return;
    setRunning(true);
    setError(null);
    try {
      await invoke("migrate_scenes", { path: storyPath });
    } catch (e) {
      fail(e);
    }
    // Also after an error: some of the files may be new already.
    await onReload();
    setRunning(false);
  }

  const blocked = !preview || preview.problems.length > 0 || unsaved.length > 0;

  return (
    <div className="max-w-3xl mx-auto p-6 space-y-6 text-sm text-ink-secondary">
      <header className="space-y-2">
        <h2 className="text-lg font-semibold text-ink">{t("migration.title")}</h2>
        <p>{t("migration.intro")}</p>
        <p>{t("migration.safety")}</p>
      </header>

      {!preview && !error && <p className="flex items-center gap-2 text-ink-muted"><Loader2 size={14} className="animate-spin" /> {t("migration.checking")}</p>}

      {preview && (
        <section>
          <h3 className="font-medium text-ink mb-1">{t("migration.result")}</h3>
          <ul className="list-disc pl-5 space-y-0.5">
            <li>{t("migration.sceneFiles", { count: preview.scenes, formatted: number.format(preview.scenes), words: number.format(preview.prose_words) })}</li>
            <li>{t("migration.sideFiles", { beats: number.format(preview.beats), notes: number.format(preview.notes) })}</li>
            <li>{t("migration.versionFiles", { count: preview.version_files, formatted: number.format(preview.version_files) })}</li>
          </ul>
        </section>
      )}

      {preview && preview.problems.length > 0 && (
        <section role="alert" className="rounded border border-red-900 p-3">
          <h3 className="font-medium text-red-400 mb-1">{t("migration.problems")}</h3>
          <ul className="list-disc pl-5 space-y-0.5">
            {preview.problems.map((problem, i) => <li key={i} className="break-words">{problemText(problem, t)}</li>)}
          </ul>
        </section>
      )}

      {unsaved.length > 0 && (
        <section className="rounded border border-amber-800 p-3 space-y-2">
          <h3 className="font-medium text-amber-400">{t("migration.unsaved")}</h3>
          <p>{t("migration.unsavedHelp")}</p>
          {unsaved.map(({ entityKey, snapshot }) => (
            <details key={entityKey}>
              <summary className="cursor-pointer">{sceneTitle(entityKey.split("::")[0])} <span className="text-ink-faint">({entityKey})</span></summary>
              <pre className="font-editor whitespace-pre-wrap max-h-64 overflow-auto my-2 p-2 rounded bg-surface-1">{snapshot.body}</pre>
              <div className="flex gap-2">
                <button className={BUTTON} onClick={() => { navigator.clipboard.writeText(snapshot.body).catch(fail); }}>
                  <Copy size={11} className="inline mr-1" />{t("migration.copy")}
                </button>
                <button className={BUTTON} disabled={snapshot.isSaving} onClick={() => editorDraftStore.discard(storyPath, entityKey)}>
                  <Trash2 size={11} className="inline mr-1" />{t("migration.discard")}
                </button>
              </div>
            </details>
          ))}
        </section>
      )}

      {preview && preview.notices.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium text-ink">{t("migration.notices", { count: preview.notices.length })}</summary>
          <p className="mt-1 text-ink-muted">{t("migration.noticesHelp")}</p>
          <dl className="mt-2 space-y-2">
            {preview.notices.map(({ scene, notices }) => (
              <div key={scene}>
                <dt className="text-ink">{sceneTitle(scene)}</dt>
                {notices.map((notice, i) => <dd key={i} className="pl-4 break-words">{noticeText(notice, t)}</dd>)}
              </div>
            ))}
          </dl>
        </details>
      )}

      {preview && preview.mentions.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium text-ink">{t("migration.mentions", { count: preview.mentions.length })}</summary>
          <p className="mt-1 text-ink-muted">{t("migration.mentionsHelp")}</p>
          <ul className="mt-1 list-disc pl-5">{preview.mentions.map((file) => <li key={file} className="break-words">{file}</li>)}</ul>
        </details>
      )}

      {error && (
        <div role="alert" className="flex items-start gap-2 text-red-400">
          <AlertCircle size={14} className="shrink-0 mt-0.5" />
          <p className="break-words min-w-0">
            {error.message}
            {error.code === "git_disabled" && <button onClick={onOpenSettings} className="ml-2 underline underline-offset-2">{t("migration.openSettings")}</button>}
          </p>
        </div>
      )}

      <button
        onClick={() => void migrate()}
        disabled={blocked || running}
        className="rounded bg-ink text-surface-0 px-3 py-1.5 text-sm font-medium inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-40"
      >
        {running && <Loader2 size={14} className="animate-spin" />}
        {t(running ? "migration.running" : "migration.start")}
      </button>

      <section className="border-t border-line pt-4">
        <h3 className="font-medium text-ink">{t("migration.read")}</h3>
        <p className="text-ink-muted mb-2">{t("migration.readHelp")}</p>
        {scenes.map((scene) => <SceneReading key={scene.id} scene={scene} story={story} />)}
      </section>
    </div>
  );
}

// A scene's files as they are, summary first and then every version.
function SceneReading({ scene, story }: { scene: Entity; story: StoryData }) {
  const [open, setOpen] = useState(false);
  const versions = story.entities.filter((e) => e.type === "scene-version" && e.scene === scene.id);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="border-b border-line py-1.5">
      <summary className="cursor-pointer text-ink">{scene.title}</summary>
      {open && (
        <div className="py-3 space-y-4 leading-relaxed">
          <div>{renderMarkdown(story.bodies[scene.id] ?? "")}</div>
          {versions.map((version) => (
            <div key={version.id} className="space-y-2">
              {versions.length > 1 && <p className="text-xs text-ink-faint">{version.label || version.id}</p>}
              <div>{renderMarkdown(story.bodies[`${scene.id}::${version.id}`] ?? "")}</div>
            </div>
          ))}
        </div>
      )}
    </details>
  );
}
