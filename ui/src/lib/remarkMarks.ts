/** remarkMarks — shows in the editor what was marked on the tablet (see lib/remarks.ts). */

import { StateEffect, StateField, Transaction, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { placeOf, type Remark } from "./remarks";

const setRemarks = StateEffect.define<readonly Remark[]>();

function decorate(state: EditorState, remarks: readonly Remark[]): DecorationSet {
  if (!remarks.length) return Decoration.none;
  const text = state.doc.toString();
  return Decoration.set(remarks.flatMap((remark) => {
    const place = placeOf(remark, text);
    if (!place || place.to <= place.from) return [];
    const { from } = state.doc.line(place.line + 1);
    const attributes = remark.note ? { title: remark.note } : undefined;
    return [Decoration.mark({ class: "cm-remark", attributes }).range(from + place.from, from + place.to)];
  }), true);
}

const field = StateField.define<{ remarks: readonly Remark[]; marks: DecorationSet }>({
  create: () => ({ remarks: [], marks: Decoration.none }),
  update(value, tr) {
    let { remarks } = value;
    for (const effect of tr.effects) if (effect.is(setRemarks)) remarks = effect.value;
    if (remarks === value.remarks) {
      if (!tr.docChanged) return value;
      // While writing, a mark stays with its words. A text replaced from outside is searched anew.
      if (tr.annotation(Transaction.userEvent)) return { remarks, marks: value.marks.map(tr.changes) };
    }
    return { remarks, marks: decorate(tr.state, remarks) };
  },
  provide: (own) => EditorView.decorations.from(own, (value) => value.marks),
});

export const remarkMarks: Extension = [
  field,
  EditorView.theme({ ".cm-remark": { backgroundColor: "var(--remark-bg)", borderRadius: "2px" } }),
];

export function showRemarks(view: EditorView, remarks: readonly Remark[]) {
  view.dispatch({ effects: setRemarks.of(remarks) });
}
