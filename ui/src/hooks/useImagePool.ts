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
  error: string | null;
  // Alle bekannten Bilder (Pool + story-lokale Kopien), je Hash einmal,
  // neueste zuerst. Dateinamen im Pool sind oft Hashes, also kein sinnvoller
  // Sortierschlüssel.
  all: PoolImage[];
  resolve: (hash: string) => PoolImage | undefined;
  reloadStoryImages: () => Promise<void>;
}

export function useImagePool(imagePoolPath: string, storyPath: string, onLoading?: (msg: string | null) => void): ImagePoolState {
  const { i18n } = useTranslation();
  const [pool, setPool] = useState<PoolImage[]>([]);
  const [storyImages, setStoryImages] = useState<PoolImage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [poolError, setPoolError] = useState<string | null>(null);
  const [storyError, setStoryError] = useState<string | null>(null);

  const loadPool = useCallback(async () => {
    setPoolError(null);
    if (!imagePoolPath) {
      setPool([]);
      setLoaded(true);
      return;
    }
    setLoaded(false);
    onLoading?.(i18n.t("imagePicker.loadingIndex"));
    try {
      setPool(await invoke<PoolImage[]>("list_images", { poolPath: imagePoolPath }));
    } catch (e) {
      setPool([]);
      setPoolError(String(e));
    } finally {
      setLoaded(true);
      onLoading?.(null);
    }
  }, [imagePoolPath, onLoading, i18n]);

  useEffect(() => {
    void loadPool();
  }, [loadPool]);

  // Der Backend-Watcher beobachtet den Pool-Ordner live und feuert dieses
  // Event bei jeder Bild-Änderung (siehe watcher_loop in src-tauri/src/lib.rs).
  useEffect(() => {
    const unlisten = listen("image-pool-changed", () => {
      void loadPool();
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [loadPool]);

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

  return { pool, storyImages, loaded, error: poolError ?? storyError, all, resolve, reloadStoryImages };
}
