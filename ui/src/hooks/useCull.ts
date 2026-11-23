/** useCull — loads cull's data for the Bilder page, but only when cull is
 *  switched on in the settings. cull is optional: without it, `enabled` is
 *  false and nothing cull-related shows. The database path comes from the
 *  settings, or is found next to the image pool. Read when the page opens and
 *  on `reload` (the refresh button). */

import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "../runtime/tauri";
import type { CullData, CullImage } from "../lib/cullFilter";
import type { Settings } from "../types";

export interface CullState {
  enabled: boolean;
  loading: boolean;
  error: string | null;
  data: CullData | null;
  byHash: Map<string, CullImage>;
  reload: () => Promise<void>;
}

export function useCull(imagePoolPath: string): CullState {
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<CullData | null>(null);

  const reload = useCallback(async () => {
    setError(null);
    let settings: Settings;
    try {
      settings = await invoke<Settings>("load_settings");
    } catch (e) {
      setError(String(e));
      return;
    }
    if (!settings.cull_enabled) {
      setEnabled(false);
      setData(null);
      return;
    }
    setEnabled(true);
    setLoading(true);
    try {
      const dbPath = settings.cull_db_path?.trim()
        || (imagePoolPath ? await invoke<string | null>("suggest_cull_database", { poolPath: imagePoolPath }) : null);
      if (!dbPath) {
        setData(null);
        setError("no_database");
        return;
      }
      setData(await invoke<CullData>("load_cull_data", { dbPath }));
    } catch (e) {
      setData(null);
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [imagePoolPath]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const byHash = useMemo(() => new Map((data?.images ?? []).map((img) => [img.hash, img])), [data]);
  return { enabled, loading, error, data, byHash, reload };
}
