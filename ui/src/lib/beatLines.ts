/** beatLines — how the editor shows the beats in a scene's text (lib/inlineBeats):
 *  a small line above the passage, without its markup. The markup cannot be edited
 *  by accident: the cursor stays in the beat's text, and deleting across a beat
 *  leaves it whole or takes it away entirely. In front of the text sits the focus,
 *  a name where it changes and a dot in the person's colour where it stays. At its
 *  end sit the actions: remove the beat, and move its passage to the neighbouring
 *  scene where it is at the border. */

import { EditorSelection, EditorState, Prec, StateField, type Extension, type Range, type RangeSet, type Text } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap, type DecorationSet } from "@codemirror/view";
import { beatPrefix, parseBeat } from "./inlineBeats";

export interface BeatCharacter {
  id: string;
  title: string;
  // What a beat writes for this person.
  name: string;
  // Colour classes, see characterColors.
  color?: string;
}

export interface BeatConfig {
  characters: BeatCharacter[];
  resolve: (name: string) => string | undefined;
  // The scene's own focus, which holds until a beat changes it.
  focus?: string;
  hidden?: boolean;
  onShow?: () => void;
  labels: { placeholder: string; focus: string; sameFocus: string; remove?: string };
  moves?: BeatMoves;
}

/** Moving passages to the neighbouring scenes, see hooks/usePassageMoves. */
export interface BeatMoves {
  // The passages of the text in order, as lib/inlineBeats sceneFlow gives them.
  flow: (text: string) => { line: number; words: number }[];
  // Titles of the scenes before and after; without one nothing moves that way.
  before?: string;
  after?: string;
  // `up`: the passages up to `index` go to the scene before, otherwise those from it on to the one after.
  move: (index: number, up: boolean, byKey: boolean) => void;
  title: (up: boolean, count: number, words: number, scene: string) => string;
}

interface MoveChoice { count: number; words: number; title: string }

// What a move from passage `index` would take along, or nothing where none is possible.
function moveChoices(moves: BeatMoves, flow: { words: number }[], index: number) {
  const choice = (up: boolean, entries: { words: number }[], scene?: string): MoveChoice | undefined => {
    if (!scene) return undefined;
    const words = entries.reduce((sum, entry) => sum + entry.words, 0);
    return { count: entries.length, words, title: moves.title(up, entries.length, words, scene) };
  };
  return {
    up: index < flow.length - 1 ? choice(true, flow.slice(0, index + 1), moves.before) : undefined,
    down: index > 0 ? choice(false, flow.slice(index), moves.after) : undefined,
  };
}

/** Beats as text without a choice of focus, for small editors. */
export const PLAIN_BEATS: BeatConfig = {
  characters: [],
  resolve: () => undefined,
  labels: { placeholder: "…", focus: "", sameFocus: "" },
};

interface DocBeat { from: number; to: number; textFrom: number; textTo: number; name: string | null; line: number }

function beatOnLine(doc: Text, number: number): DocBeat | null {
  const line = doc.line(number);
  const beat = line.text.includes("%%") ? parseBeat(line.text) : null;
  return beat && { from: line.from, to: line.to, textFrom: line.from + beat.from, textTo: line.from + beat.to, name: beat.name, line: number };
}

const beatAt = (doc: Text, pos: number) => beatOnLine(doc, doc.lineAt(pos).number);

class FocusWidget extends WidgetType {
  constructor(readonly name: string | null, readonly id: string, readonly config: BeatConfig) { super(); }
  eq(other: FocusWidget) { return other.name === this.name && other.id === this.id && other.config === this.config; }
  ignoreEvent() { return true; }
  toDOM(view: EditorView) {
    const { characters, labels } = this.config;
    const character = characters.find((c) => c.id === this.id);
    const root = document.createElement("span");
    const shown = document.createElement("span");
    if (this.name) {
      shown.className = `cm-beat-focus ${character?.color ?? "bg-surface-2 text-ink-secondary"}`;
      shown.textContent = character?.title ?? this.name;
    } else {
      shown.className = `cm-beat-dot ${(character?.color ?? "text-ink-faint").split(" ").find((c) => c.startsWith("text-")) ?? ""}`;
    }
    root.className = "cm-beat-mark";
    root.append(shown);
    if (characters.length === 0) return root;
    // The native list lies invisibly over the name or dot.
    const select = document.createElement("select");
    select.setAttribute("aria-label", labels.focus);
    select.title = labels.focus;
    const option = (value: string, label: string) => {
      const item = document.createElement("option");
      item.value = value;
      item.textContent = label;
      select.append(item);
    };
    option("", labels.sameFocus);
    if (this.name && !character) option(this.name, this.name);
    for (const c of characters) option(c.name, c.title);
    select.value = this.name ? character?.name ?? this.name : "";
    select.addEventListener("change", () => {
      const beat = beatAt(view.state.doc, view.posAtDOM(root));
      if (!beat) return;
      view.dispatch({ changes: { from: beat.from, to: beat.textFrom, insert: beatPrefix(select.value || null) } });
      view.focus();
    });
    root.append(select);
    return root;
  }
}

class PlaceholderWidget extends WidgetType {
  constructor(readonly label: string) { super(); }
  eq(other: PlaceholderWidget) { return other.label === this.label; }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-beat-empty";
    span.textContent = this.label;
    return span;
  }
}

class ActionsWidget extends WidgetType {
  constructor(readonly index: number, readonly up: MoveChoice | undefined, readonly down: MoveChoice | undefined, readonly config: BeatConfig) { super(); }
  eq(other: ActionsWidget) {
    return other.config === this.config && other.index === this.index
      && JSON.stringify([other.up, other.down]) === JSON.stringify([this.up, this.down]);
  }
  ignoreEvent() { return true; }
  toDOM(view: EditorView) {
    const root = document.createElement("span");
    root.className = "cm-beat-actions";
    const button = (label: string, title: string, action: () => void) => {
      const item = document.createElement("button");
      item.type = "button";
      item.textContent = label;
      item.title = title;
      item.setAttribute("aria-label", title);
      // Keeps the cursor where it is; the action runs on the click.
      item.addEventListener("mousedown", (event) => event.preventDefault());
      item.addEventListener("click", (event) => { event.preventDefault(); action(); });
      root.append(item);
    };
    const moves = this.config.moves;
    const arrow = (up: boolean, choice?: MoveChoice) => {
      if (moves && choice) button(`${up ? "↑" : "↓"}${choice.count > 1 ? choice.count : ""}`, choice.title, () => moves.move(this.index, up, false));
    };
    arrow(true, this.up);
    arrow(false, this.down);
    button("×", this.config.labels.remove ?? "", () => {
      const beat = beatAt(view.state.doc, view.posAtDOM(root));
      if (beat) removeBeatLine(view, beat);
    });
    return root;
  }
}

interface Shown { decorations: DecorationSet; atomic: RangeSet<Decoration> }

function show(doc: Text, config: BeatConfig): Shown {
  const decorations: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  let focus = config.focus ?? "";
  const moves = config.hidden ? undefined : config.moves;
  const flow = moves?.flow(doc.toString()) ?? [];
  for (let number = 1; number <= doc.lines; number++) {
    const beat = beatOnLine(doc, number);
    if (!beat) continue;
    if (beat.name) focus = config.resolve(beat.name) ?? beat.name;
    if (config.hidden) {
      const line = Decoration.replace({ block: true });
      decorations.push(line.range(beat.from, beat.to));
      atomic.push(line.range(beat.from, Math.min(beat.to + 1, doc.length)));
      continue;
    }
    const prefix = Decoration.replace({ widget: new FocusWidget(beat.name, focus, config) }).range(beat.from, beat.textFrom);
    const suffix = Decoration.replace({}).range(beat.textTo, beat.to);
    decorations.push(Decoration.line({ class: "cm-beat" }).range(beat.from), prefix, suffix);
    atomic.push(prefix, suffix);
    if (beat.textFrom === beat.textTo) {
      decorations.push(Decoration.widget({ widget: new PlaceholderWidget(config.labels.placeholder), side: 1 }).range(beat.textFrom));
    }
    const index = flow.findIndex((entry) => entry.line === number - 1);
    const { up, down } = moves && index >= 0 ? moveChoices(moves, flow, index) : {};
    decorations.push(Decoration.widget({ widget: new ActionsWidget(index, up, down, config), side: 2 }).range(beat.to));
  }
  return { decorations: Decoration.set(decorations, true), atomic: Decoration.set(atomic, true) };
}

// Deleting and typing over a selection leave a beat's markup alone, unless the
// whole beat is selected. A line break next to a beat stays as long as text would
// otherwise end up on the beat's line.
const keepMarkup = EditorState.changeFilter.of((tr) => {
  if (!tr.isUserEvent("delete") && !tr.isUserEvent("input")) return true;
  const doc = tr.startState.doc;
  const kept: number[] = [];
  const keep = (from: number, to: number) => {
    const last = kept.length - 1;
    if (last > 0 && from <= kept[last]) kept[last] = Math.max(kept[last], to);
    else kept.push(from, to);
  };
  tr.changes.iterChangedRanges((from, to) => {
    if (from === to) return;
    const first = doc.lineAt(from), final = doc.lineAt(to);
    for (let number = first.number; number <= final.number; number++) {
      const beat = beatOnLine(doc, number);
      if (!beat || (from <= beat.from && to >= beat.to)) continue;
      if (from < beat.from && from > first.from) keep(beat.from - 1, beat.from);
      if (from < beat.textFrom) keep(beat.from, beat.textFrom);
      if (to > beat.textTo) keep(beat.textTo, beat.to);
      if (to > beat.to && to < final.to) keep(beat.to, beat.to + 1);
    }
  });
  return kept.length ? kept : true;
});

// The cursor never rests in the markup, and never on a hidden beat.
const keepCursorInText = (hidden: boolean) => EditorState.transactionFilter.of((tr) => {
  // A deletion that keepMarkup refused does not move the cursor either.
  if (!tr.docChanged && tr.isUserEvent("delete")) return {};
  if (!tr.selection && !tr.docChanged) return tr;
  const selection = tr.newSelection;
  if (selection.ranges.length > 1 || !selection.main.empty) return tr;
  const doc = tr.newDoc;
  const head = selection.main.head;
  let pos = head;
  if (hidden) {
    let back = tr.startState.selection.main.head > head;
    for (let beat = beatAt(doc, pos), turns = 0; beat && turns < 2; beat = beatAt(doc, pos)) {
      if (back ? beat.from === 0 : beat.to === doc.length) { back = !back; turns++; continue; }
      pos = back ? beat.from - 1 : beat.to + 1;
    }
  } else {
    const beat = beatAt(doc, pos);
    if (beat) pos = Math.min(Math.max(pos, beat.textFrom), beat.textTo);
  }
  return pos === head ? tr : [tr, { selection: EditorSelection.cursor(pos), sequential: true }];
});

const EMPTY_BEAT = `${beatPrefix(null)} %%`;

/** Where a new beat goes for the cursor at `pos`, and where the cursor then stands
 *  in it: above the cursor's paragraph, or below the beat or divider it is in. On
 *  an empty line after text the empty line stays, and the beat comes below it,
 *  directly above the next paragraph. */
export function beatInsertion(doc: Text, pos: number): { from: number; to: number; insert: string; cursor: number } {
  const line = doc.lineAt(pos);
  const blank = !line.text.trim();
  const afterText = blank && line.number > 1 && !!doc.line(line.number - 1).text.trim();
  const below = afterText || !!parseBeat(line.text) || /^\s*-{3,}\s*$/.test(line.text);
  if (below) return { from: line.to, to: line.to, insert: `\n${EMPTY_BEAT}`, cursor: line.to + 1 + beatPrefix(null).length };
  if (blank) return { from: line.from, to: line.to, insert: EMPTY_BEAT, cursor: line.from + beatPrefix(null).length };
  return { from: line.from, to: line.from, insert: `${EMPTY_BEAT}\n`, cursor: line.from + beatPrefix(null).length };
}

export function insertBeat(view: EditorView) {
  const { from, to, insert, cursor } = beatInsertion(view.state.doc, view.state.selection.main.head);
  view.dispatch({ changes: { from, to, insert }, selection: EditorSelection.cursor(cursor), scrollIntoView: true });
  view.focus();
}

/** What removing the beat on `line` (1-based) takes away: the beat, and the text
 *  around it stays as it was. Between two lines of text its line stays as the empty
 *  line that parts them; next to an empty line, another beat, or at the start or
 *  end, the line goes with it. */
export function beatRemoval(doc: Text, line: number): { from: number; to: number } | null {
  const beat = line >= 1 && line <= doc.lines ? beatOnLine(doc, line) : null;
  if (!beat) return null;
  const prose = (number: number) => number >= 1 && number <= doc.lines && !!doc.line(number).text.trim() && !parseBeat(doc.line(number).text);
  if (prose(line - 1) && prose(line + 1)) return { from: beat.from, to: beat.to };
  const last = beat.to === doc.length;
  return last ? { from: Math.max(0, beat.from - 1), to: beat.to } : { from: beat.from, to: beat.to + 1 };
}

function removeBeatLine(view: EditorView, beat: DocBeat) {
  const removal = beatRemoval(view.state.doc, beat.line);
  if (!removal) return;
  view.dispatch({ changes: removal, selection: EditorSelection.cursor(removal.from), userEvent: "delete.beat", scrollIntoView: true });
  view.focus();
}

const beatHere = (view: EditorView) => view.state.selection.main.empty ? beatAt(view.state.doc, view.state.selection.main.head) : null;
const moveTo = (view: EditorView, pos: number) => {
  view.dispatch({ selection: EditorSelection.cursor(pos), scrollIntoView: true, userEvent: "select" });
  return true;
};

// On to the text below; a beat itself stays one line.
function enter(view: EditorView) {
  const beat = beatHere(view);
  if (!beat) return false;
  const last = beat.to === view.state.doc.length;
  if (last) view.dispatch({ changes: { from: beat.to, insert: "\n" } });
  return moveTo(view, beat.to + 1);
}

function left(view: EditorView) {
  const beat = beatHere(view);
  if (!beat || view.state.selection.main.head !== beat.textFrom) return false;
  return beat.from === 0 || moveTo(view, beat.from - 1);
}

function right(view: EditorView) {
  const beat = beatHere(view);
  if (!beat || view.state.selection.main.head !== beat.textTo) return false;
  return beat.to === view.state.doc.length || moveTo(view, beat.to + 1);
}

function removeEmpty(view: EditorView) {
  const beat = beatHere(view);
  if (!beat || view.state.sliceDoc(beat.textFrom, beat.textTo).trim()) return false;
  removeBeatLine(view, beat);
  return true;
}

// The beat the cursor is in shows its actions without pointing at it.
const beatWithCursor = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (_, tr) => {
    const { main } = tr.state.selection;
    const beat = main.empty ? beatAt(tr.state.doc, main.head) : null;
    return beat ? Decoration.set(Decoration.line({ class: "cm-beat-here" }).range(beat.from)) : Decoration.none;
  },
  provide: (field) => EditorView.decorations.from(field),
});

// The passage the cursor is in moves; a key that cannot move it does nothing.
function moveByKey(config: BeatConfig, up: boolean) {
  return (view: EditorView) => {
    const moves = config.moves;
    if (!moves || config.hidden) return false;
    const flow = moves.flow(view.state.doc.toString());
    const line = view.state.doc.lineAt(view.state.selection.main.head).number - 1;
    const index = Math.max(0, flow.filter((entry) => entry.line <= line).length - 1);
    const choice = moveChoices(moves, flow, index)[up ? "up" : "down"];
    if (choice) moves.move(index, up, true);
    return true;
  };
}

export function beatLines(config: BeatConfig): Extension {
  const shown = StateField.define<Shown>({
    create: (state) => show(state.doc, config),
    update: (value, tr) => tr.docChanged ? show(tr.newDoc, config) : value,
    provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
  });
  return [
    shown,
    beatWithCursor,
    EditorView.atomicRanges.of((view) => view.state.field(shown).atomic),
    keepMarkup,
    keepCursorInText(!!config.hidden),
    // A beat is one line, so pasted text loses its line breaks.
    EditorView.clipboardInputFilter.of((text, state) => beatAt(state.doc, state.selection.main.head) ? text.trim().replace(/\s*\n\s*/g, " ") : text),
    Prec.high(keymap.of([
      { key: "Mod-Shift-b", preventDefault: true, run: (view) => {
        if (config.hidden) {
          config.onShow?.();
          requestAnimationFrame(() => requestAnimationFrame(() => insertBeat(view)));
        } else insertBeat(view);
        return true;
      } },
      { key: "Enter", shift: enter, run: enter },
      { key: "ArrowLeft", run: left },
      { key: "ArrowRight", run: right },
      { mac: "Alt-ArrowLeft", key: "Ctrl-ArrowLeft", run: left },
      { mac: "Alt-ArrowRight", key: "Ctrl-ArrowRight", run: right },
      { key: "Mod-Shift-Backspace", preventDefault: true, run: (view) => {
        const beat = beatHere(view);
        if (beat) removeBeatLine(view, beat);
        return !!beat;
      } },
      { key: "Alt-Shift-ArrowUp", preventDefault: true, run: moveByKey(config, true) },
      { key: "Alt-Shift-ArrowDown", preventDefault: true, run: moveByKey(config, false) },
      { key: "Backspace", run: removeEmpty },
      { key: "Delete", run: removeEmpty },
    ])),
    EditorView.theme({
      ".cm-beat": {
        fontFamily: "ui-sans-serif, system-ui, sans-serif",
        fontSize: "0.75rem",
        lineHeight: "1.5",
        color: "var(--ink-muted)",
        paddingTop: "0.25rem",
        // Room for the actions at the right edge.
        position: "relative",
        paddingRight: "4.5rem",
      },
      ".cm-beat-mark": { position: "relative", display: "inline-block", marginRight: "0.375rem" },
      ".cm-beat-mark:focus-within": { outline: "1px solid var(--line-strong)", borderRadius: "0.25rem" },
      ".cm-beat-mark select": { position: "absolute", inset: "0", width: "100%", minWidth: "1rem", opacity: "0", cursor: "pointer" },
      ".cm-beat-focus": { borderRadius: "0.25rem", padding: "0 0.375rem", fontWeight: "500" },
      ".cm-beat-dot": { display: "inline-block", width: "0.5rem", height: "0.5rem", borderRadius: "50%", backgroundColor: "currentColor" },
      ".cm-beat-empty": { color: "var(--ink-faint)" },
      ".cm-beat-actions": { position: "absolute", right: "0.25rem", bottom: "0", opacity: "0", transition: "opacity 120ms" },
      ".cm-beat:hover .cm-beat-actions, .cm-beat-here .cm-beat-actions, .cm-beat-actions:focus-within": { opacity: "1" },
      ".cm-beat-actions button": { padding: "0 0.3rem", borderRadius: "0.25rem", color: "var(--ink-faint)", cursor: "pointer" },
      ".cm-beat-actions button:hover": { color: "var(--ink)", backgroundColor: "var(--surface-2)" },
    }),
  ];
}
