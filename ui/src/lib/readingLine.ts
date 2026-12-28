/** readingLine — marks the paragraph being read aloud in the editor. */

import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { placeLine, type Place } from "./speech";

const setPlace = StateEffect.define<Place | null>();
const mark = Decoration.line({ attributes: { "data-reading": "true" } });

function decorate(state: EditorState, place: Place | null): DecorationSet {
  const line = place ? placeLine(state.doc.toString(), place) : -1;
  return line < 0 ? Decoration.none : Decoration.set([mark.range(state.doc.line(line + 1).from)]);
}

const field = StateField.define<{ place: Place | null; marks: DecorationSet }>({
  create: () => ({ place: null, marks: Decoration.none }),
  update(value, tr) {
    let { place } = value;
    for (const effect of tr.effects) if (effect.is(setPlace)) place = effect.value;
    if (place === value.place && !(place && tr.docChanged)) return value;
    return { place, marks: decorate(tr.state, place) };
  },
  provide: (own) => EditorView.decorations.from(own, (value) => value.marks),
});

export const readingLine = field;

// The marked paragraph's top and bottom on screen, with those of the visible part.
function measure(view: EditorView) {
  const at = view.state.field(field).marks.iter().from;
  if (!view.state.field(field).marks.size) return null;
  const block = view.lineBlockAt(at);
  const bounds = view.scrollDOM.getBoundingClientRect();
  return { at, top: block.top + view.documentTop, bottom: block.bottom + view.documentTop, bounds };
}

export function isReadingVisible(view: EditorView): boolean {
  const found = measure(view);
  return !!found && found.bottom > found.bounds.top && found.top < found.bounds.bottom;
}

export function markReading(view: EditorView, place: Place | null) {
  view.dispatch({ effects: setPlace.of(place) });
}

/** Brings the marked paragraph into view, unless it is there already. */
export function scrollToReading(view: EditorView) {
  const found = measure(view);
  if (!found || (found.top >= found.bounds.top && found.bottom <= found.bounds.bottom)) return;
  const fits = found.bottom - found.top < found.bounds.height;
  view.dispatch({ effects: EditorView.scrollIntoView(found.at, fits ? { y: "center" } : { y: "start", yMargin: 24 }) });
}
