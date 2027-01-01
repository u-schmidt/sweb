/** A chapter as continuous text. To read, a tap on it does nothing; to mark, it takes a
 *  paragraph, or whatever is selected, for a remark; to correct, it opens the paragraph. */

import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronLeft, BookOpen, ChevronRight, Eye, Highlighter, List, MapPin, Moon, Pencil, Pin, PinOff, Sun, X } from "lucide-react";
import { paragraphsOf } from "../lib/correction";
import { resolveChapterScenes } from "../lib/manuscriptChapter";
import { proseOf } from "../lib/inlineBeats";
import { renderMarkdown } from "../lib/markdown";
import { parseRemarks, placeOf, remarkOn, type Remark } from "../lib/remarks";
import { wordCount } from "../lib/sceneText";
import { applyTheme } from "../lib/theme";
import type { Entity } from "../types";
import { ApiError, type TabletScene, type TabletStory } from "./api";
import { FONTS, SIZES, storedFont, storedPin, storedSize, storeFont, storePin, storeSize, type Font } from "./display";
import { characterColors, colorOf, focusByLine, othersIn, type Colors, type Names } from "./focus";
import { paint, selectedPart } from "./marks";
import RemarkSheet, { type RemarkTarget } from "./RemarkSheet";
import { saveEdit, storedEdit, storeEdit, type Conflict, type Edit } from "./edit";

// Wide enough for the list beside the text.
const WIDE = "(min-width: 900px)";
// What a tap on the text does.
const MODES = [["read", BookOpen], ["remark", Highlighter], ["correct", Pencil]] as const;
type Mode = (typeof MODES)[number][0];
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

export default function Reader({ story, reachable, onSaved, onRemarks, onUnpaired }: {
  story: TabletStory;
  reachable: boolean;
  onSaved: (scene: string, text?: { body: string; revision: string }) => void;
  onRemarks: (scene: string, remarks: { body: string; revision: string }) => void;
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
  const [mode, setMode] = useState<Mode>(() => (storedEdit(storyId) ? "correct" : "read"));
  const [target, setTarget] = useState<RemarkTarget | null>(null);
  const [note, setNote] = useState("");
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
  const colorsJson = JSON.stringify([...characterColors(story)]);
  const colors = useMemo(() => new Map(JSON.parse(colorsJson) as [string, string][]), [colorsJson]);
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

  // A remark being written is not given up for the next tap either.
  const writing = !!target && note.trim() !== (target.before?.note ?? "");
  function startRemark(next: RemarkTarget) {
    if (writing) return setNotice(t("tablet.remark.finishFirst"));
    setNotice(null);
    setTarget(next);
    setNote(next.before?.note ?? "");
  }
  function closeRemark() {
    setTarget(null);
    setNote("");
    setNotice(null);
    window.getSelection()?.removeAllRanges();
  }
  function changeMode(next: Mode) {
    if (next === mode) return;
    if (writing) return setNotice(t("tablet.remark.finishFirst"));
    if (edit && !untouched) return setNotice(t("tablet.finishFirst"));
    closeRemark();
    setMode(next);
  }
  // Selected text can be marked too, and the selection still be changed by its handles,
  // also while something is being written about it.
  const onSelect = useRef(() => {});
  onSelect.current = () => {
    const written = (scene: string, line: number) => story.scenes.find((s) => s.id === scene)?.body.split("\n")[line];
    const part = selectedPart(written);
    if (!part || target?.before) return;
    const remark = remarkOn(part.written, part.from, part.to);
    if (writing && (target!.scene !== part.scene || target!.remark.quote !== remark.quote)) return;
    setTarget({ scene: part.scene, before: null, remark });
  };
  useEffect(() => {
    if (mode !== "remark") return;
    const onChange = () => onSelect.current();
    document.addEventListener("selectionchange", onChange);
    return () => document.removeEventListener("selectionchange", onChange);
  }, [mode]);

  // The marks lie over the text, so they follow whatever changes it.
  useLayoutEffect(() => {
    const places = (chapter?.scenes ?? []).flatMap((s) => {
      const body = edit?.scene === s.id ? edit.body : s.body;
      const lines = body.split("\n");
      const placed = (remarks: Remark[]) => remarks.flatMap((remark) => {
        const place = placeOf(remark, body);
        return place ? [{ scene: s.id, place, written: lines[place.line] }] : [];
      });
      return [{ old: placed(parseRemarks(s.remarks?.body ?? "")), now: target?.scene === s.id ? placed([target.remark]) : [] }];
    });
    paint("remark", places.flatMap((p) => p.old));
    paint("remark-new", places.flatMap((p) => p.now));
  }, [chapter, edit?.scene, edit?.line, edit?.body, target]);

  // What is being marked must not lie behind the panel for it.
  const targetKey = target && `${target.scene} ${target.remark.quote}`;
  useEffect(() => {
    const sheet = document.querySelector("[data-remark-sheet]");
    const place = target && placeOf(target.remark, story.scenes.find((s) => s.id === target.scene)?.body ?? "");
    const marked = place && text.current?.querySelector(`[data-scene="${CSS.escape(target.scene)}"] [data-line="${place.line}"]`);
    if (!sheet || !marked) return;
    const hidden = marked.getBoundingClientRect().bottom + 16 - sheet.getBoundingClientRect().top;
    if (hidden > 0) window.scrollBy(0, hidden);
    // Only when another paragraph is marked, not while its selection changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey]);

  function tap(scene: TabletScene, line: number, paragraph: string) {
    if (mode === "correct") startEdit(scene, line, paragraph);
    else if (mode === "remark") startRemark({ scene: scene.id, before: null, remark: remarkOn(paragraph) });
  }
  const start = useRef(tap);
  start.current = tap;
  const openRemark = useRef(startRemark);
  openRemark.current = startRemark;
  const onRemark = useRef((next: RemarkTarget) => openRemark.current(next)).current;
  const onTap = useRef((scene: TabletScene, line: number, paragraph: string) => start.current(scene, line, paragraph)).current;

  const button = "h-11 min-w-11 px-2 inline-flex items-center justify-center gap-1 rounded text-ink-muted active:bg-surface-1 active:text-ink disabled:opacity-40";
  const heading = (
    <span className="block min-w-0 text-left leading-tight">
      <span className="block truncate text-sm font-semibold text-ink">{scene ? scene.title || scene.id : chapter?.title ?? story.title}</span>
      {scene && <span className="block truncate text-xs text-ink-muted">
        {focus && <span className={textColor(colorOf(focus, names, colors))}>{focus}</span>}
        {focus && " · "}
        {chapter?.title}
      </span>}
    </span>
  );
  const contents = (
    <Contents
      title={story.title}
      chapters={chapters}
      chapterId={chapter?.id}
      sceneId={scene?.id}
      names={names}
      colors={colors}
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
            <List size={18} className="shrink-0" />
            {heading}
          </button>
        )}
        {sequence.length > 1 && ([["previousScene", -1, ChevronLeft], ["nextScene", 1, ChevronRight]] as const).map(([label, step, Icon]) => {
          const target = at < 0 ? undefined : sequence[at + step];
          return (
            <button key={label} className={button} aria-label={t(`tablet.${label}`)} disabled={!target} onClick={() => target && openChapter(target.chapter, target.scene)}>
              <Icon size={18} />
            </button>
          );
        })}
        {story.scenes.length > 0 && (
          <div role="group" aria-label={t("tablet.mode")} className="mx-1 flex shrink-0 overflow-hidden rounded border border-line-strong">
            {MODES.filter(([name]) => name !== "remark" || story.scenes[0].remarks).map(([name, Icon]) => (
              <button
                key={name}
                aria-pressed={mode === name}
                aria-label={t(`tablet.modes.${name}`)}
                className={`inline-flex h-10 min-w-10 items-center justify-center gap-1.5 px-2.5 text-xs ${mode === name ? "bg-surface-2 text-ink" : "text-ink-muted"}`}
                onClick={() => changeMode(name)}
              >
                <Icon size={15} className={mode === name && name === "remark" ? "text-remark" : ""} />
                {mode === name && <span className="hidden sm:inline">{t(`tablet.modes.${name}`)}</span>}
              </button>
            ))}
          </div>
        )}
        {!reachable && <span role="status" className="max-w-40 px-2 text-xs text-status-draft-text">{t("tablet.unreachable")}</span>}
        <button className={`${button} ${displayOpen ? "bg-surface-1 text-ink" : ""}`} aria-label={t("tablet.display")} aria-expanded={displayOpen} onClick={() => setDisplayOpen(!displayOpen)}>
          <span className="text-base">Aa</span>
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
        <div role="status" className="sticky top-13 z-10 flex items-center gap-2 border-b border-line bg-surface-1 px-4 text-sm text-ink-secondary">
          <span className="flex-1">{notice}</span>
          <button className={button} aria-label={t("tablet.close")} onClick={() => setNotice(null)}><X size={18} /></button>
        </div>
      )}

      {/* The scene of an unsaved correction is gone: its text must still be within reach. */}
      {edit && !editedScene && (
        <div className="mx-auto mt-4 max-w-xl rounded border border-line-strong bg-surface-1 p-4 text-sm">
          <p className="text-ink-secondary">{t("tablet.sceneGone")}</p>
          <p className="mt-2 whitespace-pre-wrap select-text">{edit.text}</p>
          <button className={`${button} mt-2 border border-line px-4`} onClick={() => setEdit(null)}>{t("tablet.discard")}</button>
        </div>
      )}

      <main ref={text} className="tablet-text mx-auto max-w-[36em] px-6 pb-[75vh] pt-6" style={{ fontSize: SIZES[size], fontFamily: FONTS[font] }}>
        {chapter ? <h1 className="mb-6 font-sans text-[1.15em] font-semibold leading-tight text-ink">{chapter.title}</h1> : <p>{t("tablet.empty")}</p>}
        {chapter?.scenes.map((scene) => (
          <Scene
            key={scene.id}
            scene={scene}
            names={names}
            colors={colors}
            edit={edit?.scene === scene.id ? edit : null}
            marking={mode === "remark"}
            onTap={onTap}
            onRemark={onRemark}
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
          <nav className="mt-12 flex justify-between gap-4 border-t border-line pt-4 font-sans text-sm">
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
      {target && (
        <RemarkSheet
          key={`${target.scene} ${target.before ? JSON.stringify(target.before) : ""}`}
          story={storyId}
          target={target}
          file={story.scenes.find((s) => s.id === target.scene)?.remarks ?? { body: "", revision: "" }}
          note={note}
          onNote={setNote}
          onClose={closeRemark}
          onSaved={(scene, remarks) => {
            closeRemark();
            onRemarks(scene, remarks);
          }}
          onUnpaired={onUnpaired}
        />
      )}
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
  const part = "flex min-h-11 flex-1 items-center justify-center gap-2 disabled:opacity-40";
  const chosen = (yes: boolean) => (yes ? "bg-surface-2 text-ink" : "text-ink-muted active:text-ink-secondary");
  const group = "mt-1 flex overflow-hidden rounded border border-line-strong text-sm";
  const label = "text-xs text-ink-muted";
  return (
    <div className="fixed inset-0 z-20" onClick={onClose}>
      <div
        role="dialog"
        aria-label={t("tablet.display")}
        className="absolute right-2 top-14 w-80 space-y-3 rounded border border-line-strong bg-surface-1 p-4 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <p className={label}>{t("tablet.size")}</p>
          <div className={`${group} divide-x divide-line-strong`}>
            <button className={`${part} text-ink-secondary active:bg-surface-2`} aria-label={t("tablet.smaller")} disabled={size === 0} onClick={() => onSize(-1)}><span className="text-sm">A</span></button>
            <button className={`${part} text-ink-secondary active:bg-surface-2`} aria-label={t("tablet.larger")} disabled={size === SIZES.length - 1} onClick={() => onSize(1)}><span className="text-xl">A</span></button>
          </div>
        </div>
        <div>
          <p className={label}>{t("tablet.font")}</p>
          <div className={`${group} flex-col`}>
            {(Object.keys(FONTS) as Font[]).map((name) => (
              <button key={name} aria-pressed={font === name} className={`min-h-11 px-3 text-left text-base ${chosen(font === name)}`} style={{ fontFamily: FONTS[name] }} onClick={() => onFont(name)}>
                {t(`tablet.fonts.${name}`)}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className={label}>{t("settings.theme")}</p>
          <div className={group}>
            <button aria-pressed={!light} className={`${part} ${chosen(!light)}`} onClick={() => onLight(false)}><Moon size={14} /> {t("tablet.dark")}</button>
            <button aria-pressed={light} className={`${part} ${chosen(light)}`} onClick={() => onLight(true)}><Sun size={14} /> {t("tablet.light")}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// The palette holds a tint and a text colour; running text takes only the latter.
const textColor = (color: string) => color.split(" ").find((c) => c.startsWith("text-")) ?? "";

/** Whose passage it is, as the editor shows it on a beat. */
function Focus({ name, color }: { name: string; color: string }) {
  const { t } = useTranslation();
  return <span className={`rounded px-1.5 font-medium ${color}`}><Eye size="1em" className="mr-1 inline align-[-0.1em]" aria-label={t("tablet.focus")} />{name}</span>;
}

/** Chapters with their scenes. A chapter opens and closes in the list; a scene is where
 *  one goes. Starts at the scene being read, and pinned beside the text it goes along. */
function Contents({ title, chapters, chapterId, sceneId, names, colors, pinned, onOpen, onClose, onPin }: {
  title: string;
  chapters: ChapterView[];
  chapterId?: string;
  sceneId?: string;
  names: Names;
  colors: Colors;
  pinned: boolean;
  onOpen: (chapter: string, scene?: string) => void;
  onClose?: () => void;
  onPin?: () => void;
}) {
  const { t, i18n } = useTranslation();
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
  const icon = "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded text-ink-muted active:bg-surface-1 active:text-ink";
  const words = useMemo(() => new Map(chapters.flatMap((c) => c.scenes.map((s) => [s.id, wordCount(proseOf(s.body))]))), [chapters]);
  return (
    <nav ref={list} aria-label={t("tablet.chapters")} className="h-full overflow-y-auto overscroll-contain bg-surface-0 pb-10">
        <div className="sticky top-0 z-10 mb-2 flex items-center border-b border-line bg-surface-0 py-1 pl-4 pr-1">
          <img src="/favicon.svg" alt="" className="mr-2 h-6 w-6 shrink-0" />
          <h2 className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">{title}</h2>
          {onPin && (
            <button className={icon} aria-label={t(pinned ? "tablet.unpin" : "tablet.pin")} onClick={onPin}>
              {pinned ? <PinOff size={16} /> : <Pin size={16} />}
            </button>
          )}
          {onClose && <button className={icon} aria-label={t("tablet.close")} onClick={onClose}><X size={16} /></button>}
        </div>
        {chapters.map((c, i) => {
          const open = c.id === expanded;
          const Arrow = open ? ChevronDown : ChevronRight;
          return (
            <div key={c.id} className="pb-1">
              <button
                aria-expanded={c.scenes.length ? open : undefined}
                className={`flex min-h-11 w-full items-center gap-2 pl-3 pr-4 text-left text-sm font-semibold active:bg-surface-1 ${c.id === chapterId ? "text-ink" : "text-ink-secondary"}`}
                onClick={() => (c.scenes.length ? setExpanded(open ? undefined : c.id) : onOpen(c.id))}
              >
                <Arrow size={14} className={`shrink-0 text-ink-muted ${c.scenes.length ? "" : "invisible"}`} />
                {c.id !== LOOSE && <span className="shrink-0 tabular-nums text-ink-muted">{i + 1}</span>}
                <span className="flex-1">{c.title}</span>
              </button>
              {open && c.scenes.map((s) => {
                const focus = s.focus && (names.find((n) => n.id === s.focus)?.title || s.focus);
                return (
                  <button
                    key={s.id}
                    aria-current={s.id === sceneId || undefined}
                    aria-label={s.title || s.id}
                    className={`flex min-h-11 w-full items-center gap-2 border-l-2 pl-7 pr-4 text-left text-[15px] active:bg-surface-1 ${
                      s.id === sceneId ? "border-ink-secondary bg-surface-1 text-ink" : "border-transparent text-ink-secondary"
                    }`}
                    onClick={() => onOpen(c.id, s.id)}
                  >
                    {focus && (
                      <span className={`max-w-20 shrink-0 truncate rounded px-1 text-[10px] font-semibold uppercase tracking-wide ${colorOf(focus, names, colors)}`}>{focus.split(" ")[0]}</span>
                    )}
                    <span className="flex-1">{s.title || s.id}</span>
                    <span className="shrink-0 text-[11px] tabular-nums text-ink-faint">{(words.get(s.id) || 0) > 0 && words.get(s.id)!.toLocaleString(i18n.resolvedLanguage)}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
    </nav>
  );
}

// While a paragraph is open, its scene stays as it was when it was opened.
const Scene = memo(function Scene({ scene, names, colors, edit, marking, onTap, onRemark, onEdit, onSaved, onUnpaired }: {
  scene: TabletScene;
  names: Names;
  colors: Colors;
  edit: Edit | null;
  // Shows the remarks below their paragraphs.
  marking: boolean;
  onRemark: (target: RemarkTarget) => void;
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
  const remarks = useMemo(
    () => (marking ? parseRemarks(scene.remarks?.body ?? "") : []).map((remark) => ({ remark, line: placeOf(remark, shown.body)?.line })),
    [marking, scene.remarks?.body, shown.body],
  );
  const remarksAt = (line?: number) => remarks.filter((r) => r.line === line).map(({ remark }, i) => (
    <button
      key={i}
      className="mb-2 flex min-h-11 w-full items-center gap-2 rounded border border-line bg-surface-1 px-3 py-1.5 text-left font-sans text-sm text-ink-secondary active:bg-surface-2"
      onClick={() => onRemark({ scene: scene.id, before: remark, remark })}
    >
      <Highlighter size={13} className="shrink-0 text-remark" />
      <span className="min-w-0 flex-1 whitespace-pre-wrap">{remark.note || <span className="text-ink-muted">{t("tablet.remark.marked")}</span>}</span>
      {line === undefined && <span className="max-w-[50%] truncate text-xs text-ink-faint">{remark.quote}</span>}
    </button>
  ));
  return (
    <section data-scene={scene.id} className="mb-10 scroll-mt-14">
      <div className="mb-4 font-sans leading-snug">
        <h2 className="text-[0.9em] font-semibold text-ink">{scene.title}</h2>
        {(first || scene.place || others.length > 0) && (
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.7em] text-ink-muted">
            {first && <Focus name={first} color={colorOf(first, names, colors)} />}
            {scene.place && <span><MapPin size="1em" className="mr-1 inline align-[-0.1em]" aria-hidden="true" />{scene.place}</span>}
            {others.length > 0 && <span>{t("tablet.with", { names: others.join(", ") })}</span>}
          </p>
        )}
      </div>
      {remarks.some((r) => r.line === undefined) && (
        <div className="mb-4">
          <p className="mb-1 font-sans text-xs text-ink-muted">{t("tablet.remark.lost")}</p>
          {remarksAt()}
        </div>
      )}
      {paragraphs.map(({ line, text }, i) => (
        <Fragment key={edit?.line === line ? "edit" : line}>
          {/* A beat has handed the focus on. */}
          {i > 0 && focus[line] !== focus[paragraphs[i - 1].line] && (
            <p className="mb-1 mt-6 font-sans text-[0.7em]"><Focus name={focus[line]} color={colorOf(focus[line], names, colors)} /></p>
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
          {remarksAt(line)}
        </Fragment>
      ))}
    </section>
  );
}, (a, b) => a.edit === b.edit && a.marking === b.marking && a.names === b.names && a.colors === b.colors && JSON.stringify(a.scene) === JSON.stringify(b.scene));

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

  const button = "min-h-11 rounded border border-line px-4 font-sans text-sm text-ink-secondary active:bg-surface-1 disabled:opacity-40";
  const primary = "min-h-11 rounded bg-ink px-4 font-sans text-sm font-medium text-surface-0 disabled:opacity-40";
  return (
    <div data-edit className="my-3 rounded border border-line-strong bg-surface-0 p-3">
      {conflict ? (
        <div>
          <p className="font-sans text-sm text-status-draft-text">{t("tablet.conflict.title")}</p>
          {(["theirs", "mine"] as const).map((side) => (
            <div key={side} className="mt-3">
              <p className="font-sans text-xs text-ink-muted">{t(`tablet.conflict.${side}`)}</p>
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
      {error && <p role="alert" className="mt-2 font-sans text-sm text-negative-text">{error}</p>}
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
