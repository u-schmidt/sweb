import { startTransition, useCallback, useEffect, useState } from "react";

const SEARCH_DELAY_MS = 120;

export function useSearchQuery(initialQuery = "", enabled = true) {
  const [query, setQuery] = useState(initialQuery);
  const [searchQuery, setSearchQuery] = useState(initialQuery.trim());
  const trimmed = query.trim();

  useEffect(() => {
    if (!enabled || trimmed === searchQuery) return;
    if (!trimmed) {
      setSearchQuery("");
      return;
    }
    const timer = window.setTimeout(() => {
      startTransition(() => setSearchQuery(trimmed));
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [enabled, trimmed, searchQuery]);

  const applyQuery = useCallback((value: string) => {
    setQuery(value);
    setSearchQuery(value.trim());
  }, []);

  return { query, setQuery, searchQuery, applyQuery, isPending: trimmed !== searchQuery };
}
