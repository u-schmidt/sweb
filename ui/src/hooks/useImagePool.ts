/** useImagePool — lädt den Bild-Pool (`list_images`) und die story-lokalen
 *  Kopien (`list_story_images`) und hält beide aktuell. Gemeinsame Quelle für
 *  ImagesSection (Bilder an einer Entität) und ImagesPage (eigene Bilder-Seite).
 *
 *  Story-lokale Kopien haben bei der Auflösung Vorrang vor dem Pool-Original:
 *  so bleibt die Story nutzbar, wenn der externe Pool verschoben wird. */

import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke, listen } from "../runtime/tauri";
import type { PoolImage } from "../types";
import { useTranslation } from "react-i18next";

export interface ImagePoolState {
  pool: PoolImage[];
  storyImages: PoolImage[];
  loaded: boolean;
  progress: string | null;
  error: string | null;
  // Alle bekannten Bilder (Pool + story-lokale Kopien), je Hash einmal,
  // neueste zuerst. Dateinamen im Pool sind oft Hashes, also kein sinnvoller
  // Sortierschlüssel.
  all: PoolImage[];
  resolve: (hash: string) => PoolImage | undefined;
  reloadStoryImages: () => Promise<void>;
}

interface PoolScanProgress {
  pool_path: string;
  processed: number;
  total: number;
}

export function useImagePool(imagePoolPath: string, storyPath: string, onLoading?: (msg: string | null) => void): ImagePoolState {
  const { i18n } = useTranslation();
  const [pool, setPool] = useState<PoolImage[]>([]);
  const [storyImages, setStoryImages] = useState<PoolImage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [poolError, setPoolError] = useState<string | null>(null);
  const [storyError, setStoryError] = useState<string | null>(null);

  useEffect(() => {
    setPoolError(null);
    setProgress(null);
    if (!imagePoolPath) {
      setPool([]);
      setLoaded(true);
      return;
    }

    let active = true;
    let request = 0;
    let loading = false;

    async function loadPool() {
      if (!active) return;
      const current = ++request;
      if (!loading) {
        setProgress(null);
        onLoading?.(i18n.t("imagePicker.loadingIndex"));
      }
      loading = true;
      setLoaded(false);
      setPoolError(null);
      try {
        const images = await invoke<PoolImage[]>("list_images", { poolPath: imagePoolPath });
        if (active && current === request) setPool(images);
      } catch (error) {
        if (active && current === request) {
          setPool([]);
          setPoolError(String(error));
        }
      } finally {
        if (active && current === request) {
          loading = false;
          setProgress(null);
          setLoaded(true);
          onLoading?.(null);
        }
      }
    }

    const stopProgress = listen<PoolScanProgress>("image-pool-progress", ({ payload }) => {
      if (!active || !loading || payload.pool_path !== imagePoolPath || payload.total === 0) return;
      const message = i18n.t("imagePicker.indexProgress", {
        processed: payload.processed.toLocaleString(i18n.language),
        total: payload.total.toLocaleString(i18n.language),
      });
      setProgress(message);
      onLoading?.(message);
    });
    const stopWatcher = listen("image-pool-changed", () => { void loadPool(); });
    // Listen before requesting the index, including for a scan that has already started.
    void Promise.allSettled([stopProgress, stopWatcher]).then(() => loadPool());
    return () => {
      active = false;
      if (loading) onLoading?.(null);
      void stopProgress.then((stop) => stop()).catch(() => {});
      void stopWatcher.then((stop) => stop()).catch(() => {});
    };
  }, [imagePoolPath, onLoading, i18n]);

  const reloadStoryImages = useCallback(async () => {
    setStoryError(null);
    if (!storyPath) {
      setStoryImages([]);
      return;
    }
    try {
      setStoryImages(await invoke<PoolImage[]>("list_story_images", { storyPath }));
    } catch (error) {
      setStoryImages([]);
      setStoryError(String(error));
    }
  }, [storyPath]);

  useEffect(() => {
    void reloadStoryImages();
  }, [reloadStoryImages]);

  const byHash = useMemo(() => {
    const map = new Map<string, PoolImage>();
    for (const img of pool) map.set(img.hash, img);
    for (const img of storyImages) map.set(img.hash, img);
    return map;
  }, [pool, storyImages]);

  const all = useMemo(() => [...byHash.values()].sort((a, b) => b.created_at - a.created_at), [byHash]);
  const resolve = useCallback((hash: string) => byHash.get(hash), [byHash]);

  return { pool, storyImages, loaded, progress, error: poolError ?? storyError, all, resolve, reloadStoryImages };
}
