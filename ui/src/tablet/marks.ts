/** Marked places in the text as it is shown. The browser paints them over the page
 *  (CSS custom highlights), so the text needs no elements of its own for them. */

import { writtenOffsets, type RemarkPlace } from "../lib/remarks";

const paragraph = (scene: string, line: number) =>
  document.querySelector<HTMLElement>(`[data-scene="${CSS.escape(scene)}"] [data-line="${line}"]`);

function pointAt(element: HTMLElement, offset: number): [Node, number] | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const { length } = node.textContent ?? "";
    if (offset <= length) return [node, offset];
    offset -= length;
  }
  return null;
}

/** The marked part of a paragraph on the page; `written` is its text in the file. */
function rangeOf(scene: string, place: RemarkPlace, written: string): Range | null {
  const element = paragraph(scene, place.line);
  if (!element) return null;
  const offsets = writtenOffsets(written, element.textContent ?? "");
  const first = offsets.findIndex((at) => at >= place.from);
  const last = offsets.filter((at) => at < place.to).length - 1;
  const start = first < 0 ? null : pointAt(element, first);
  const end = last < first ? null : pointAt(element, last + 1);
  if (!start || !end) return null;
  const range = document.createRange();
  range.setStart(...start);
  range.setEnd(...end);
  return range;
}

export function paint(name: "remark" | "remark-new", places: { scene: string; place: RemarkPlace; written: string }[]) {
  // Without them the notes below the paragraphs still show what is marked.
  if (!("highlights" in CSS)) return;
  const ranges = places.map((p) => rangeOf(p.scene, p.place, p.written)).filter((range) => range !== null);
  CSS.highlights.set(name, new Highlight(...ranges));
}

/** The selected part of one paragraph, in its written text. A selection that goes on
 *  into the next paragraphs counts up to the end of the first. */
export function selectedPart(writtenOf: (scene: string, line: number) => string | undefined) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const at = range.startContainer;
  const element = (at instanceof Element ? at : at.parentElement)?.closest<HTMLElement>("[data-line]");
  const scene = element?.closest<HTMLElement>("[data-scene]")?.dataset.scene;
  if (!element || !scene) return null;
  const line = Number(element.dataset.line);
  const written = writtenOf(scene, line);
  if (written === undefined) return null;
  if (!element.contains(range.endContainer)) range.setEnd(element, element.childNodes.length);
  const before = document.createRange();
  before.setStart(element, 0);
  before.setEnd(range.startContainer, range.startOffset);
  const offsets = writtenOffsets(written, element.textContent ?? "");
  const first = before.toString().length;
  const count = range.toString().length;
  if (!count || first >= offsets.length) return null;
  return { scene, line, written, from: offsets[first], to: offsets[Math.min(first + count, offsets.length) - 1] + 1 };
}
