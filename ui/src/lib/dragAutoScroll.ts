// Keep scrolling while the pointer rests near an edge, even between native
// dragover events. Speed increases towards the edge and is independent of FPS.
export function dragScrollSpeed(pointer: number, start: number, end: number): number {
  if (pointer < start || pointer > end || end <= start) return 0;
  const zone = Math.min(56, (end - start) / 3);
  const top = (start + zone - pointer) / zone;
  const bottom = (pointer - (end - zone)) / zone;
  if (top > 0) return -720 * top * top;
  if (bottom > 0) return 720 * bottom * bottom;
  return 0;
}

export function installDragAutoScroll(
  element: HTMLElement,
  frames = {
    request: (callback: FrameRequestCallback) => window.requestAnimationFrame(callback),
    cancel: (id: number) => window.cancelAnimationFrame(id),
  },
): () => void {
  const doc = element.ownerDocument;
  let frame: number | null = null;
  let previousTime: number | null = null;
  let pointer: { x: number; y: number } | null = null;

  function stop() {
    if (frame !== null) frames.cancel(frame);
    frame = null;
    previousTime = null;
    pointer = null;
  }

  function speed() {
    if (!pointer) return 0;
    const rect = element.getBoundingClientRect();
    if (pointer.x < rect.left || pointer.x > rect.right) return 0;
    return dragScrollSpeed(pointer.y, rect.top, rect.bottom);
  }

  function tick(time: number) {
    frame = null;
    const velocity = speed();
    if (!velocity) { stop(); return; }
    const elapsed = previousTime === null ? 1000 / 60 : Math.min(32, time - previousTime);
    previousTime = time;
    const before = element.scrollTop;
    element.scrollTop = Math.max(0, Math.min(element.scrollHeight - element.clientHeight, before + velocity * elapsed / 1000));
    if (element.scrollTop === before) { stop(); return; }
    frame = frames.request(tick);
  }

  function dragOver(event: DragEvent) {
    pointer = { x: event.clientX, y: event.clientY };
    if (!speed()) { stop(); return; }
    // Also suppress competing browser-native autoscroll at the same edge.
    event.preventDefault();
    if (frame === null) frame = frames.request(tick);
  }

  function dragLeave(event: DragEvent) {
    const next = event.relatedTarget;
    if (!next || !element.contains(next as Node)) stop();
  }

  // Capture sees events even when scene/chapter drop targets stop propagation.
  doc.addEventListener("dragover", dragOver, true);
  doc.addEventListener("drop", stop, true);
  doc.addEventListener("dragend", stop, true);
  element.addEventListener("dragleave", dragLeave);
  doc.defaultView?.addEventListener("blur", stop);
  return () => {
    stop();
    doc.removeEventListener("dragover", dragOver, true);
    doc.removeEventListener("drop", stop, true);
    doc.removeEventListener("dragend", stop, true);
    element.removeEventListener("dragleave", dragLeave);
    doc.defaultView?.removeEventListener("blur", stop);
  };
}
