import { useTranslation } from "react-i18next";
/** CommandPalette — globale Suche (Cmd/Ctrl+K) über alle Entitäten einer
 *  Story: Titel UND Fließtext (Szenenprosa, Dokument-Body, ...), fuzzy via
 *  Fuse.js. Rein clientseitig — `entities`/`bodies` sind über load_story
 *  bereits vollständig im Speicher (siehe lib/searchIndex.ts).
 *
 *  Auswahlverhalten spiegelt die bestehende Navigation: Entitäten mit eigener
 *  Listen-/Detailseite (Szene, Charakter, Ort, Kapitel, Konzept, Event)
 *  springen dorthin (wie ein Sidebar-Klick); Dokumente und einzelne
 *  Szenen-Versionen haben keine solche Seite und öffnen direkt den
 *  Editor-Tab. */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Search, FileText, type LucideIcon } from "lucide-react";
import type { FuseResult, FuseResultMatch } from "fuse.js";
import type { Entity } from "../types";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import { buildFuseIndex, buildSearchRecords, type SearchRecord } from "../lib/searchIndex";
import { editableSceneVersionParts } from "../lib/sceneVersion";
import { findTextMatch } from "../lib/textSearch";
import { useEscapeKey } from "../hooks/useEscapeKey";

interface Props {
  open: boolean;
  onClose: () => void;
  entities: Entity[];
  bodies: Record<string, string>;
  onOpenEditor: (entityId: string) => void;
  onOpenTextMatch: (entityId: string, query: string) => void;
  onNavigate: (view: string, entityId: string) => void;
}

const MAX_RESULTS = 30;
const SNIPPET_RADIUS = 60;

export default function CommandPalette({ open, onClose, entities, bodies, onOpenEditor, onOpenTextMatch, onNavigate }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const fuse = useMemo(() => buildFuseIndex(buildSearchRecords(entities, bodies)), [entities, bodies]);
  const results = useMemo(() => {
    const q = query.trim();
    return q ? fuse.search(q, { limit: MAX_RESULTS }) : [];
  }, [fuse, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    // rAF: die Palette wird per globalem Shortcut geöffnet, während oft noch
    // ein anderes Element fokussiert ist — Fokus erst nach dem Paint setzen.
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => setActiveIndex(0), [query]);

  useEscapeKey(onClose);

  if (!open) return null;

  function select(result: FuseResult<SearchRecord>) {
    const record = result.item;
    const q = query.trim();
    if (proseMatch(record, q)) onOpenTextMatch(record.id, q);
    else if (record.navMode === "editor") onOpenEditor(record.navTarget);
    else onNavigate(record.navTarget, record.id);
    onClose();
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const r = results[activeIndex];
      if (r) select(r);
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
        <div className="flex-1 overflow-auto">
          {query.trim() && results.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-ink-faint">{t("search.empty")}</p>
          )}
          {results.map((r, i) => (
            <ResultRow
              key={r.item.id}
              result={r}
              query={query.trim()}
              active={i === activeIndex}
              onClick={() => select(r)}
              onMouseEnter={() => setActiveIndex(i)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

// scene-version/document tauchen nicht in ENTITY_TYPE_META auf (keine eigene
// Listen-Sicht, siehe Modul-Kommentar oben) — hier die naheliegenden Fallbacks.
function iconFor(type: string): LucideIcon {
  if (type === "scene-version") return ENTITY_TYPE_META.scene.icon;
  return ENTITY_TYPE_META[type]?.icon ?? FileText;
}
function colorFor(type: string): string {
  if (type === "scene-version") return ENTITY_TYPE_META.scene.color;
  return ENTITY_TYPE_META[type]?.color ?? "text-ink-faint";
}
function proseMatch(record: SearchRecord, query: string) {
  if (record.type !== "scene-version") return null;
  const text = editableSceneVersionParts(record.body)?.prose ?? record.body;
  const range = findTextMatch(text, query);
  return range ? { text, range } : null;
}

function ResultRow({
  result,
  query,
  active,
  onClick,
  onMouseEnter,
}: {
  result: FuseResult<SearchRecord>;
  query: string;
  active: boolean;
  onClick: () => void;
  onMouseEnter: () => void;
}) {
  const { t } = useTranslation();
  const { item, matches } = result;
  const Icon = iconFor(item.type);
  const titleMatch = matches?.find((m: FuseResultMatch) => m.key === "title");
  const bodyMatch = matches?.find((m: FuseResultMatch) => m.key === "body");
  const titleSnippet = titleMatch ? buildSnippet(item.title, titleMatch.indices as [number, number][]) : null;
  const prose = proseMatch(item, query);
  const bodySnippet = prose ? buildSnippet(prose.text, [[prose.range.anchor, prose.range.head - 1]])
    : bodyMatch ? buildSnippet(item.body, bodyMatch.indices) : null;

  return (
    <button
      ref={(el) => {
        if (active) el?.scrollIntoView({ block: "nearest" });
      }}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      className={`w-full flex items-start gap-3 px-3 py-2 text-left cursor-pointer ${
        active ? "bg-surface-2" : "hover:bg-surface-1/50"
      }`}
    >
      <Icon size={16} className={`shrink-0 mt-0.5 ${colorFor(item.type)}`} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-sm text-ink truncate">
            {titleSnippet ? renderHighlighted(titleSnippet.text, titleSnippet.ranges) : item.title}
          </span>
          <span className="text-[10px] uppercase tracking-wide text-ink-faint shrink-0">{t(`entity.${item.type}`, { defaultValue: item.type })}</span>
        </div>
        {bodySnippet && (
          <p className="text-xs text-ink-muted truncate mt-0.5">{renderHighlighted(bodySnippet.text, bodySnippet.ranges)}</p>
        )}
      </div>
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
