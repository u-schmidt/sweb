/** A scene's text to read, with the paragraph marked that is being read aloud. The
 *  view follows it as long as the paragraph before was in sight: whoever has
 *  scrolled away stays where they are. */

import { useEffect, useRef } from "react";
import { renderMarkdown } from "../lib/markdown";
import { onShowRequest, takeShowRequest, usePlace } from "../lib/readAloud";
import { placeLine } from "../lib/speech";

// Shared by the scenes of a chapter, as reading goes from one to the next.
let last: Element | null = null;

function boundsOf(element: Element): DOMRect {
  let parent = element.parentElement;
  while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
  return (parent ?? document.documentElement).getBoundingClientRect();
}

function isInSight(element: Element | null): boolean {
  if (!element?.isConnected) return false;
  const box = element.getBoundingClientRect();
  const bounds = boundsOf(element);
  return box.bottom > bounds.top && box.top < bounds.bottom;
}

function show(element: Element) {
  const box = element.getBoundingClientRect();
  const bounds = boundsOf(element);
  if (box.top >= bounds.top && box.bottom <= bounds.bottom) return;
  element.scrollIntoView({
    block: box.height < bounds.height ? "center" : "start",
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
  });
}

export default function ReadingProse({ scene, text }: { scene: string; text: string }) {
  const root = useRef<HTMLDivElement>(null);
  const place = usePlace(scene);
  const line = place ? placeLine(text, place) : -1;

  useEffect(() => {
    if (!place) return;
    const marked = () => root.current?.querySelector("[data-reading]") ?? null;
    const now = marked();
    if (now && (takeShowRequest() || isInSight(last))) show(now);
    if (now) last = now;
    return onShowRequest(place, () => {
      const element = marked();
      if (element && takeShowRequest()) show(element);
    });
  }, [place]);

  return <div ref={root} data-search-field="prose">{renderMarkdown(text, { markLine: line })}</div>;
}
