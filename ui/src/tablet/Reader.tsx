/** A chapter as continuous text. A tap on a paragraph opens it for correction. */

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronLeft, ChevronRight, List, Moon, Sun, X } from "lucide-react";
import { paragraphsOf } from "../lib/correction";
import { resolveChapterScenes } from "../lib/manuscriptChapter";
import { renderMarkdown } from "../lib/markdown";
import { applyTheme } from "../lib/theme";
import type { Entity } from "../types";
import { ApiError, type TabletScene, type TabletStory } from "./api";
import { saveEdit, storedEdit, storeEdit, type Conflict, type Edit } from "./edit";

const SIZES = [16, 18, 20, 22, 25, 28, 32];
const SIZE_KEY = "sweb.tablet.size";
// Holds the scenes that belong to no chapter.
const LOOSE = "";

interface Place {
  chapter: string;
  scene?: string;
  line?: number;
}

const placeKey = (story: string) => `sweb.tablet.place.${story}`;

function storedPlace(story: string): Place | null {
  try {
    return JSON.parse(localStorage.getItem(placeKey(story)) ?? "null") as Place | null;
  } catch {
    return null;
  }
}

interface ChapterView {
  id: string;
  title: string;
  scenes: TabletScene[];
}

function chaptersOf(story: TabletStory, loose: string): ChapterView[] {
  const scenes = story.scenes.map((s) => ({ ...s, type: "scene", chapter: s.chapter ?? undefined }));
  const placed = new Set<string>();
  const chapters = story.chapters.map((chapter) => {
    const own = resolveChapterScenes({ ...chapter, type: "chapter" } as Entity, scenes) as unknown as TabletScene[];
    own.forEach((s) => placed.add(s.id));
    return { id: chapter.id, title: chapter.title || chapter.id, scenes: own };
  });
  const rest = story.scenes.filter((s) => !placed.has(s.id));
  return rest.length ? [...chapters, { id: LOOSE, title: loose, scenes: rest }] : chapters;
}

export default function Reader({ story, reachable, onSaved, onUnpaired }: {
  story: TabletStory;
  reachable: boolean;
  onSaved: (scene: string, text?: { body: string; revision: string }) => void;
  onUnpaired: () => void;
}) {
  const { t } = useTranslation();
  const storyId = story.story!;
  const chapters = useMemo(() => chaptersOf(story, t("tablet.noChapter")), [story, t]);
  const [edit, setEditState] = useState<Edit | null>(() => storedEdit(storyId));
  const [chapterId, setChapterId] = useState<string | null>(() => {
    const open = storedEdit(storyId);
    return chapters.find((c) => c.scenes.some((s) => s.id === open?.scene))?.id ?? storedPlace(storyId)?.chapter ?? null;
  });
  const [listOpen, setListOpen] = useState(false);
  const [sceneId, setSceneId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [size, setSize] = useState(() => {
    const stored = SIZES.indexOf(Number(localStorage.getItem(SIZE_KEY)));
    return stored < 0 ? 2 : stored;
  });
  const [light, setLight] = useState(() => document.documentElement.dataset.theme === "light");
  const text = useRef<HTMLDivElement>(null);

  const index = Math.max(0, chapters.findIndex((c) => c.id === chapterId));
  const chapter = chapters[index] as (typeof chapters)[number] | undefined;
  const scene = chapter?.scenes.find((s) => s.id === sceneId) ?? chapter?.scenes[0];
  // All scenes in reading order, to step from one to the next across chapters.
  const sequence = useMemo(() => chapters.flatMap((c) => c.scenes.map((s) => ({ chapter: c.id, scene: s.id }))), [chapters]);
  const at = sequence.findIndex((e) => e.scene === scene?.id);
  const editedScene = edit && story.scenes.find((s) => s.id === edit.scene);

  function setEdit(next: Edit | null) {
    setEditState(next);
    storeEdit(storyId, next);
  }

  // Back to the paragraph that was at the top, or to the open correction.
  const opened = useRef(false);
  useLayoutEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const place = storedPlace(storyId);
    const target = edit
      ? text.current?.querySelector("[data-edit]")
      : place && text.current?.querySelector(`[data-scene="${CSS.escape(place.scene ?? "")}"] [data-line="${place.line}"]`);
    target?.scrollIntoView({ block: edit ? "center" : "start" });
  }, [storyId, edit]);

  // Not tied to the chapter object: a reload of the story must not drop a waiting timer.
  const shownChapter = useRef<string | undefined>(undefined);
  shownChapter.current = chapter?.id;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const remember = () => {
      if (shownChapter.current === undefined) return;
      const top = [...(text.current?.querySelectorAll<HTMLElement>("[data-line]") ?? [])]
        .find((el) => el.getBoundingClientRect().bottom > 60);
      const scene = top?.closest<HTMLElement>("[data-scene]")?.dataset.scene;
      localStorage.setItem(placeKey(storyId), JSON.stringify({ chapter: shownChapter.current, scene, line: Number(top?.dataset.line) } satisfies Place));
    };
    // The scene under the header, for the header and the list.
    const follow = () => {
      const sections = [...(text.current?.querySelectorAll<HTMLElement>("[data-scene]") ?? [])];
      const current = sections.filter((el) => el.getBoundingClientRect().top <= 120).pop() ?? sections[0];
      setSceneId(current?.dataset.scene ?? null);
    };
    follow();
    const onScroll = () => {
      follow();
      clearTimeout(timer);
      timer = setTimeout(remember, 300);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
    };
  }, [storyId]);

  // The tablet's back gesture closes the list instead of leaving the page.
  useEffect(() => {
    history.scrollRestoration = "manual";
    const onBack = () => setListOpen(false);
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);
  function openList() {
    history.pushState(null, "");
    setListOpen(true);
  }

  function openChapter(id: string, scene?: string) {
    setChapterId(id);
    setSceneId(scene ?? null);
    if (listOpen) history.back();
    localStorage.setItem(placeKey(storyId), JSON.stringify({ chapter: id } satisfies Place));
    requestAnimationFrame(() => {
      const target = scene && text.current?.querySelector(`[data-scene="${CSS.escape(scene)}"]`);
      if (target) target.scrollIntoView();
      else window.scrollTo(0, 0);
    });
  }

  function changeSize(step: number) {
    const next = Math.min(SIZES.length - 1, Math.max(0, size + step));
    setSize(next);
    localStorage.setItem(SIZE_KEY, String(SIZES[next]));
  }

  // One correction at a time: a changed text must not be lost to the next tap.
  function startEdit(scene: TabletScene, line: number, paragraph: string) {
    const original = edit && edit.body.split("\n")[edit.line];
    if (edit && edit.text !== original) {
      setNotice(t("tablet.finishFirst"));
      text.current?.querySelector("[data-edit]")?.scrollIntoView({ block: "center" });
      return;
    }
    setNotice(null);
    setEdit({ story: storyId, scene: scene.id, body: scene.body, revision: scene.revision, line, text: paragraph });
  }
  const start = useRef(startEdit);
  start.current = startEdit;
  const onTap = useRef((scene: TabletScene, line: number, paragraph: string) => start.current(scene, line, paragraph)).current;

  const button = "h-11 min-w-11 px-2 inline-flex items-center justify-center rounded-lg text-ink-secondary active:bg-surface-2 disabled:opacity-30";
  return (
    <div className="text-ink">
      <header className="sticky top-0 z-10 flex items-center gap-1 border-b border-line bg-surface-0 px-2 py-1">
        <button className={`${button} min-w-0 flex-1 !justify-start gap-3`} aria-haspopup="dialog" onClick={openList}>
          <List size={22} className="shrink-0" />
          <span className="min-w-0 text-left leading-tight">
            <span className="block truncate text-sm text-ink">{scene ? scene.title || scene.id : chapter?.title ?? story.title}</span>
            {scene && <span className="block truncate text-xs text-ink-muted">{chapter?.title}</span>}
          </span>
        </button>
        {sequence.length > 1 && ([["previousScene", -1, ChevronLeft], ["nextScene", 1, ChevronRight]] as const).map(([label, step, Icon]) => {
          const target = at < 0 ? undefined : sequence[at + step];
          return (
            <button key={label} className={button} aria-label={t(`tablet.${label}`)} disabled={!target} onClick={() => target && openChapter(target.chapter, target.scene)}>
              <Icon size={22} />
            </button>
          );
        })}
        {!reachable && <span role="status" className="px-2 text-xs text-amber-500">{t("tablet.unreachable")}</span>}
        <button className={button} aria-label={t("tablet.smaller")} disabled={size === 0} onClick={() => changeSize(-1)}><span className="text-sm">A</span></button>
        <button className={button} aria-label={t("tablet.larger")} disabled={size === SIZES.length - 1} onClick={() => changeSize(1)}><span className="text-xl">A</span></button>
        <button
          className={button}
          aria-label={t(light ? "tablet.dark" : "tablet.light")}
          onClick={() => {
            applyTheme(light ? "dark" : "light");
            setLight(!light);
          }}
        >
          {light ? <Moon size={20} /> : <Sun size={20} />}
        </button>
      </header>

      {notice && (
        <div role="status" className="sticky top-13 z-10 mx-auto flex max-w-xl items-center gap-2 rounded-b-lg border border-t-0 border-line-strong bg-surface-1 px-4 py-1 text-sm text-ink-secondary">
          <span className="flex-1">{notice}</span>
          <button className={button} aria-label={t("tablet.close")} onClick={() => setNotice(null)}><X size={18} /></button>
        </div>
      )}

      {/* The scene of an unsaved correction is gone: its text must still be within reach. */}
      {edit && !editedScene && (
        <div className="mx-auto mt-4 max-w-xl rounded-lg border border-line-strong bg-surface-1 p-4 text-sm">
          <p className="text-ink-secondary">{t("tablet.sceneGone")}</p>
          <p className="mt-2 whitespace-pre-wrap select-text">{edit.text}</p>
          <button className={`${button} mt-2 border border-line-strong`} onClick={() => setEdit(null)}>{t("tablet.discard")}</button>
        </div>
      )}

      <main ref={text} className="tablet-text mx-auto max-w-[36em] px-6 pb-[75vh] pt-6" style={{ fontSize: SIZES[size] }}>
        {chapter ? <h1 className="mb-6 text-[1.5em] font-semibold leading-tight">{chapter.title}</h1> : <p>{t("tablet.empty")}</p>}
        {chapter?.scenes.map((scene) => (
          <Scene
            key={scene.id}
            scene={scene}
            edit={edit?.scene === scene.id ? edit : null}
            onTap={onTap}
            onEdit={setEdit}
            onUnpaired={onUnpaired}
            onSaved={(checkpoint, text) => {
              setEdit(null);
              setNotice(checkpoint ? null : t("tablet.noCheckpoint"));
              onSaved(scene.id, text);
            }}
          />
        ))}
        {chapters.length > 1 && (
          <nav className="mt-12 flex justify-between gap-4 border-t border-line pt-4 text-base">
            {index > 0 ? (
              <button className={button} onClick={() => openChapter(chapters[index - 1].id)}><ChevronLeft size={18} /> {chapters[index - 1].title}</button>
            ) : <span />}
            {index < chapters.length - 1 && (
              <button className={button} onClick={() => openChapter(chapters[index + 1].id)}>{chapters[index + 1].title} <ChevronRight size={18} /></button>
            )}
          </nav>
        )}
      </main>

      {listOpen && (
        <Contents title={story.title} chapters={chapters} chapterId={chapter?.id} sceneId={scene?.id} onOpen={openChapter} onClose={() => history.back()} />
      )}
    </div>
  );
}

/** Chapters with their scenes. A chapter opens and closes in the list; a scene is where
 *  one goes. Starts at the scene being read. */
function Contents({ title, chapters, chapterId, sceneId, onOpen, onClose }: {
  title: string;
  chapters: ChapterView[];
  chapterId?: string;
  sceneId?: string;
  onOpen: (chapter: string, scene?: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(chapterId);
  const list = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    // In braces: newer browsers return a promise here, which React would take for a cleanup.
    list.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "center" });
  }, []);
  return (
    <div className="fixed inset-0 z-20 bg-black/50" onClick={onClose}>
      <nav
        ref={list}
        aria-label={t("tablet.chapters")}
        className="h-full w-[min(28rem,88vw)] overflow-y-auto overscroll-contain bg-surface-1 pb-10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-center border-b border-line bg-surface-1 py-1 pl-5 pr-1">
          <h2 className="flex-1 truncate font-semibold">{title}</h2>
          <button className="inline-flex h-11 w-11 items-center justify-center text-ink-secondary" aria-label={t("tablet.close")} onClick={onClose}><X size={20} /></button>
        </div>
        {chapters.map((c) => {
          const open = c.id === expanded;
          return (
            <div key={c.id} className="border-b border-line">
              <button
                aria-expanded={c.scenes.length ? open : undefined}
                className={`flex min-h-13 w-full items-center gap-3 px-5 text-left ${c.id === chapterId ? "font-semibold" : ""}`}
                onClick={() => (c.scenes.length ? setExpanded(open ? undefined : c.id) : onOpen(c.id))}
              >
                <span className="flex-1">{c.title}</span>
                {c.scenes.length > 0 && <span className="text-sm font-normal text-ink-muted">{c.scenes.length}</span>}
                {c.scenes.length > 0 && <ChevronDown size={18} className={`shrink-0 text-ink-muted ${open ? "rotate-180" : ""}`} />}
              </button>
              {open && c.scenes.map((s) => (
                <button
                  key={s.id}
                  aria-current={s.id === sceneId || undefined}
                  className={`flex min-h-12 w-full items-center border-l-4 pl-7 pr-5 text-left active:bg-surface-2 ${
                    s.id === sceneId ? "border-ink bg-surface-2 text-ink" : "border-transparent text-ink-secondary"
                  }`}
                  onClick={() => onOpen(c.id, s.id)}
                >
                  {s.title || s.id}
                </button>
              ))}
            </div>
          );
        })}
      </nav>
    </div>
  );
}

// While a paragraph is open, its scene stays as it was when it was opened.
const Scene = memo(function Scene({ scene, edit, onTap, onEdit, onSaved, onUnpaired }: {
  scene: TabletScene;
  edit: Edit | null;
  onTap: (scene: TabletScene, line: number, text: string) => void;
  onEdit: (edit: Edit | null) => void;
  onSaved: (checkpoint: boolean, text?: { body: string; revision: string }) => void;
  onUnpaired: () => void;
}) {
  const shown = edit ? { ...scene, body: edit.body, revision: edit.revision } : scene;
  const paragraphs = useMemo(() => paragraphsOf(shown.body), [shown.body]);
  return (
    <section data-scene={scene.id} className="mb-10 scroll-mt-14">
      <h2 className="mb-3 text-[0.8em] font-medium text-ink-muted">{scene.title}</h2>
      {paragraphs.map(({ line, text }) => edit?.line === line ? (
        <Correction key="edit" edit={edit} onEdit={onEdit} onSaved={onSaved} onUnpaired={onUnpaired} />
      ) : (
        <div
          key={line}
          data-line={line}
          className="scroll-mt-14"
          onClick={() => {
            // A long press selects text; that is no tap.
            if (!window.getSelection()?.toString()) onTap(shown, line, text);
          }}
        >
          {renderMarkdown(text)}
        </div>
      ))}
    </section>
  );
}, (a, b) => a.scene.body === b.scene.body && a.scene.revision === b.scene.revision && a.scene.title === b.scene.title && a.edit === b.edit);

function Correction({ edit, onEdit, onSaved, onUnpaired }: {
  edit: Edit;
  onEdit: (edit: Edit | null) => void;
  onSaved: (checkpoint: boolean, text?: { body: string; revision: string }) => void;
  onUnpaired: () => void;
}) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const original = edit.body.split("\n")[edit.line];

  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [edit.text, conflict]);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);

  async function save(decided?: Conflict) {
    if (!decided && edit.text === original) return onEdit(null);
    setSaving(true);
    setError(null);
    try {
      const result = await saveEdit(edit, decided);
      if (result.saved) return onSaved(result.checkpoint, result.text);
      setConflict(result.conflict);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "failed";
      // The correction stays stored and opens again once the device is paired.
      if (code === "not_paired") return onUnpaired();
      setError(t(`tablet.saveError.${["unreachable", "other_story", "no_scene", "needs_migration"].includes(code) ? code : "failed"}`));
    }
    setSaving(false);
  }

  const button = "min-h-11 rounded-lg font-sans border border-line-strong px-4 text-base text-ink-secondary active:bg-surface-2 disabled:opacity-40";
  const primary = "min-h-11 rounded-lg font-sans bg-ink px-4 text-base font-medium text-surface-0 disabled:opacity-40";
  return (
    <div data-edit className="my-3 rounded-lg border border-line-strong bg-surface-1 p-3">
      {conflict ? (
        <div>
          <p className="text-base text-amber-500">{t("tablet.conflict.title")}</p>
          {(["theirs", "mine"] as const).map((side) => (
            <div key={side} className="mt-3">
              <p className="text-sm text-ink-muted">{t(`tablet.conflict.${side}`)}</p>
              <p className="whitespace-pre-wrap">{conflict[side].trim() || t("tablet.conflict.removed")}</p>
            </div>
          ))}
        </div>
      ) : (
        <textarea
          ref={field}
          value={edit.text}
          readOnly={saving}
          aria-label={t("tablet.correct")}
          onChange={(e) => onEdit({ ...edit, text: e.target.value })}
          className="block w-full resize-none overflow-hidden bg-transparent leading-[inherit] text-ink focus:outline-none"
        />
      )}
      {error && <p role="alert" className="mt-2 text-base text-negative-text">{error}</p>}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {conflict ? (
          <>
            <button className={button} disabled={saving} onClick={() => setConflict(null)}>{t("tablet.conflict.edit")}</button>
            <button className={button} disabled={saving} onClick={() => onSaved(true)}>{t("tablet.conflict.keepTheirs")}</button>
            <button className={primary} disabled={saving} onClick={() => void save(conflict)}>{t("tablet.conflict.keepMine")}</button>
          </>
        ) : (
          <>
            <button className={button} disabled={saving} onClick={() => onEdit(null)}>{t("tablet.discard")}</button>
            <button className={primary} disabled={saving} onClick={() => void save()}>{t("tablet.save")}</button>
          </>
        )}
      </div>
    </div>
  );
}
