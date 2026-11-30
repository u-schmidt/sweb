import type { SearchQuery } from "@codemirror/search";

export interface TextMatchTarget {
  query: string;
  occurrence: number;
}

export type SearchField = "body" | "beats" | "prose";

export interface LocalSearchState {
  query: SearchQuery;
  field?: SearchField;
  occurrence?: number;
}

export function literalTextPattern(query: string, global = false): RegExp {
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(escaped, global ? "giu" : "iu");
}

/** Find literal matches using the editor's UTF-16 offsets. */
export function findTextMatches(text: string, query: string): { anchor: number; head: number }[] {
  if (!query) return [];
  return Array.from(text.matchAll(literalTextPattern(query, true)), (match) => ({
    anchor: match.index,
    head: match.index + match[0].length,
  }));
}
