/** imageFrames — where the important part of an image is (focus point, x/y in
 *  percent) and how far small round frames zoom in. Stored per image hash in
 *  <story>/images/image-meta.yaml (see src/image_frames.rs). Every cropped
 *  frame (`object-cover`) is positioned around the focus, so one setting
 *  fits circles, squares, 3:2, 2:3 and narrow strips alike. Pure functions,
 *  tested in tests/image-frames.test.cjs. */

import type { CSSProperties } from "react";

export interface ImageFrame {
  focus: [number, number]; // x, y in percent (0–100)
  zoom: number; // 1 = none; only applied to small round frames
}

export const MAX_ZOOM = 4;
export const DEFAULT_FRAME: ImageFrame = { focus: [50, 50], zoom: 1 };

export function normalizeFrame(frame: ImageFrame): ImageFrame {
  const pct = (n: number) => Math.round(Math.min(100, Math.max(0, Number.isFinite(n) ? n : 50)));
  const zoom = Number.isFinite(frame.zoom) ? Math.round(Math.min(MAX_ZOOM, Math.max(1, frame.zoom)) * 10) / 10 : 1;
  return { focus: [pct(frame.focus[0]), pct(frame.focus[1])], zoom };
}

export function isDefaultFrame(frame: ImageFrame): boolean {
  return frame.focus[0] === 50 && frame.focus[1] === 50 && frame.zoom <= 1;
}

// The focus point of a click at (x, y) inside an element of the given size.
export function focusFromClick(x: number, y: number, width: number, height: number): [number, number] {
  if (width <= 0 || height <= 0) return [50, 50];
  const n = normalizeFrame({ focus: [(x / width) * 100, (y / height) * 100], zoom: 1 });
  return n.focus;
}

// Inline style for an `object-cover` image. `zoomed` frames scale around the
// focus point; their parent must clip (overflow hidden).
export function frameStyle(frame: ImageFrame | undefined, zoomed = false): CSSProperties | undefined {
  if (!frame || isDefaultFrame(frame)) return undefined;
  const [x, y] = frame.focus;
  const style: CSSProperties = { objectPosition: `${x}% ${y}%` };
  if (zoomed && frame.zoom > 1) {
    style.transform = `scale(${frame.zoom})`;
    style.transformOrigin = `${x}% ${y}%`;
  }
  return style;
}
