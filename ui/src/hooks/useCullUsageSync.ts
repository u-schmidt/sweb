/** useCullUsageSync — keeps cull told which images the open story uses
 *  (see lib/cullUsage.ts and cull's PUT /api/usage/sweb), so cull can show
 *  them and warn before deleting one. Only with cull switched on, and only
 *  while cull runs: Sweb doesn't start it for this. Syncs when a story opens
 *  and shortly after its image links change; when cull isn't running it
 *  tries again every minute and when the window gets focus. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "../runtime/tauri";
import { isCommandFailure } from "../lib/commandError";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import { SETTINGS_SAVED_EVENT } from "../lib/settingsEvents";
import { usageEntries } from "../lib/cullUsage";
import type { ImageUse } from "../lib/imageUsage";

export interface CullUsageSync {
  enabled: boolean;
  // "waiting": cull isn't running; tried again later.
  state: "idle" | "syncing" | "done" | "waiting" | "error";
  at: Date | null;
  images: number;
  matched: number;
  error: unknown;
  syncNow: () => void;
}

const DEBOUNCE_MS = 1500;
const RETRY_MS = 60_000;

export function useCullUsageSync(storyTitle: string | null, usage: Map<string, ImageUse[]>): CullUsageSync {
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<CullUsageSync["state"]>("idle");
  const [result, setResult] = useState<{ at: Date | null; images: number; matched: number; error: unknown }>({
    at: null, images: 0, matched: 0, error: null,
  });

  useEffect(() => {
    const load = () =>
      invoke<{ cull_enabled?: boolean }>("load_settings")
        .then((s) => setEnabled(Boolean(s?.cull_enabled)))
        .catch(() => setEnabled(false));
    load();
    window.addEventListener(SETTINGS_SAVED_EVENT, load);
    return () => window.removeEventListener(SETTINGS_SAVED_EVENT, load);
  }, []);

  const entries = useMemo(
    () => usageEntries(usage, (type) => ENTITY_TYPE_META[type]?.singular ?? type),
    [usage],
  );
  // Same list as last time -> nothing to send.
  const listKey = useMemo(() => JSON.stringify([storyTitle, entries]), [storyTitle, entries]);
  const sentKey = useRef<string | null>(null);
  const running = useRef(0);

  const sync = useCallback(async (force: boolean) => {
    if (!enabled || !storyTitle) return;
    if (!force && sentKey.current === listKey) return;
    const run = ++running.current;
    setState("syncing");
    try {
      const res = await invoke<{ images: number; matched: number }>("sync_cull_usage", { story: storyTitle, uses: entries });
      if (run !== running.current) return;
      sentKey.current = listKey;
      setResult({ at: new Date(), images: res.images, matched: res.matched, error: null });
      setState("done");
    } catch (e) {
      if (run !== running.current) return;
      const notRunning = isCommandFailure(e) && e.code === "cull_not_running";
      setResult((r) => ({ ...r, error: notRunning ? null : e }));
      setState(notRunning ? "waiting" : "error");
    }
  }, [enabled, storyTitle, listKey, entries]);

  // A new story or changed links: sync shortly after the last change.
  useEffect(() => {
    if (!enabled || !storyTitle) return;
    const timer = window.setTimeout(() => void sync(false), DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [enabled, storyTitle, listKey, sync]);

  // cull wasn't running (or failed): try again now and then.
  useEffect(() => {
    if (state !== "waiting" && state !== "error") return;
    const retry = () => void sync(false);
    const timer = window.setInterval(retry, RETRY_MS);
    window.addEventListener("focus", retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", retry);
    };
  }, [state, sync]);

  const syncNow = useCallback(() => void sync(true), [sync]);
  return { enabled, state, ...result, syncNow };
}
