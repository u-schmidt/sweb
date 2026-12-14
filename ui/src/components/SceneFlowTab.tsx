/** SceneFlowTab — the open scene's passages as a side panel tab, between those of
 *  the scene before and the scene after it. A passage is a beat in the text
 *  (lib/inlineBeats) or, where there is none, the first words after a divider. The
 *  bar shows whose focus it is, so a change of focus and a passage that belongs to
 *  the neighbouring scene are visible without reading the text. */

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { EditorDraft } from "../lib/draftStore";
import { sceneFlow, type FlowEntry } from "../lib/inlineBeats";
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
}

export default function SceneFlowTab({ scene, before, after, draft, bodies, characters, colors, cursor, onShowLine, onOpenScene }: Props) {
  const { t } = useTranslation();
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

  const neighbour = (other: Entity, label: string) => (
    <section className="py-2">
      <SceneHeading label={label} scene={other} onOpen={onOpenScene && (() => onOpenScene(other.id))} />
      <Passages flow={sceneFlow(bodies[other.id] ?? "", other.focus, characters)} characters={characters} colors={colors} />
    </section>
  );

  return (
    <div ref={list} className="relative flex-1 min-h-0 overflow-y-auto px-3 py-1 divide-y divide-line">
      {before && neighbour(before, t("flow.before"))}
      <section ref={current} className="py-2">
        <SceneHeading label={t("flow.current")} scene={scene} current />
        <Passages flow={flow} characters={characters} colors={colors} active={active} onSelect={onShowLine} />
        {!flow.some((entry) => entry.isBeat) && <p className="mt-2 text-[11px] text-ink-faint">{t("flow.hint")}</p>}
      </section>
      {after && neighbour(after, t("flow.after"))}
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

function Passages({ flow, characters, colors, active, onSelect }: {
  flow: FlowEntry[];
  characters: Entity[];
  colors: Map<string, string>;
  active?: number;
  onSelect?: (line: number) => void;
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
        const layout = `flex w-full gap-2 text-left text-xs leading-snug ${i === active ? "bg-surface-1" : ""}`;
        return (
          <li key={entry.line} className={entry.afterBreak ? "mt-1 border-t border-dashed border-line-strong pt-1" : ""}>
            {onSelect
              ? <button type="button" onClick={() => onSelect(entry.line)} aria-current={i === active || undefined} className={`${layout} hover:bg-surface-1`}>{row}</button>
              : <div className={layout}>{row}</div>}
          </li>
        );
      })}
    </ol>
  );
}
