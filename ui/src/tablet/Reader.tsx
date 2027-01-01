/** A chapter as continuous text. A tap on a paragraph opens it for correction. */

import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronLeft, ChevronRight, Eye, List, Pin, PinOff, X } from "lucide-react";
import { paragraphsOf } from "../lib/correction";
import { resolveChapterScenes } from "../lib/manuscriptChapter";
import { renderMarkdown } from "../lib/markdown";
import { applyTheme } from "../lib/theme";
import type { Entity } from "../types";
import { ApiError, type TabletScene, type TabletStory } from "./api";
import { FONTS, SIZES, storedFont, storedPin, storedSize, storeFont, storePin, storeSize, type Font } from "./display";
import { focusByLine, othersIn, type Names } from "./focus";
import { saveEdit, storedEdit, storeEdit, type Conflict, type Edit } from "./edit";

// Wide enough for the list beside the text.
const WIDE = "(min-width: 900px)";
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
  const scenes = story.scenes.map((s) => ({ ...s, type: "scene", chapter: s.chapter ?? undefined })) as unknown as Entity[];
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
  const [size, setSize] = useState(storedSize);
  const [font, setFont] = useState(storedFont);
  const [pinned, setPinned] = useState(storedPin);
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  const beside = pinned && wide;
  const [displayOpen, setDisplayOpen] = useState(false);
  const [focus, setFocus] = useState("");
  const [light, setLight] = useState(() => document.documentElement.dataset.theme === "light");
  const text = useRef<HTMLDivElement>(null);

  const index = Math.max(0, chapters.findIndex((c) => c.id === chapterId));
  const chapter = chapters[index] as (typeof chapters)[number] | undefined;
  const scene = chapter?.scenes.find((s) => s.id === sceneId) ?? chapter?.scenes[0];
  // All scenes in reading order, to step from one to the next across chapters.
  const sequence = useMemo(() => chapters.flatMap((c) => c.scenes.map((s) => ({ chapter: c.id, scene: s.id }))), [chapters]);
  const at = sequence.findIndex((e) => e.scene === scene?.id);
  // The same object as long as the names are the same, so that scenes need no new drawing.
  const namesJson = JSON.stringify(story.characters);
  const names = useMemo(() => JSON.parse(namesJson) as Names, [namesJson]);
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
    // A scene's first paragraph brings its heading along.
    const section = target?.closest("[data-scene]");
    const from = !edit && target === section?.querySelector("[data-line]") ? section : target;
    from?.scrollIntoView({ block: edit ? "center" : "start" });
  }, [storyId, edit]);

  // The topmost paragraph and where it is, to hold it there when the text is laid out anew.
  const anchor = useRef<{ element: HTMLElement; top: number } | null>(null);
  function holdPlace() {
    const { element, top } = anchor.current ?? {};
    if (element?.isConnected) window.scrollBy(0, element.getBoundingClientRect().top - top!);
  }
  useLayoutEffect(holdPlace, [size, font, beside]);
  useEffect(() => {
    const query = matchMedia(WIDE);
    const onWide = () => setWide(query.matches);
    let width = window.innerWidth;
    const onResize = () => {
      // The keyboard changes only the height; then the browser keeps the field in sight.
      if (window.innerWidth === width) return;
      width = window.innerWidth;
      holdPlace();
    };
    query.addEventListener("change", onWide);
    window.addEventListener("resize", onResize);
    document.fonts.addEventListener("loadingdone", holdPlace);
    return () => {
      query.removeEventListener("change", onWide);
      window.removeEventListener("resize", onResize);
      document.fonts.removeEventListener("loadingdone", holdPlace);
    };
  }, []);

  // Not tied to the chapter object: a reload of the story must not drop a waiting timer.
  const followNow = useRef(() => {});
  const shownChapter = useRef<string | undefined>(undefined);
  shownChapter.current = chapter?.id;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const remember = () => {
      if (shownChapter.current === undefined) return;
      const top = anchor.current?.element;
      const scene = top?.closest<HTMLElement>("[data-scene]")?.dataset.scene;
      localStorage.setItem(placeKey(storyId), JSON.stringify({ chapter: shownChapter.current, scene, line: Number(top?.dataset.line) } satisfies Place));
    };
    // The scene under the header, for the header and the list.
    const follow = () => {
      const sections = [...(text.current?.querySelectorAll<HTMLElement>("[data-scene]") ?? [])];
      const current = sections.filter((el) => el.getBoundingClientRect().top <= 120).pop() ?? sections[0];
      setSceneId(current?.dataset.scene ?? null);
      const top = [...(text.current?.querySelectorAll<HTMLElement>("[data-line]") ?? [])]
        .find((el) => el.getBoundingClientRect().bottom > 60);
      anchor.current = top ? { element: top, top: top.getBoundingClientRect().top } : null;
      // While a scene begins below the top, the header already names it and its focus.
      const first = current?.querySelector<HTMLElement>("[data-line]");
      const shown = top && current?.contains(top) ? top : first;
      setFocus(shown?.dataset.focus ?? "");
    };
    followNow.current = follow;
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

  // Another chapter, or a changed text, is there without any scrolling.
  useEffect(() => followNow.current(), [story, chapter?.id, edit]);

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
    storeSize(next);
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
  // An open paragraph without a change closes with a tap anywhere else. On the text, that tap
  // does nothing more: it is not meant to open the next paragraph.
  const untouched = !!edit && edit.text === edit.body.split("\n")[edit.line];
  useEffect(() => {
    if (!untouched) return;
    const onClick = (event: MouseEvent) => {
      const target = event.target as Element;
      if (target.closest("[data-edit]")) return;
      if (text.current?.contains(target) && !target.closest("button")) event.stopPropagation();
      setEditState(null);
      storeEdit(storyId, null);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [untouched, storyId]);

  const start = useRef(startEdit);
  start.current = startEdit;
  const onTap = useRef((scene: TabletScene, line: number, paragraph: string) => start.current(scene, line, paragraph)).current;

  const button = "h-11 min-w-11 px-2 inline-flex items-center justify-center rounded-lg text-ink-secondary active:bg-surface-2 disabled:opacity-30";
  const heading = (
    <span className="block min-w-0 text-left leading-tight">
      <span className="block truncate text-sm text-ink">{scene ? scene.title || scene.id : chapter?.title ?? story.title}</span>
      {scene && <span className="block truncate text-xs text-ink-muted">{[focus, chapter?.title].filter(Boolean).join(" · ")}</span>}
    </span>
  );
  const contents = (
    <Contents
      title={story.title}
      chapters={chapters}
      chapterId={chapter?.id}
      sceneId={scene?.id}
      onOpen={openChapter}
      onClose={beside ? undefined : () => history.back()}
      pinned={beside}
      onPin={wide ? () => {
        if (listOpen) history.back();
        setPinned(!beside);
        storePin(!beside);
      } : undefined}
    />
  );
  return (
    <div className="flex text-ink">
      {beside && <div className="sticky top-0 h-dvh w-80 shrink-0 border-r border-line">{contents}</div>}
      <div className="min-w-0 flex-1">
      <header className="sticky top-0 z-10 flex items-center gap-1 border-b border-line bg-surface-0 px-2 py-1">
        {beside ? <div className="min-w-0 flex-1 px-3">{heading}</div> : (
          <button className={`${button} min-w-0 flex-1 !justify-start gap-3`} aria-haspopup="dialog" onClick={openList}>
            <List size={22} className="shrink-0" />
            {heading}
          </button>
        )}
        {sequence.length > 1 && ([["previousScene", -1, ChevronLeft], ["nextScene", 1, ChevronRight]] as const).map(([label, step, Icon]) => {
          const target = at < 0 ? undefined : sequence[at + step];
          return (
            <button key={label} className={button} aria-label={t(`tablet.${label}`)} disabled={!target} onClick={() => target && openChapter(target.chapter, target.scene)}>
              <Icon size={22} />
            </button>
          );
        })}
        {!reachable && <span role="status" className="max-w-40 px-2 text-xs text-amber-500">{t("tablet.unreachable")}</span>}
        <button className={button} aria-label={t("tablet.display")} aria-expanded={displayOpen} onClick={() => setDisplayOpen(!displayOpen)}>
          <span className="text-lg">Aa</span>
        </button>
      </header>

      {displayOpen && (
        <Display
          size={size}
          font={font}
          light={light}
          onSize={changeSize}
          onFont={(next) => {
            setFont(next);
            storeFont(next);
          }}
          onLight={(next) => {
            applyTheme(next ? "light" : "dark");
            setLight(next);
          }}
          onClose={() => setDisplayOpen(false)}
        />
      )}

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

      <main ref={text} className="tablet-text mx-auto max-w-[36em] px-6 pb-[75vh] pt-6" style={{ fontSize: SIZES[size], fontFamily: FONTS[font] }}>
        {chapter ? <h1 className="mb-6 text-[1.5em] font-semibold leading-tight">{chapter.title}</h1> : <p>{t("tablet.empty")}</p>}
        {chapter?.scenes.map((scene) => (
          <Scene
            key={scene.id}
            scene={scene}
            names={names}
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

      </div>
      {listOpen && !beside && (
        <div className="fixed inset-0 z-20 bg-black/50" onClick={() => history.back()}>
          <div className="h-full w-[min(28rem,88vw)]" onClick={(e) => e.stopPropagation()}>{contents}</div>
        </div>
      )}
    </div>
  );
}

/** Size, font and brightness, in a small panel below the header. */
function Display({ size, font, light, onSize, onFont, onLight, onClose }: {
  size: number;
  font: Font;
  light: boolean;
  onSize: (step: number) => void;
  onFont: (font: Font) => void;
  onLight: (light: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const choice = (chosen: boolean) =>
    `min-h-12 flex-1 rounded-lg border px-3 ${chosen ? "border-ink-secondary bg-surface-2 text-ink" : "border-line-strong text-ink-secondary"} disabled:opacity-30`;
  return (
    <div className="fixed inset-0 z-20" onClick={onClose}>
      <div
        role="dialog"
        aria-label={t("tablet.display")}
        className="absolute right-2 top-14 w-80 space-y-3 rounded-xl border border-line-strong bg-surface-1 p-4 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex gap-2">
          <button className={choice(false)} aria-label={t("tablet.smaller")} disabled={size === 0} onClick={() => onSize(-1)}><span className="text-sm">A</span></button>
          <button className={choice(false)} aria-label={t("tablet.larger")} disabled={size === SIZES.length - 1} onClick={() => onSize(1)}><span className="text-2xl">A</span></button>
        </div>
        <div className="flex flex-col gap-2">
          {(Object.keys(FONTS) as Font[]).map((name) => (
            <button key={name} aria-pressed={font === name} className={`${choice(font === name)} text-left text-lg`} style={{ fontFamily: FONTS[name] }} onClick={() => onFont(name)}>
              {t(`tablet.fonts.${name}`)}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <button aria-pressed={light} className={choice(light)} onClick={() => onLight(true)}>{t("tablet.light")}</button>
          <button aria-pressed={!light} className={choice(!light)} onClick={() => onLight(false)}>{t("tablet.dark")}</button>
        </div>
      </div>
    </div>
  );
}

/** Chapters with their scenes. A chapter opens and closes in the list; a scene is where
 *  one goes. Starts at the scene being read, and pinned beside the text it goes along. */
function Contents({ title, chapters, chapterId, sceneId, pinned, onOpen, onClose, onPin }: {
  title: string;
  chapters: ChapterView[];
  chapterId?: string;
  sceneId?: string;
  pinned: boolean;
  onOpen: (chapter: string, scene?: string) => void;
  onClose?: () => void;
  onPin?: () => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(chapterId);
  const list = useRef<HTMLElement>(null);
  useEffect(() => setExpanded(chapterId), [chapterId]);
  // By hand, not with scrollIntoView: that could move the text beside it too.
  useLayoutEffect(() => {
    const current = list.current?.querySelector<HTMLElement>("[aria-current]");
    if (!list.current || !current) return;
    const box = list.current.getBoundingClientRect();
    const own = current.getBoundingClientRect();
    if (own.top < box.top + 60 || own.bottom > box.bottom) list.current.scrollTop += own.top - box.top - box.height / 2;
  }, [sceneId, expanded === chapterId]);
  const icon = "inline-flex h-11 w-11 shrink-0 items-center justify-center text-ink-secondary";
  return (
    <nav ref={list} aria-label={t("tablet.chapters")} className="h-full overflow-y-auto overscroll-contain bg-surface-1 pb-10">
        <div className="sticky top-0 flex items-center border-b border-line bg-surface-1 py-1 pl-5 pr-1">
          <h2 className="min-w-0 flex-1 truncate font-semibold">{title}</h2>
          {onPin && (
            <button className={icon} aria-label={t(pinned ? "tablet.unpin" : "tablet.pin")} onClick={onPin}>
              {pinned ? <PinOff size={19} /> : <Pin size={19} />}
            </button>
          )}
          {onClose && <button className={icon} aria-label={t("tablet.close")} onClick={onClose}><X size={20} /></button>}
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
  );
}

// While a paragraph is open, its scene stays as it was when it was opened.
const Scene = memo(function Scene({ scene, names, edit, onTap, onEdit, onSaved, onUnpaired }: {
  scene: TabletScene;
  names: Names;
  edit: Edit | null;
  onTap: (scene: TabletScene, line: number, text: string) => void;
  onEdit: (edit: Edit | null) => void;
  onSaved: (checkpoint: boolean, text?: { body: string; revision: string }) => void;
  onUnpaired: () => void;
}) {
  const { t } = useTranslation();
  const shown = edit ? { ...scene, body: edit.body, revision: edit.revision } : scene;
  const paragraphs = useMemo(() => paragraphsOf(shown.body), [shown.body]);
  const focus = useMemo(() => focusByLine(shown.body, scene.focus, names), [shown.body, scene.focus, names]);
  const first = focus[paragraphs[0]?.line ?? 0];
  const others = othersIn(scene, names, first);
  const context = [scene.place, others.length > 0 && t("tablet.with", { names: others.join(", ") })].filter(Boolean).join(" · ");
  return (
    <section data-scene={scene.id} className="mb-10 scroll-mt-14">
      <div className="mb-4 font-sans leading-snug text-ink-muted">
        <h2 className="text-[0.85em] font-medium text-ink-secondary">{scene.title}</h2>
        {(first || context) && (
          <p className="text-[0.75em]">
            {first && <span className="text-ink-secondary"><Eye size="1em" className="mr-1 inline align-[-0.1em]" aria-label={t("tablet.focus")} />{first}</span>}
            {first && context && " · "}
            {context}
          </p>
        )}
      </div>
      {paragraphs.map(({ line, text }, i) => (
        <Fragment key={edit?.line === line ? "edit" : line}>
          {/* A beat has handed the focus on. */}
          {i > 0 && focus[line] !== focus[paragraphs[i - 1].line] && (
            <p className="mb-1 mt-6 font-sans text-[0.75em] text-ink-secondary"><Eye size="1em" className="mr-1 inline align-[-0.1em]" aria-label={t("tablet.focus")} />{focus[line]}</p>
          )}
          {edit?.line === line ? (
            <Correction edit={edit} onEdit={onEdit} onSaved={onSaved} onUnpaired={onUnpaired} />
          ) : (
            <div
              data-line={line}
              data-focus={focus[line]}
              className="scroll-mt-14"
              onClick={() => {
                // A long press selects text; that is no tap.
                if (!window.getSelection()?.toString()) onTap(shown, line, text);
              }}
            >
              {renderMarkdown(text)}
            </div>
          )}
        </Fragment>
      ))}
    </section>
  );
}, (a, b) => a.edit === b.edit && a.names === b.names && JSON.stringify(a.scene) === JSON.stringify(b.scene));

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
