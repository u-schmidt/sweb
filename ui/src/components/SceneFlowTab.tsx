/** SceneFlowTab — the open scene's passages as a side panel tab, between those of
 *  the scene before and the scene after it. A passage is a beat in the text
 *  (lib/inlineBeats) or, where there is none, the first words after a divider. The
 *  bar shows whose focus it is, so a change of focus and a passage that belongs to
 *  the neighbouring scene are visible without reading the text. Passages at a
 *  border can move over it (lib/passageMove), and the last move can be undone. */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { EditorDraft } from "../lib/draftStore";
import { sceneFlow, type FlowEntry } from "../lib/inlineBeats";
import { moveToSceneAfter, moveToSceneBefore, type PassageMove } from "../lib/passageMove";
import { hiddenLead } from "../lib/sceneText";
import type { Entity } from "../types";

/** Where the cursor is in the open text. Kept outside React state, so that moving
 *  the cursor renders this tab and not the whole editor. */
export interface CursorPlace {
  get: () => number;
  set: (offset: number) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createCursorPlace(offset = 0): CursorPlace {
  const listeners = new Set<() => void>();
  return {
    get: () => offset,
    set: (next) => {
      if (next === offset) return;
      offset = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

/** Writes new texts of the scenes `ids` together. `change` gets their saved texts
 *  and returns the new ones, or null to write nothing. Resolves to the texts as they
 *  were, or null when nothing was written. */
export type SceneTextChange = (
  ids: string[],
  change: (texts: Record<string, string>) => Record<string, string> | null,
  checkpoint: string | null,
) => Promise<Record<string, string> | null>;

interface Moved {
  message: string;
  undo: () => Promise<void>;
  // The scene the passages went to, and where they stand in it.
  scene: string;
  count: number;
  atEnd: boolean;
}

// A file read back loses its final newline.
const same = (a: string | undefined, b: string | undefined) => (a ?? "").trimEnd() === (b ?? "").trimEnd();

interface Props {
  scene: Entity;
  before?: Entity;
  after?: Entity;
  draft: EditorDraft;
  bodies: Record<string, string>;
  characters: Entity[];
  colors: Map<string, string>;
  cursor: CursorPlace;
  // A 0-based line of the open scene's text.
  onShowLine: (line: number) => void;
  onOpenScene?: (id: string) => void;
  onChangeTexts?: SceneTextChange;
}

export default function SceneFlowTab({ scene, before, after, draft, bodies, characters, colors, cursor, onShowLine, onOpenScene, onChangeTexts }: Props) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [moved, setMoved] = useState<Moved | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<Moved | null>(null);
  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), 4000);
    return () => clearTimeout(timer);
  }, [highlight]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  function move(from: Entity, to: Entity, up: boolean, index: number) {
    if (!onChangeTexts) return;
    void run(async () => {
      let result: PassageMove | undefined;
      let written: Record<string, string> = {};
      const earlier = await onChangeTexts([from.id, to.id], (texts) => {
        const side = (scene: Entity) => {
          const body = texts[scene.id] ?? "";
          const lead = hiddenLead(body);
          return { lead, text: body.slice(lead.length).replace(/\r\n?/g, "\n"), focus: scene.focus };
        };
        const source = side(from), target = side(to);
        result = (up ? moveToSceneBefore : moveToSceneAfter)(source, target, index, characters);
        if (!result) return null;
        written = { [from.id]: source.lead + result.source, [to.id]: target.lead + result.target };
        return written;
      }, t("flow.checkpoint", { from: from.title || from.id, to: to.title || to.id }));
      if (!earlier || !result) throw new Error(t("flow.moveChanged"));
      const done: Moved = {
        message: t("flow.moved", { count: result.count, scene: to.title || to.id }),
        scene: to.id, count: result.count, atEnd: up,
        undo: () => run(async () => {
          const back = await onChangeTexts([from.id, to.id],
            (texts) => same(texts[from.id], written[from.id]) && same(texts[to.id], written[to.id]) ? earlier : null, null);
          if (!back) throw new Error(t("flow.undoChanged"));
          setMoved(null);
        }),
      };
      setMoved(done);
      setHighlight(done);
    });
  }
  const [body, setBody] = useState(() => draft.snapshot().body);
  const [offset, setOffset] = useState(() => cursor.get());
  useEffect(() => {
    const update = () => setBody(draft.snapshot().body);
    update();
    return draft.subscribe(update);
  }, [draft]);
  useEffect(() => {
    const update = () => setOffset(cursor.get());
    update();
    return cursor.subscribe(update);
  }, [cursor]);

  const text = body.slice(hiddenLead(body).length).replace(/\r\n?/g, "\n");
  const flow = useMemo(() => sceneFlow(text, scene.focus, characters), [text, scene.focus, characters]);
  const cursorLine = text.slice(0, offset).split("\n").length - 1;
  const active = flow.filter((entry) => entry.line <= cursorLine).length - 1;

  // Opens with the current scene at the top; the scene before is a scroll away.
  const list = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLElement>(null);
  useEffect(() => {
    if (list.current && current.current) list.current.scrollTop = Math.max(0, current.current.offsetTop - 96);
  }, [scene.id]);

  // The buttons of a passage: up moves it and those before it, down it and those after.
  const actions = (from: Entity, flow: FlowEntry[], up?: Entity, down?: Entity) => !onChangeTexts ? undefined : (i: number) => {
    const words = (entries: FlowEntry[]) => entries.reduce((sum, entry) => sum + entry.words, 0);
    const button = (to: Entity, toEnd: boolean, entries: FlowEntry[]) => {
      const scene = to.title || to.id;
      const title = entries.length === 1
        ? t(toEnd ? "flow.moveUpOne" : "flow.moveDownOne", { scene })
        : t(toEnd ? "flow.moveUp" : "flow.moveDown", { count: entries.length, words: words(entries), scene });
      const Icon = toEnd ? ArrowUp : ArrowDown;
      return (
        <button type="button" disabled={busy} title={title} aria-label={title} onClick={() => move(from, to, toEnd, i)}
          className="inline-flex items-center gap-0.5 rounded px-1 text-[10px] text-ink-faint hover:bg-surface-2 hover:text-ink disabled:opacity-40">
          <Icon size={11} />{entries.length > 1 && entries.length}
        </button>
      );
    };
    return (
      <>
        {up && i < flow.length - 1 && button(up, true, flow.slice(0, i + 1))}
        {down && i > 0 && button(down, false, flow.slice(i))}
      </>
    );
  };
  const marked = (id: string, length: number) => highlight?.scene !== id ? undefined
    : (i: number) => highlight.atEnd ? i >= length - highlight.count : i < highlight.count;

  const neighbour = (other: Entity, label: string, up?: Entity, down?: Entity) => {
    const otherFlow = sceneFlow(bodies[other.id] ?? "", other.focus, characters);
    return (
      <section className="py-2">
        <SceneHeading label={label} scene={other} onOpen={onOpenScene && (() => onOpenScene(other.id))} />
        <Passages flow={otherFlow} characters={characters} colors={colors}
          actions={actions(other, otherFlow, up, down)} marked={marked(other.id, otherFlow.length)} />
      </section>
    );
  };

  return (
    <div ref={list} className="relative flex-1 min-h-0 overflow-y-auto px-3 py-1 divide-y divide-line">
      {(moved || error) && (
        <div role="status" className="sticky top-0 z-10 -mx-3 flex items-center gap-2 bg-surface-1 px-3 py-1.5 text-[11px]">
          <span className={`min-w-0 flex-1 ${error ? "text-red-400" : "text-ink-secondary"}`}>{error ?? moved?.message}</span>
          {moved && !error && <button type="button" disabled={busy} onClick={() => void moved.undo()} className="shrink-0 text-ink-secondary underline hover:text-ink disabled:opacity-40">{t("flow.undo")}</button>}
          <button type="button" onClick={() => { setMoved(null); setError(null); }} aria-label={t("flow.dismiss")} className="shrink-0 text-ink-faint hover:text-ink">×</button>
        </div>
      )}
      {before && neighbour(before, t("flow.before"), undefined, scene)}
      <section ref={current} className="py-2">
        <SceneHeading label={t("flow.current")} scene={scene} current />
        <Passages flow={flow} characters={characters} colors={colors} active={active} onSelect={onShowLine}
          actions={actions(scene, flow, before, after)} marked={marked(scene.id, flow.length)} />
        {!flow.some((entry) => entry.isBeat) && <p className="mt-2 text-[11px] text-ink-faint">{t("flow.hint")}</p>}
      </section>
      {after && neighbour(after, t("flow.after"), scene)}
      {!scene.chapter && <p className="py-2 text-[11px] text-ink-faint">{t("flow.noChapter")}</p>}
    </div>
  );
}

function SceneHeading({ label, scene, current, onOpen }: { label: string; scene: Entity; current?: boolean; onOpen?: () => void }) {
  const title = scene.title || scene.id;
  return (
    <div className="mb-1">
      <p className="text-[11px] text-ink-faint">{label}</p>
      {onOpen
        ? <button type="button" onClick={onOpen} className="text-left text-xs font-medium text-ink-secondary hover:text-ink hover:underline">{title}</button>
        : <h3 className={`text-xs font-medium ${current ? "text-ink" : "text-ink-secondary"}`}>{title}</h3>}
    </div>
  );
}

function Passages({ flow, characters, colors, active, onSelect, actions, marked }: {
  flow: FlowEntry[];
  characters: Entity[];
  colors: Map<string, string>;
  active?: number;
  onSelect?: (line: number) => void;
  actions?: (index: number) => ReactNode;
  marked?: (index: number) => boolean;
}) {
  const { t, i18n } = useTranslation();
  if (flow.length === 0) return <p className="text-xs text-ink-faint">{t("flow.empty")}</p>;
  return (
    <ol>
      {flow.map((entry, i) => {
        const color = colors.get(entry.focus) ?? "bg-surface-2 text-ink-faint";
        const changed = entry.focus && entry.focus !== flow[i - 1]?.focus;
        const name = characters.find((c) => c.id === entry.focus)?.title ?? entry.focus;
        const row = (
          <>
            <span aria-hidden="true" className={`w-1 shrink-0 self-stretch rounded-sm bg-current ${color.split(" ").find((c) => c.startsWith("text-")) ?? ""}`} />
            <span className="min-w-0 flex-1 py-1">
              {changed && <span className={`mr-1.5 rounded px-1 text-[10px] font-medium ${color}`}>{name}</span>}
              <span className={entry.isBeat ? (onSelect ? "text-ink" : "text-ink-secondary") : "italic text-ink-muted"}>
                {entry.text || t("editor.emptyBeat")}
              </span>
            </span>
            <span className={`shrink-0 py-1 text-[10px] tabular-nums ${entry.words ? "text-ink-faint" : "text-amber-400"}`}>
              {entry.words ? entry.words.toLocaleString(i18n.resolvedLanguage) : t("flow.unwritten")}
            </span>
          </>
        );
        const layout = "flex min-w-0 flex-1 gap-2 text-left text-xs leading-snug";
        const shown = marked?.(i) ? "bg-surface-2" : i === active ? "bg-surface-1" : "";
        return (
          <li key={entry.line} className={`group flex items-start transition-colors ${shown} ${entry.afterBreak ? "mt-1 border-t border-dashed border-line-strong pt-1" : ""}`}>
            {onSelect
              ? <button type="button" onClick={() => onSelect(entry.line)} aria-current={i === active || undefined} className={`${layout} hover:bg-surface-1`}>{row}</button>
              : <div className={layout}>{row}</div>}
            {actions && <span className="flex shrink-0 flex-col py-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">{actions(i)}</span>}
          </li>
        );
      })}
    </ol>
  );
}
