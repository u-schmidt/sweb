import { useTranslation } from "react-i18next";
/** CommandPalette — globale Suche (Cmd/Ctrl+K) über alle Entitäten einer
 *  Story: Titel UND Fließtext (Szenenprosa, Dokument-Body, ...), fuzzy via
 *  Fuse.js. Rein clientseitig — `entities`/`bodies` sind über load_story
 *  bereits vollständig im Speicher (siehe lib/searchIndex.ts).
 *
 *  Auswahlverhalten spiegelt die bestehende Navigation: Entitäten mit eigener
 *  Listen-/Detailseite (Szene, Charakter, Ort, Kapitel, Konzept, Event)
 *  springen dorthin (wie ein Sidebar-Klick); Dokumente sowie Beats und
 *  Notizen einer Szene haben keine solche Seite und öffnen direkt in
 *  Schreiben. */

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Search, FileText, type LucideIcon } from "lucide-react";
import type { FuseResult } from "fuse.js";
import type { Entity } from "../types";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import { buildFuseIndex, buildSearchRecords, searchRecords, type SearchRecord } from "../lib/searchIndex";
import { findTextMatches, type TextMatchTarget } from "../lib/textSearch";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { useSearchQuery } from "../hooks/useSearchQuery";

interface Props {
  open: boolean;
  onClose: () => void;
  entities: Entity[];
  bodies: Record<string, string>;
  onOpenEditor: (entityId: string) => void;
  onOpenTextMatch: (entityId: string, target: TextMatchTarget) => void;
  onNavigate: (view: string, entityId: string) => void;
}

const MAX_RESULTS = 30;
const SNIPPET_RADIUS = 60;

export default function CommandPalette({ open, onClose, entities, bodies, onOpenEditor, onOpenTextMatch, onNavigate }: Props) {
  const { t } = useTranslation();
  const { query, setQuery, searchQuery, applyQuery, isPending } = useSearchQuery("", open);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const records = useMemo(() => buildSearchRecords(entities, bodies), [entities, bodies]);
  const fuse = useMemo(() => buildFuseIndex(records), [records]);
  const results = useMemo(() => searchRecords(records, fuse, searchQuery, MAX_RESULTS), [records, fuse, searchQuery]);

  const groups = useMemo(() => {
    let nextIndex = 0;
    return results.map((result) => {
      const record = result.item;
      const text = record.prose ?? "";
      const snippets = findTextMatches(text, searchQuery).map(({ anchor, head }) =>
        buildSnippet(text, [[anchor, head - 1]]),
      );
      const startIndex = nextIndex;
      nextIndex += Math.max(1, snippets.length);
      return { result, snippets, startIndex };
    });
  }, [results, searchQuery]);
  const lastGroup = groups[groups.length - 1];
  const rowCount = lastGroup ? lastGroup.startIndex + Math.max(1, lastGroup.snippets.length) : 0;

  useEffect(() => {
    if (!open) return;
    applyQuery("");
    setActiveIndex(0);
    // rAF: die Palette wird per globalem Shortcut geöffnet, während oft noch
    // ein anderes Element fokussiert ist — Fokus erst nach dem Paint setzen.
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [open, applyQuery]);

  useEffect(() => setActiveIndex(0), [searchQuery]);

  useEscapeKey(onClose);

  const select = useCallback((result: FuseResult<SearchRecord>, occurrence?: number) => {
    const record = result.item;
    if (occurrence !== undefined) onOpenTextMatch(record.id, { query: searchQuery, occurrence });
    else if (record.navMode === "editor") onOpenEditor(record.navTarget);
    else onNavigate(record.navTarget, record.id);
    onClose();
  }, [onClose, onNavigate, onOpenEditor, onOpenTextMatch, searchQuery]);

  const resultRows = useMemo(() => groups.map(({ result, snippets, startIndex }) => (
    snippets.length > 1 ? (
      <div key={result.item.id} role="group" aria-label={result.item.title}>
        <ResultHeading result={result} className="px-3 pt-2 pb-0.5" />
        {snippets.map((snippet, occurrence) => {
          const index = startIndex + occurrence;
          return (
            <ResultRow
              key={occurrence}
              result={result}
              snippet={snippet}
              grouped
              active={index === activeIndex}
              onClick={() => select(result, occurrence)}
            />
          );
        })}
      </div>
    ) : (
      <ResultRow
        key={result.item.id}
        result={result}
        snippet={snippets[0]}
        active={startIndex === activeIndex}
        onClick={() => select(result, snippets.length ? 0 : undefined)}
      />
    )
  )), [groups, activeIndex, select]);

  if (!open) return null;

  function onKeyDown(e: KeyboardEvent) {
    if (isPending) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(0, rowCount - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const group = groups.find(({ startIndex, snippets }) => activeIndex >= startIndex && activeIndex < startIndex + Math.max(1, snippets.length));
      if (group) select(group.result, group.snippets.length ? activeIndex - group.startIndex : undefined);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[15vh] bg-black/70" onClick={onClose}>
      <div
        className="w-[min(640px,90vw)] max-h-[60vh] flex flex-col border border-line-strong bg-surface-1 rounded-lg shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-line shrink-0">
          <Search size={16} className="text-ink-faint shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={t("search.placeholder")}
            className="flex-1 bg-transparent text-sm text-ink placeholder:text-ink-faint outline-none"
          />
        </div>
        <div className="flex-1 overflow-auto" aria-busy={isPending}>
          {!isPending && searchQuery && results.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-ink-faint">{t("search.empty")}</p>
          )}
          <div className={isPending ? "invisible" : undefined}>{resultRows}</div>
        </div>
      </div>
    </div>
  );
}

// Beats, Notizen und Dokumente tauchen nicht in ENTITY_TYPE_META auf (keine
// eigene Sicht, siehe Modul-Kommentar oben) — hier die naheliegenden Fallbacks.
const SCENE_TEXT_TYPES = ["scene-beats", "scene-notes", "scene-remarks"];
function iconFor(type: string): LucideIcon {
  if (SCENE_TEXT_TYPES.includes(type)) return ENTITY_TYPE_META.scene.icon;
  return ENTITY_TYPE_META[type]?.icon ?? FileText;
}
function colorFor(type: string): string {
  if (SCENE_TEXT_TYPES.includes(type)) return ENTITY_TYPE_META.scene.color;
  return ENTITY_TYPE_META[type]?.color ?? "text-ink-faint";
}
function ResultHeading({ result, className = "" }: { result: FuseResult<SearchRecord>; className?: string }) {
  const { t } = useTranslation();
  const { item, matches } = result;
  const Icon = iconFor(item.type);
  const titleMatch = matches?.find((match) => match.key === "title");
  const titleSnippet = titleMatch ? buildSnippet(item.title, titleMatch.indices) : null;

  return (
    <div className={`flex min-w-0 items-center gap-2 ${className}`}>
      <Icon size={16} className={`shrink-0 ${colorFor(item.type)}`} />
      <span className="text-sm text-ink truncate">
        {titleSnippet ? renderHighlighted(titleSnippet.text, titleSnippet.ranges) : item.title}
      </span>
      <span className="text-[10px] uppercase tracking-wide text-ink-faint shrink-0">{t(`entity.${item.type}`, { defaultValue: item.type })}</span>
    </div>
  );
}

function ResultRow({
  result,
  snippet,
  grouped = false,
  active,
  onClick,
}: {
  result: FuseResult<SearchRecord>;
  snippet?: ReturnType<typeof buildSnippet>;
  grouped?: boolean;
  active: boolean;
  onClick: () => void;
}) {
  const { item, matches } = result;
  const bodyMatch = matches?.find((match) => match.key === "body");
  const bodySnippet = snippet ?? (bodyMatch ? buildSnippet(item.body, bodyMatch.indices) : null);

  return (
    <button
      ref={(el) => {
        if (active) el?.scrollIntoView({ block: "nearest" });
      }}
      onClick={onClick}
      className={`w-full pr-3 text-left cursor-pointer ${grouped ? "pl-9 py-1" : "pl-3 py-2"} ${
        active ? "bg-surface-2" : "hover:bg-surface-1/50"
      }`}
    >
      {!grouped && <ResultHeading result={result} />}
      {bodySnippet && (
        <p className={`text-xs text-ink-muted truncate ${grouped ? "" : "pl-6 mt-0.5"}`}>
          {renderHighlighted(bodySnippet.text, bodySnippet.ranges)}
        </p>
      )}
    </button>
  );
}

// Schneidet ein Textfenster um den ersten Treffer aus (statt des ggf. langen
// gesamten Fließtexts) und verschiebt die Match-Indizes entsprechend mit.
function buildSnippet(value: string, indices: readonly [number, number][]): { text: string; ranges: [number, number][] } {
  if (!indices.length) return { text: value.slice(0, 140), ranges: [] };
  const [firstStart, firstEnd] = indices[0];
  const from = Math.max(0, firstStart - SNIPPET_RADIUS);
  const to = Math.min(value.length, firstEnd + 1 + SNIPPET_RADIUS);
  const prefix = from > 0 ? "…" : "";
  const suffix = to < value.length ? "…" : "";
  const text = prefix + value.slice(from, to) + suffix;
  const offset = from - prefix.length;
  const ranges: [number, number][] = indices
    .filter(([s, e]) => e >= from && s <= to)
    .map(([s, e]) => [Math.max(s, from) - offset, Math.min(e, to - 1) - offset + 1]);
  return { text, ranges };
}

function renderHighlighted(text: string, ranges: [number, number][]): ReactNode {
  if (!ranges.length) return text;
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const parts: ReactNode[] = [];
  let cursor = 0;
  sorted.forEach(([s, e], i) => {
    if (s > cursor) parts.push(text.slice(cursor, s));
    parts.push(
      <mark key={i} className="bg-amber-400/30 text-ink rounded-sm">
        {text.slice(s, e)}
      </mark>
    );
    cursor = Math.max(cursor, e);
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}
