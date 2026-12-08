import { useTranslation } from "react-i18next";
/** WritingDesk — the one writing screen: chapter/scene outline on the left,
 *  the editor for the chosen text beside it (passed as children, see App.tsx),
 *  Kontext/Pfad/Chat in the global side panel. Replaces the round trip through
 *  Manuskript, Kapitel and Szenen for everyday writing; those views still exist
 *  under "Weitere Ansichten" in the sidebar.
 *
 *  Many scenes are written long before they get a chapter, so scenes without
 *  one are a full part of the outline: counted at the top and listed in
 *  timeline order, the order they are planned in.
 *
 *  The outline has two orders. "Timeline" lists every scene under its event,
 *  with the focus character's colour, because events and their clusters are
 *  what the story is remembered by. "Kapitel" is the reading order, where the
 *  book is assembled. Both lead to the same editor.
 *
 *  Tags (see TagField) show on the rows, and one tag can filter the outline
 *  down to a worklist in either order.
 *
 *  A scene simply has its text. On disk that text is still a version file
 *  (selected, otherwise the first one), but versions are no longer shown or
 *  managed here; the safety history replaced them. Scenes
 *  are reordered and moved between chapters by dragging them in the outline,
 *  and chapters by dragging their headings. Renaming is a double-click; a
 *  scene or chapter can be deleted from its row after a safety checkpoint. */

import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { invoke } from "../runtime/tauri";
import { ChevronDown, ChevronRight, Pencil, Plus, Trash2, Unlink, X } from "lucide-react";
import type { Edge, Entity, TimelineItem } from "../types";
import { buildManuscript, resolveChapterScenes, type ManuscriptEntry } from "../lib/manuscriptChapter";
import { sceneSummary } from "../lib/sceneSummary";
import { statusStage } from "../lib/statusMeta";
import { planChapterMove, planSceneMove, renamedSceneId, uniqueId } from "../lib/outlineMove";
import { editorDraftStore } from "../lib/draftStore";
import ConfirmDeleteInline from "./shared/ConfirmDeleteInline";
import { slugify } from "../lib/slugify";
import { useCharacterColors } from "../lib/characterColors";
import { tagsInUse } from "../lib/tags";
import { useSceneUnassignment } from "../hooks/useSceneUnassignment";
import { installDragAutoScroll } from "../lib/dragAutoScroll";
import { withBases } from "../lib/metadataSave";

interface Props {
  entities: Entity[];
  edges: Edge[];
  bodies: Record<string, string>;
  storyPath: string;
  storySlug: string;
  activeEntityId: string | null;
  // null closes the editor (e.g. after deleting the only scene).
  onOpen: (entityKey: string | null) => void;
  // A chapter's name opens its overview (images, status, description, scenes).
  onOpenChapter?: (chapterId: string) => void;
  onReload: () => Promise<void>;
  children: ReactNode;
}

type Adding = { kind: "scene"; chapterId: string } | { kind: "chapter" } | { kind: "rename"; chapterId: string } | { kind: "renameScene"; sceneId: string };
type OutlineMode = "timeline" | "chapters";
const MODE_STORAGE_KEY = "sweb.deskOutlineMode";
type DropTarget = { chapterId: string; beforeSceneId: string | null };

// Survives leaving and re-entering the desk within one app session.
let collapsedChapters = new Set<string>();

function buildOutline(entities: Entity[], bodies: Record<string, string>) {
  const scenes = entities.filter((e) => e.type === "scene");
  const versions = entities.filter((e) => e.type === "scene-version");
  // Chapters arrive in reading order from load_story.
  const chapters = entities
    .filter((e) => e.type === "chapter")
    .map((chapter) => ({ chapter, entries: buildManuscript(resolveChapterScenes(chapter, scenes), versions, bodies) }));
  const placed = new Set(chapters.flatMap((c) => c.entries.map((m) => m.scene.id)));
  const loose = buildManuscript(scenes.filter((s) => !placed.has(s.id)), versions, bodies);
  return { scenes, chapters, loose };
}

function entryKey(entry: ManuscriptEntry): string | null {
  return entry.effectiveVersion ? `${entry.scene.id}::${entry.effectiveVersion.id}` : null;
}

// Where "Schreiben" lands when nothing is open yet: the first scene in reading order.
export function firstDeskTarget(entities: Entity[]): string | null {
  const { chapters, loose } = buildOutline(entities, {});
  for (const entry of [...chapters.flatMap((c) => c.entries), ...loose]) {
    const key = entryKey(entry);
    if (key) return key;
  }
  return null;
}

export default function WritingDesk({ entities, edges, bodies, storyPath, storySlug, activeEntityId, onOpen, onOpenChapter, onReload, children }: Props) {
  const { t, i18n } = useTranslation();
  const number = useMemo(() => new Intl.NumberFormat(i18n.resolvedLanguage), [i18n.resolvedLanguage]);
  const outline = useMemo(() => buildOutline(entities, bodies), [entities, bodies]);
  const { scenes, chapters } = outline;
  // Chronological scene order from the backend; `entities` is a dependency so
  // the order follows reloads (same pattern as ScenesView).
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [mode, setModeState] = useState<OutlineMode>(() => window.localStorage.getItem(MODE_STORAGE_KEY) === "chapters" ? "chapters" : "timeline");
  function setMode(next: OutlineMode) {
    window.localStorage.setItem(MODE_STORAGE_KEY, next);
    setModeState(next);
  }
  const characterColors = useCharacterColors(entities, edges);
  const knownTags = useMemo(() => tagsInUse(entities), [entities]);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const activeFilter = tagFilter && knownTags.includes(tagFilter) ? tagFilter : null;
  const shown = (scene: Entity) => !activeFilter || (scene.tags ?? []).includes(activeFilter);
  const characterName = (id: string) => entities.find((e) => e.type === "character" && e.id === id)?.title ?? id;
  useEffect(() => {
    let cancelled = false;
    invoke<TimelineItem[]>("full_timeline", { path: storyPath })
      .then((items) => {
        if (!cancelled) setTimeline(items);
      })
      .catch(() => { if (!cancelled) setTimeline([]); });
    return () => { cancelled = true; };
  }, [storyPath, entities]);
  const timelineOrder = useMemo(
    () => timeline.flatMap((item) => item.type === "standalone_scene" ? [item.id] : item.scenes.map((s) => s.id)),
    [timeline],
  );
  const loose = useMemo(() => {
    const position = (id: string) => { const at = timelineOrder.indexOf(id); return at === -1 ? Number.MAX_SAFE_INTEGER : at; };
    return [...outline.loose].sort((a, b) => position(a.scene.id) - position(b.scene.id));
  }, [outline.loose, timelineOrder]);
  const looseRef = useRef<HTMLDivElement>(null);
  const outlineRef = useRef<HTMLElement>(null);
  const [collapsed, setCollapsedState] = useState(collapsedChapters);
  const [adding, setAdding] = useState<Adding | null>(null);
  const [title, setTitle] = useState("");
  const [actionBusy, setBusy] = useState(false);
  const unassignment = useSceneUnassignment(entities, storyPath, onReload);
  const busy = actionBusy || unassignment.busy;
  const [error, setError] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [chapterDragId, setChapterDragId] = useState<string | null>(null);
  // Chapter id to insert before, or "end".
  const [chapterDrop, setChapterDrop] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ kind: "scene" | "chapter"; id: string } | null>(null);

  const dragging = !!dragId || !!chapterDragId;
  useEffect(() => {
    if (mode !== "chapters" || !dragging || !outlineRef.current) return;
    return installDragAutoScroll(outlineRef.current);
  }, [mode, dragging, storyPath]);

  const activeSceneId = activeEntityId?.includes("::") ? activeEntityId.split("::")[0] : null;
  const allEntries = useMemo(() => [...chapters.flatMap((c) => c.entries), ...loose], [chapters, loose]);
  const entryFor = (sceneId: string) => allEntries.find((m) => m.scene.id === sceneId);
  const offTimeline = allEntries.filter((m) => !timelineOrder.includes(m.scene.id));

  function toggleChapter(id: string) {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    collapsedChapters = next;
    setCollapsedState(next);
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    unassignment.dismiss();
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  function openScene(entry: ManuscriptEntry) {
    const key = entryKey(entry);
    if (key) return onOpen(key);
    // A scene without any text file yet: create the first version on demand.
    void run(async () => {
      await invoke("create_scene_version", { path: storyPath, sceneId: entry.scene.id, versionId: "v1", label: "", status: "draft" });
      await onReload();
      onOpen(`${entry.scene.id}::v1`);
    });
  }

  function submitAdding() {
    const name = title.trim();
    if (!adding || !name) return;
    const id = uniqueId(slugify(name) || adding.kind, entities.map((e) => e.id));
    void run(async () => {
      if (adding.kind === "renameScene") {
        const target = scenes.find((s) => s.id === adding.sceneId);
        if (target && target.title !== name) {
          // Title, id and filenames change together; references follow (see writer::rename_scene).
          const newId = renamedSceneId(target.id, name, entities.map((e) => e.id));
          const reopen = newId !== target.id && activeEntityId?.startsWith(`${target.id}::`)
            ? `${newId}::${activeEntityId.slice(target.id.length + 2)}` : null;
          if (newId !== target.id) {
            if (!await editorDraftStore.flushStory(storyPath)) throw new Error(t("writing.renameBlocked"));
            await checkpoint(`Vor dem Umbenennen der Szene „${target.title}“`);
            // The files are replaced, so the editor lets go of them first.
            if (reopen) onOpen(null);
          }
          try {
            await invoke("rename_scene", { path: storyPath, sceneId: target.id, newId, title: name });
          } catch (e) {
            if (reopen) onOpen(activeEntityId);
            throw e;
          }
          await onReload();
          if (reopen) onOpen(reopen);
        }
      } else if (adding.kind === "rename") {
        const target = chapters.find((c) => c.chapter.id === adding.chapterId)?.chapter;
        // Metadata-only write: the chapter's own notes text stays as it is on disk.
        if (target && target.title !== name) {
          await invoke("update_entities_batch", { path: storyPath, updates: withBases([{ entity: { ...target, title: name } }], entities) });
          await onReload();
        }
      } else if (adding.kind === "chapter") {
        const last = chapters[chapters.length - 1]?.chapter.id ?? "";
        await invoke("create_chapter", { path: storyPath, chapterId: id, story: storySlug, title: name, after: last });
        await onReload();
      } else {
        const target = chapters.find((c) => c.chapter.id === adding.chapterId);
        if (!target) return;
        // Timeline placement is planning work; a new scene starts unplaced.
        await invoke("create_scene", { path: storyPath, sceneId: id, story: storySlug, title: name, focus: "", location: "", characters: [], after: "", event: "" });
        await invoke("create_scene_version", { path: storyPath, sceneId: id, versionId: "v1", label: "", status: "draft" });
        await invoke("update_entities_batch", {
          path: storyPath,
          updates: withBases([
            { entity: { ...target.chapter, order: [...target.entries.map((m) => m.scene.id), id] } },
            { entity: { type: "scene", id, title: name, story: storySlug, characters: [], images: [], chapter: adding.chapterId } },
          ], entities),
        });
        await onReload();
        onOpen(`${id}::v1`);
      }
      setAdding(null);
      setTitle("");
    });
  }

  // Deleting removes files, so a safety checkpoint comes first; if that fails, nothing is deleted.
  async function checkpoint(message: string) {
    try {
      await invoke("git_checkpoint", { path: storyPath, message });
    } catch (e) {
      throw new Error(t("writing.checkpointFailed", { detail: String(e) }));
    }
  }

  function deleteScene(scene: Entity) {
    void run(async () => {
      // Unsaved text goes to disk first, so neither the checkpoint nor the editor loses it.
      if (!await editorDraftStore.flushStory(storyPath)) throw new Error(t("writing.deleteBlocked"));
      await checkpoint(`Vor dem Löschen der Szene „${scene.title}“`);
      if (scene.id === activeSceneId) {
        const at = allEntries.findIndex((m) => m.scene.id === scene.id);
        const neighbour = allEntries[at + 1] ?? allEntries[at - 1];
        onOpen(neighbour ? entryKey(neighbour) : null);
      }
      await invoke("delete_scene", { path: storyPath, sceneId: scene.id });
      setConfirmDelete(null);
      await onReload();
    });
  }

  function deleteChapter(chapter: Entity) {
    void run(async () => {
      await checkpoint(`Vor dem Löschen des Kapitels „${chapter.title}“`);
      // The scenes stay; they move to "Ohne Kapitel", and the next chapter takes this one's place.
      await invoke("delete_entity", { path: storyPath, id: chapter.id });
      setConfirmDelete(null);
      await onReload();
    });
  }

  function dropChapter(beforeChapterId: string | null) {
    const chapterId = chapterDragId;
    setChapterDragId(null);
    setChapterDrop(null);
    if (!chapterId) return;
    const updates = planChapterMove(chapters.map((c) => c.chapter), chapterId, beforeChapterId);
    if (!updates) return;
    void run(async () => {
      await invoke("update_entities_batch", { path: storyPath, updates: withBases(updates, entities) });
      await onReload();
    });
  }

  function chapterDragOver(e: DragEvent, target: string) {
    if (!chapterDragId) return;
    e.preventDefault();
    e.stopPropagation();
    if (chapterDrop !== target) setChapterDrop(target);
  }

  function dropOn(target: DropTarget) {
    const sceneId = dragId;
    setDragId(null);
    setDropTarget(null);
    if (!sceneId) return;
    const updates = planSceneMove(
      chapters.map((c) => ({ chapter: c.chapter, sceneIds: c.entries.map((m) => m.scene.id) })),
      scenes, sceneId, target.chapterId, target.beforeSceneId,
    );
    if (!updates) return;
    void run(async () => {
      await invoke("update_entities_batch", { path: storyPath, updates: withBases(updates, entities) });
      await onReload();
    });
  }

  function dragOver(e: DragEvent, target: DropTarget) {
    if (!dragId) return;
    e.preventDefault();
    e.stopPropagation();
    if (dropTarget?.chapterId !== target.chapterId || dropTarget.beforeSceneId !== target.beforeSceneId) setDropTarget(target);
  }

  const isDrop = (chapterId: string, beforeSceneId: string | null) =>
    dropTarget?.chapterId === chapterId && dropTarget.beforeSceneId === beforeSceneId;

  function sceneRow(entry: ManuscriptEntry, chapterId: string | null) {
    const { scene, words } = entry;
    const active = scene.id === activeSceneId;
    if (adding?.kind === "renameScene" && adding.sceneId === scene.id) return <div key={scene.id}>{titleInput(t("writing.titleScene"))}</div>;
    if (confirmDelete?.kind === "scene" && confirmDelete.id === scene.id) {
      return (
        <div key={scene.id} className="pl-5 pr-2 py-1.5 bg-surface-1 space-y-1">
          <p className="text-xs text-ink-secondary truncate" title={scene.title}>{t("writing.deleteSceneQuestion", { title: scene.title })}</p>
          <ConfirmDeleteInline variant="text" prompt="" saving={busy} onConfirm={() => deleteScene(scene)} onCancel={() => setConfirmDelete(null)} />
        </div>
      );
    }
    return (
      <div
        key={scene.id}
        draggable={mode === "chapters"}
        onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", scene.id); setDragId(scene.id); }}
        onDragEnd={() => { setDragId(null); setDropTarget(null); }}
        onDragOver={chapterId ? (e) => dragOver(e, { chapterId, beforeSceneId: scene.id }) : undefined}
        onDrop={chapterId ? (e) => { e.preventDefault(); e.stopPropagation(); dropOn({ chapterId, beforeSceneId: scene.id }); } : undefined}
        className={`group relative flex items-center border-t-2 ${chapterId && isDrop(chapterId, scene.id) ? "border-ink-secondary" : "border-transparent"} ${dragId === scene.id ? "opacity-40" : ""}`}
      >
        <button
          onClick={() => openScene(entry)}
          onDoubleClick={() => { setTitle(scene.title); setAdding({ kind: "renameScene", sceneId: scene.id }); }}
          aria-current={active ? "page" : undefined}
          title={sceneSummary(bodies[scene.id] ?? "").trim() || scene.title}
          className={`flex-1 min-w-0 flex items-center gap-2 pl-5 pr-2 py-1.5 text-left text-sm cursor-pointer ${
            active ? "bg-surface-1 text-ink" : "text-ink-muted hover:text-ink-secondary hover:bg-surface-1/50"
          }`}
        >
          {scene.focus && (
            <span className={`shrink-0 max-w-16 truncate rounded px-1 text-[9px] font-semibold uppercase tracking-wide ${characterColors.get(scene.focus) ?? "bg-surface-2 text-ink-muted"}`} title={t("writing.focus", { name: characterName(scene.focus) })}>
              {characterName(scene.focus).split(" ")[0]}
            </span>
          )}
          <span className="truncate flex-1">{scene.title}</span>
          {(scene.tags ?? []).slice(0, 2).map((tag) => (
            <span key={tag} className="shrink-0 max-w-16 truncate rounded border border-line-strong px-1 text-[9px] text-ink-muted" title={t("writing.tag", { name: tag })}>{tag}</span>
          ))}
          {(scene.tags ?? []).length > 2 && <span className="shrink-0 text-[9px] text-ink-faint" title={(scene.tags ?? []).join(", ")}>+{(scene.tags ?? []).length - 2}</span>}
          {words > 0 && <span className="text-[10px] text-ink-faint tabular-nums shrink-0">{number.format(words)}</span>}
        </button>
        <div className={`absolute right-1 hidden group-hover:flex group-focus-within:flex items-center rounded ${active ? "bg-surface-1" : "bg-surface-0"}`}>
          {chapterId && (
            <button onClick={() => { if (!busy) void unassignment.removeScene(scene.id, chapterId); }} disabled={busy} title={t("writing.removeTip")} aria-label={t("writing.removeFromChapter", { title: scene.title })} className="p-1 rounded text-ink-faint hover:text-ink-secondary hover:bg-surface-2 disabled:opacity-30">
              <Unlink size={11} />
            </button>
          )}
          <button onClick={() => { setTitle(scene.title); setAdding({ kind: "renameScene", sceneId: scene.id }); }} title={t("writing.rename", { title: scene.title })} aria-label={t("writing.rename", { title: scene.title })} className="p-1 rounded text-ink-faint hover:text-ink-secondary hover:bg-surface-2">
            <Pencil size={11} />
          </button>
          <button onClick={() => setConfirmDelete({ kind: "scene", id: scene.id })} title={t("writing.delete", { title: scene.title })} aria-label={t("writing.delete", { title: scene.title })} className="p-1 rounded text-ink-faint hover:text-red-400 hover:bg-surface-2">
            <Trash2 size={11} />
          </button>
        </div>
      </div>
    );
  }

  const titleInput = (placeholder: string) => (
    <input
      autoFocus
      value={title}
      disabled={busy}
      onChange={(e) => setTitle(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") submitAdding();
        if (e.key === "Escape") { setAdding(null); setTitle(""); }
      }}
      onBlur={() => { if (!title.trim() || adding?.kind === "rename" || adding?.kind === "renameScene") { setAdding(null); setTitle(""); } }}
      placeholder={placeholder}
      aria-label={placeholder}
      className="mx-3 my-1 w-[calc(100%-1.5rem)] bg-surface-0 border border-line-strong rounded px-2 py-1 text-sm text-ink outline-none focus:border-ink-muted"
    />
  );

  return (
    <div className="h-full flex min-w-0">
      <aside className="w-64 shrink-0 border-r border-line flex flex-col min-h-0">
        <div role="tablist" aria-label={t("writing.order")} className="shrink-0 flex gap-1 px-2 py-1.5 border-b border-line">
          {(["timeline", "chapters"] as const).map((value) => (
            <button
              key={value}
              role="tab"
              aria-selected={mode === value}
              onClick={() => setMode(value)}
              className={`flex-1 px-2 py-1 rounded text-xs font-medium cursor-pointer ${
                mode === value ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary hover:bg-surface-1"
              }`}
            >
              {t(`nav.${value}`)}
            </button>
          ))}
        </div>
        {knownTags.length > 0 && (
          <div className="shrink-0 flex flex-wrap items-center gap-1 px-2 py-1.5 border-b border-line" aria-label={t("writing.filter")}>
            {knownTags.map((tag) => (
              <button
                key={tag}
                onClick={() => setTagFilter(activeFilter === tag ? null : tag)}
                aria-pressed={activeFilter === tag}
                className={`rounded border px-1.5 py-0.5 text-[11px] cursor-pointer ${
                  activeFilter === tag ? "border-ink-secondary bg-surface-2 text-ink" : "border-line-strong text-ink-muted hover:text-ink-secondary"
                }`}
              >
                {tag}
              </button>
            ))}
            {activeFilter && (
              <span className="text-[11px] text-ink-faint ml-auto">
                {t("writing.filterCount", { shown: number.format(scenes.filter(shown).length), total: number.format(scenes.length) })}
              </span>
            )}
          </div>
        )}
        {mode === "chapters" && !activeFilter && loose.length > 0 && (
          <button
            onClick={() => looseRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
            className="shrink-0 px-3 py-2 border-b border-line text-left text-xs text-ink-muted hover:text-ink-secondary cursor-pointer"
          >
            {t("writing.sceneCount", { count: scenes.length, formatted: number.format(scenes.length) })} · <span className="underline underline-offset-2">{t("writing.looseCount", { formatted: number.format(loose.length) })}</span>
          </button>
        )}
        {mode === "timeline" && (
          <nav aria-label={t("writing.outline")} className="flex-1 min-h-0 overflow-y-auto py-2">
            {timeline.map((item, index) => {
              if (item.type === "standalone_scene") {
                const entry = entryFor(item.id);
                return entry && shown(entry.scene) ? <div key={`scene-${item.id}`} className="pb-2">{sceneRow(entry, null)}</div> : null;
              }
              const rows = item.scenes.map((stub) => entryFor(stub.id)).filter((m): m is ManuscriptEntry => !!m && shown(m.scene));
              // While filtering, events without a matching scene would only be noise.
              if ((item.type === "unassigned_bucket" || activeFilter) && rows.length === 0) return null;
              return (
                <div key={item.type === "event" ? `event-${item.id}` : `bucket-${index}`} className="pb-2">
                  <div className="px-3 pt-1.5 pb-1">
                    {item.type === "event" && item.date && <div className="text-[10px] text-ink-faint tabular-nums">{item.date}</div>}
                    <div className={`text-xs font-semibold ${rows.length > 0 ? "text-ink-secondary" : "text-ink-faint"}`} title={item.type === "event" ? item.description || item.title : undefined}>
                      {item.type === "event" ? item.title : t("writing.noEvent")}
                    </div>
                  </div>
                  {rows.map((entry) => sceneRow(entry, null))}
                </div>
              );
            })}
            {offTimeline.some((m) => shown(m.scene)) && timeline.length > 0 && (
              <div className="mt-2 pt-2 border-t border-line">
                <div className="px-3 py-1.5 text-xs font-semibold text-ink-muted">{t("writing.notInTimeline")}</div>
                {offTimeline.filter((m) => shown(m.scene)).map((entry) => sceneRow(entry, null))}
              </div>
            )}
            {timeline.length === 0 && <p className="px-3 py-2 text-xs text-ink-faint">{t("writing.emptyTimeline")}</p>}
          </nav>
        )}
        {mode === "chapters" && (
        <nav ref={outlineRef} aria-label={t("writing.outline")} className="flex-1 min-h-0 overflow-y-auto py-2">
          {chapters.map(({ chapter, entries: allChapterEntries }, index) => {
            const open = !collapsed.has(chapter.id);
            const entries = allChapterEntries.filter((m) => shown(m.scene));
            if (activeFilter && entries.length === 0) return null;
            return (
              <div
                key={chapter.id}
                onDragOver={(e) => dragOver(e, { chapterId: chapter.id, beforeSceneId: null })}
                onDrop={(e) => { e.preventDefault(); dropOn({ chapterId: chapter.id, beforeSceneId: null }); }}
                className={`pb-2 ${isDrop(chapter.id, null) ? "bg-surface-1/60" : ""}`}
              >
                {adding?.kind === "rename" && adding.chapterId === chapter.id ? titleInput(t("writing.titleChapter")) : confirmDelete?.kind === "chapter" && confirmDelete.id === chapter.id ? (
                  <div className="px-2 py-1.5 bg-surface-1 space-y-1">
                    <p className="text-xs text-ink-secondary">{t("writing.deleteChapterQuestion", { title: chapter.title })}</p>
                    <ConfirmDeleteInline variant="text" prompt="" saving={busy} onConfirm={() => deleteChapter(chapter)} onCancel={() => setConfirmDelete(null)} />
                  </div>
                ) : (
                <div
                  draggable
                  onDragStart={(e) => { e.stopPropagation(); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", chapter.id); setChapterDragId(chapter.id); }}
                  onDragEnd={() => { setChapterDragId(null); setChapterDrop(null); }}
                  onDragOver={(e) => chapterDragOver(e, chapter.id)}
                  onDrop={(e) => { if (!chapterDragId) return; e.preventDefault(); e.stopPropagation(); dropChapter(chapter.id); }}
                  className={`group flex items-center pr-2 border-t-2 ${chapterDrop === chapter.id ? "border-ink-secondary" : "border-transparent"} ${chapterDragId === chapter.id ? "opacity-40" : ""}`}
                >
                  {/* The arrow folds the chapter; its name opens the chapter's
                      overview (and unfolds it). */}
                  <button
                    onClick={() => toggleChapter(chapter.id)}
                    aria-expanded={open}
                    aria-label={t(open ? "writing.collapseChapter" : "writing.expandChapter", { title: chapter.title })}
                    className="shrink-0 pl-2 pr-0.5 py-1.5 text-ink-muted hover:text-ink"
                  >
                    {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </button>
                  <button
                    onClick={() => {
                      if (!open) toggleChapter(chapter.id);
                      if (onOpenChapter) onOpenChapter(chapter.id);
                    }}
                    onDoubleClick={() => { setTitle(chapter.title); setAdding({ kind: "rename", chapterId: chapter.id }); }}
                    title={t("writing.openChapter", { title: chapter.title })}
                    className={`flex-1 min-w-0 flex items-center gap-1.5 pl-1 py-1.5 text-left text-xs font-semibold cursor-pointer ${
                      activeEntityId === chapter.id ? "text-ink" : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    <span className="text-ink-muted tabular-nums shrink-0">{index + 1}</span>
                    <span className="truncate">{chapter.title}</span>
                    <span
                      className={`shrink-0 w-1.5 h-1.5 rounded-full ${statusStage(chapter.status).dotClass}`}
                      title={t(`status.${statusStage(chapter.status).key || "new"}`)}
                    />
                  </button>
                  <button
                    onClick={() => { setTitle(chapter.title); setAdding({ kind: "rename", chapterId: chapter.id }); }}
                    title={t("writing.rename", { title: chapter.title })}
                    aria-label={t("writing.rename", { title: chapter.title })}
                    className="shrink-0 p-1 rounded text-ink-faint opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-ink-secondary hover:bg-surface-2"
                  >
                    <Pencil size={11} />
                  </button>
                  <button
                    onClick={() => setConfirmDelete({ kind: "chapter", id: chapter.id })}
                    title={t("writing.delete", { title: chapter.title })}
                    aria-label={t("writing.delete", { title: chapter.title })}
                    className="shrink-0 p-1 rounded text-ink-faint opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-red-400 hover:bg-surface-2"
                  >
                    <Trash2 size={11} />
                  </button>
                  <button
                    onClick={() => { if (!open) toggleChapter(chapter.id); setTitle(""); setAdding({ kind: "scene", chapterId: chapter.id }); }}
                    title={t("writing.addScene", { title: chapter.title })}
                    aria-label={t("writing.addScene", { title: chapter.title })}
                    className="shrink-0 p-1 rounded text-ink-faint opacity-60 group-hover:opacity-100 focus-visible:opacity-100 hover:text-ink-secondary hover:bg-surface-2"
                  >
                    <Plus size={12} />
                  </button>
                </div>
                )}
                {open && entries.map((entry) => sceneRow(entry, chapter.id))}
                {open && entries.length === 0 && adding?.kind !== "scene" && (
                  <p className="pl-7 pr-2 py-1 text-xs text-ink-faint">{t("writing.emptyChapter")}</p>
                )}
                {adding?.kind === "scene" && adding.chapterId === chapter.id && titleInput(t("writing.newSceneTitle"))}
              </div>
            );
          })}

          {adding?.kind === "chapter" ? titleInput(t("writing.newChapterTitle")) : (
            <button
              onClick={() => { setTitle(""); setAdding({ kind: "chapter" }); }}
              onDragOver={(e) => chapterDragOver(e, "end")}
              onDrop={(e) => { if (!chapterDragId) return; e.preventDefault(); dropChapter(null); }}
              className={`w-full flex items-center gap-1.5 pl-2 pr-2 py-1.5 text-xs text-ink-muted hover:text-ink-secondary cursor-pointer border-t-2 ${chapterDrop === "end" ? "border-ink-secondary" : "border-transparent"}`}
            >
              <Plus size={12} /> {t("writing.addChapter")}
            </button>
          )}

          {loose.some((m) => shown(m.scene)) && (
            <div ref={looseRef} className="mt-3 pt-2 border-t border-line">
              <div className="pl-2 pr-2 py-1.5 text-xs font-semibold text-ink-secondary" title={t("writing.looseHint")}>
                {t("writing.looseHeading", { formatted: number.format(loose.length) })}
                <span className="block font-normal text-ink-faint">{t("writing.timelineOrder")}</span>
              </div>
              {loose.filter((m) => shown(m.scene)).map((entry) => sceneRow(entry, null))}
            </div>
          )}
        </nav>
        )}
        {unassignment.pendingUndo && (
          <div role="status" className="px-3 py-2 text-xs text-ink-secondary border-t border-line break-words">
            <button onClick={unassignment.dismiss} title={t("writing.dismiss")} aria-label={t("writing.dismiss")} className="float-right ml-2 p-0.5 rounded text-ink-faint hover:text-ink-secondary"><X size={11} /></button>
            {t("writing.unassigned", { title: unassignment.pendingUndo.title })}
            <button onClick={() => { if (!busy) void unassignment.undoRemoval(); }} disabled={busy} className="block mt-1 underline underline-offset-2 disabled:opacity-30">{t("writing.undo")}</button>
          </div>
        )}
        {(error || unassignment.error) && <p role="alert" className="px-3 py-2 text-xs text-red-400 border-t border-line break-words">{error || unassignment.error}</p>}
      </aside>

      <div className="flex-1 min-w-0 h-full flex flex-col">
        <div className="flex-1 min-h-0">
          {children ?? (
            <p className="p-6 text-sm text-ink-muted">
              {chapters.length === 0 ? t("writing.start") : t("writing.chooseScene")}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
