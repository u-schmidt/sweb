/** Image frames of the open story, app-wide: App.tsx loads them once per
 *  story (useStoryImageFrames) and provides them through ImageFramesContext,
 *  so every image (timeline, entity images, picker) reads the same values and
 *  updates at once when the focus is changed in the image details. */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "../runtime/tauri";
import { normalizeFrame, type ImageFrame } from "../lib/imageFrames";

export interface ImageFramesValue {
  frames: Map<string, ImageFrame>;
  // null while no story is open: framing can't be saved anywhere.
  setFrame: ((hash: string, frame: ImageFrame | null) => Promise<void>) | null;
}

export const ImageFramesContext = createContext<ImageFramesValue>({ frames: new Map(), setFrame: null });

export function useImageFrames(): ImageFramesValue {
  return useContext(ImageFramesContext);
}

const toMap = (raw: Record<string, ImageFrame>) => new Map(Object.entries(raw).map(([hash, frame]) => [hash, normalizeFrame(frame)]));

export function useStoryImageFrames(storyPath: string | null, reloadSignal: number): ImageFramesValue {
  const [frames, setFrames] = useState<Map<string, ImageFrame>>(new Map());
  // Only the newest save's answer counts; older answers may arrive later.
  const saveCount = useRef(0);

  useEffect(() => {
    setFrames(new Map());
    if (!storyPath) return;
    let cancelled = false;
    invoke<Record<string, ImageFrame>>("load_image_frames", { storyPath })
      .then((raw) => { if (!cancelled) setFrames(toMap(raw)); })
      .catch((error) => console.warn("load_image_frames failed:", error));
    return () => { cancelled = true; };
  }, [storyPath, reloadSignal]);

  const setFrame = useCallback(
    async (hash: string, frame: ImageFrame | null) => {
      if (!storyPath) return;
      // Shown at once; the saved state replaces it (or restores it on failure).
      setFrames((prev) => {
        const next = new Map(prev);
        if (frame) next.set(hash, normalizeFrame(frame)); else next.delete(hash);
        return next;
      });
      const count = ++saveCount.current;
      try {
        const saved = await invoke<Record<string, ImageFrame>>("set_image_frame", { storyPath, hash, frame: frame ? normalizeFrame(frame) : null });
        if (count === saveCount.current) setFrames(toMap(saved));
      } catch (error) {
        invoke<Record<string, ImageFrame>>("load_image_frames", { storyPath }).then((raw) => setFrames(toMap(raw))).catch(() => {});
        throw error;
      }
    },
    [storyPath],
  );

  return useMemo(() => ({ frames, setFrame: storyPath ? setFrame : null }), [frames, setFrame, storyPath]);
}
