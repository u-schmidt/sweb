/** useImageResolver — löst eine Bild-Hash (wie sie in `Entity.images` stehen)
 *  in eine anzeigbare Thumbnail-URL auf. Gleiche Auflösungs-Logik wie
 *  ImagesSection.tsx (story-lokale Kopie hat Vorrang vor dem Pool-Original,
 *  siehe dortiger Datei-Kommentar), hierher ausgelagert für Stellen AUSSER
 *  der eigenen Detail-Ansicht einer Entität, die trotzdem ein kleines Bild
 *  zeigen wollen (z.B. der Fokus-Charakter-Chip in ManuscriptSceneCard) —
 *  ohne die ganze Picker/Galerie-Logik von ImagesSection mitzuschleppen. */

import { useEffect, useState } from "react";
import { invoke, convertFileSrc, listen } from "../runtime/tauri";
import type { PoolImage } from "../types";

export function useImageResolver(storyPath: string, imagePoolPath: string) {
  const [pool, setPool] = useState<PoolImage[]>([]);
  const [storyImages, setStoryImages] = useState<PoolImage[]>([]);

  useEffect(() => {
    if (!imagePoolPath) {
      setPool([]);
      return;
    }
    let cancelled = false;
    invoke<PoolImage[]>("list_images", { poolPath: imagePoolPath })
      .then((items) => {
        if (!cancelled) setPool(items);
      })
      .catch(() => {
        if (!cancelled) setPool([]);
      });
    return () => {
      cancelled = true;
    };
  }, [imagePoolPath]);

  useEffect(() => {
    if (!storyPath) {
      setStoryImages([]);
      return;
    }
    let cancelled = false;
    function load() {
      invoke<PoolImage[]>("list_story_images", { storyPath })
        .then((items) => {
          if (!cancelled) setStoryImages(items);
        })
        .catch(() => {
          if (!cancelled) setStoryImages([]);
        });
    }
    load();
    // Live-Update, falls Bilder währenddessen kopiert/entfernt werden (siehe
    // ImagesSection.tsx — derselbe Watcher-Event, hier nur lokal statt
    // zentral gehalten).
    const unlisten = listen("image-pool-changed", load);
    return () => {
      cancelled = true;
      unlisten.then((fn) => fn());
    };
  }, [storyPath]);

  function resolveThumb(hash: string | null | undefined): string | null {
    if (!hash) return null;
    const match = storyImages.find((p) => p.hash === hash) ?? pool.find((p) => p.hash === hash);
    return match ? convertFileSrc(match.thumb_path) : null;
  }

  return { resolveThumb };
}
