import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { SearchQuery } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { findTextMatches, type LocalSearchState, type SearchField } from "../lib/textSearch";
import { useSearchQuery } from "../hooks/useSearchQuery";

interface ReadingMatch {
  range: Range;
  text: string;
  offset: number;
  field?: SearchField;
}

const BLOCK = "p, li, pre, blockquote, h1, h2, h3, h4, h5, h6, td, th, dt, dd, div";
const EXCLUDED = "button, input, textarea, select, [contenteditable], [hidden], [aria-hidden=true]";

export interface ReadingSearchHandle {
  getSearch: () => LocalSearchState | undefined;
}

function readingMatches(root: HTMLElement, query: SearchQuery): ReadingMatch[] {
  if (!query.valid) return [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      return parent && node.textContent && !parent.closest(EXCLUDED) && parent.getClientRects().length
        ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const matches: ReadingMatch[] = [];
  let block: Element | null = null;
  let text = "";
  let parts: { node: Text; start: number; end: number }[] = [];

  function collect() {
    if (!text) return;
    const addMatch = (anchor: number, head: number) => {
      const first = parts.find(({ end }) => anchor < end);
      const last = parts.find(({ end }) => head <= end);
      if (!first || !last || anchor === head) return;
      const range = document.createRange();
      range.setStart(first.node, anchor - first.start);
      range.setEnd(last.node, head - last.start);
      const field = first.node.parentElement?.closest<HTMLElement>("[data-search-field]")?.dataset.searchField as SearchField | undefined;
      matches.push({ range, text, offset: anchor, field });
    };
    if (query.literal && !query.caseSensitive && !query.regexp && !query.wholeWord) {
      for (const { anchor, head } of findTextMatches(text, query.search)) addMatch(anchor, head);
    } else {
      const cursor = query.getCursor(EditorState.create({ doc: text }));
      for (let match = cursor.next(); !match.done; match = cursor.next()) addMatch(match.value.from, match.value.to);
    }
  }

  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const nextBlock = node.parentElement?.closest(BLOCK) ?? root;
    if (nextBlock !== block) {
      collect();
      block = nextBlock;
      text = "";
      parts = [];
    }
    const start = text.length;
    text += node.data;
    parts.push({ node, start, end: text.length });
  }
  collect();
  return matches;
}

export default function ReadingSearch({ open, onClose, focusRequest, localSearch, searchRef, children, view, className }: {
  open: boolean;
  onClose: () => void;
  focusRequest: number;
  localSearch?: LocalSearchState;
  searchRef?: Ref<ReadingSearchHandle>;
  children: ReactNode;
  view: "overview" | "preview";
  className: string;
}) {
  const { t } = useTranslation();
  const surface = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const previous = useRef<{ query: string; text: string; offset: number; field?: SearchField; occurrence: number; index: number } | null>(null);
  const pending = useRef<{ query: string; occurrence?: number; field?: SearchField }>();
  const restoredQuery = localSearch?.query;
  const { query, setQuery, searchQuery: needle, applyQuery, isPending } = useSearchQuery(localSearch?.query.search, open);
  const [selection, setSelection] = useState<{ query: string; matches: ReadingMatch[]; index: number }>({ query: "", matches: [], index: 0 });
  const active = selection.matches[selection.index];

  useLayoutEffect(() => {
    if (!localSearch) return;
    const { query, occurrence, field } = localSearch;
    pending.current = { query: query.search.trim(), occurrence, field };
    previous.current = null;
    applyQuery(query.search);
  }, [localSearch, applyQuery]);

  useImperativeHandle(searchRef, () => ({
    getSearch: () => {
      if (!open || !query.trim()) return;
      const search = restoredQuery?.search === query ? restoredQuery : new SearchQuery({ search: query.trim(), literal: true });
      if (isPending || !active?.field) return { query: search };
      const occurrence = selection.matches.slice(0, selection.index).filter(({ field }) => field === active.field).length;
      return { query: search, field: active.field, occurrence };
    },
  }), [open, query, restoredQuery, isPending, active, selection]);

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    input.current?.select();
  }, [open, focusRequest]);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open, view]);

  useLayoutEffect(() => {
    const root = surface.current;
    if (!open || !root) return;
    function refresh() {
      if (!root) return;
      const search = restoredQuery?.search.trim() === needle ? restoredQuery : new SearchQuery({ search: needle, literal: true });
      const matches = readingMatches(root, search);
      const last = previous.current;
      const sameQuery = last?.query === needle;
      const samePlaces = sameQuery ? matches.flatMap(({ text, offset, field }, index) =>
        text === last.text && offset === last.offset && field === last.field ? [index] : [],
      ) : [];
      const samePlace = sameQuery ? samePlaces[last.occurrence] : undefined;
      let index = samePlace ?? Math.min(sameQuery ? last.index : 0, Math.max(0, matches.length - 1));
      if (pending.current?.query === needle) {
        const { occurrence, field } = pending.current;
        const selected = occurrence === undefined ? undefined : matches.filter((match) =>
          field ? match.field === field : match.field === "prose" || match.field === "body",
        )[occurrence];
        if (selected) index = matches.indexOf(selected);
        pending.current = undefined;
      }
      setSelection({ query: needle, matches, index });
    }
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "aria-hidden", "open"] });
    return () => observer.disconnect();
  }, [open, needle, view, localSearch, restoredQuery]);

  useLayoutEffect(() => {
    const root = surface.current;
    if (!open || !root || (active && !root.contains(active.range.startContainer))) return;
    if (active) {
      const { text, offset, field } = active;
      const occurrence = selection.matches.slice(0, selection.index).filter((match) => match.text === text && match.offset === offset && match.field === field).length;
      previous.current = { query: selection.query, text, offset, field, occurrence, index: selection.index };
    }
    if (typeof Highlight === "function" && CSS.highlights) {
      const matches = new Highlight();
      for (const match of selection.matches) {
        if (match !== active) matches.add(match.range);
      }
      const current = new Highlight(...(active ? [active.range] : []));
      CSS.highlights.set("reading-search", matches);
      CSS.highlights.set("reading-search-current", current);
    }
    if (active) {
      const match = active.range.getBoundingClientRect();
      const bounds = root.getBoundingClientRect();
      if (match.top < bounds.top || match.bottom > bounds.bottom) {
        root.scrollTop += match.top - bounds.top - (root.clientHeight - match.height) / 2;
      }
    }
    return () => {
      CSS.highlights?.delete("reading-search");
      CSS.highlights?.delete("reading-search-current");
    };
  }, [open, selection, active]);

  function move(step: number) {
    setSelection((current) => ({
      ...current,
      index: current.matches.length ? (current.index + step + current.matches.length) % current.matches.length : 0,
    }));
  }

  return (
    <>
      {open && (
        <div role="search" className="flex flex-wrap items-center gap-1.5 border-b border-line px-4 py-2 shrink-0">
          <style>{`
            ::highlight(reading-search) { background-color: #fbbf2466; }
            ::highlight(reading-search-current) { background-color: #f59e0b; color: #18181b; }
          `}</style>
          <Search size={14} className="text-ink-muted" aria-hidden="true" />
          <input
            ref={input}
            aria-label={t("nav.search")}
            placeholder={t("readingSearch.placeholder")}
            value={query}
            onChange={(event) => {
              previous.current = null;
              setQuery(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || isPending) return;
              event.preventDefault();
              move(event.shiftKey ? -1 : 1);
            }}
            className="flex-1 min-w-20 rounded border border-line bg-surface-0 px-2 py-1 text-xs text-ink"
          />
          <span role="status" aria-busy={isPending} className="text-xs tabular-nums text-ink-muted">
            {!isPending && needle && (active
              ? t("readingSearch.position", { current: selection.index + 1, total: selection.matches.length })
              : t("search.empty"))}
          </span>
          <button type="button" onClick={() => move(-1)} disabled={isPending || !active} title={t("readingSearch.previous")} aria-label={t("readingSearch.previous")} className="rounded p-1 text-ink-muted hover:bg-surface-2 disabled:opacity-40"><ChevronUp size={16} /></button>
          <button type="button" onClick={() => move(1)} disabled={isPending || !active} title={t("readingSearch.next")} aria-label={t("readingSearch.next")} className="rounded p-1 text-ink-muted hover:bg-surface-2 disabled:opacity-40"><ChevronDown size={16} /></button>
          <button type="button" onClick={onClose} title={t("readingSearch.close")} aria-label={t("readingSearch.close")} className="rounded p-1 text-ink-muted hover:bg-surface-2"><X size={16} /></button>
        </div>
      )}
      <div ref={surface} className={className}>{children}</div>
    </>
  );
}
