# UX/workflow discussion — handoff notes (2026-09-07)

Captures a design conversation about how the app's *presentation layer* should
evolve, separate from the data model (which both sides agreed is solid: modular,
simple, `Common` + flat per-type structs, see [`src/model.rs`](../src/model.rs)).
Nothing here has been built yet — this is a scoping/decision record so the
insights survive across sessions.

## Actual usage today

Only 3 views get regular use: **Timeline** (navigate scenes), **scene editor**
(write/edit content), **Chat panel** (discuss ideas). Everything else —
Characters/Locations/Concepts/Storylines/Chapters pages, and GraphView — exists,
works, but sits mostly unused.

## The core diagnosis

The app is **entity-complete but story-incomplete**: referential integrity
between entities is modeled correctly (see edges in
[`src/graph.rs`](../src/graph.rs)), but sequence and causality — what happened,
in what order, and why it matters to a given character — isn't surfaced
anywhere. That connective tissue currently lives only in the user's head.
Concretely: GraphView renders relationship without time (force-directed —
topology only); the Timeline renders time without a per-character throughline
(global/event-centric); the asset pages render neither, just flat
fields-and-lists.

The 5 "asset" pages (Characters/Locations/Concepts/Storylines/Chapters) are
near-identical generic master-detail views assembled from the same shared kit
(`EntityListColumn` + `EntityDetailHeader` + `InlineField` + a markdown body in
a modal — see [`ui/src/components/shared/`](../ui/src/components/shared/)).
That's fine as a browsing baseline, but it's why they feel "basic"/"generic"
compared to the purpose-built Timeline/Scenes/Chat views (1000+ lines each vs.
270-650 for the asset pages).

---

## Problem 1 — assets diverge from the writing

**Symptom:** characters/locations/concepts are only "in memory" while writing a
scene; they drift because updating them means leaving the scene (a nav-bar
shortcut to the editor was tried, didn't help — the cost isn't navigation
distance, it's the context switch itself breaking flow).

**Direction agreed on:** a **docked context rail beside the scene editor**
([`ui/src/components/EditorView.tsx`](../ui/src/components/EditorView.tsx)),
persistent while writing. Shows the scene's referenced entities (focus
character, location, present characters, ...) as compact live cards with a
couple of inline-editable fields — enough to fix a small drift in the moment,
not the entity's whole record. All the reference data it needs already exists
on `Scene` (`focus`, `characters`, `location` — [`model.rs:64-68`](../src/model.rs)).

**Status:** direction agreed, not yet spec'd in detail (fields shown, exact
layout, how it distinguishes "referenced by this scene" vs. "referenced by
this scene-version").

**Explicitly ruled out:** merging this with the Problem 3 path canvas (see
below) — different jobs, different UI shapes.

**Open for later, not now:** a tiny "peek" of the character's path (e.g. 3
neighboring stops) surfaced inside this rail with a link into the full canvas —
a soft bridge between Problem 1 and Problem 3, not to be designed yet.

---

## Problem 2 — the scene editor is too raw

**Symptom:** Beats, finished prose, and Notizen (working notes from
AI-collaboration) all live in one file and are shown as one undifferentiated
text blob while writing — "honest to the data, uncomfortable to use."

**Root cause (confirmed in code):** the `## Beats` / prose / `## Notizen`
convention is already parsed for **read-only display** in
[`ScenesView.tsx`](../ui/src/components/ScenesView.tsx) via
[`extractBeats`/`extractProse`/`extractNotes`](../ui/src/lib/sceneVersion.ts) —
but [`EditorView.tsx`](../ui/src/components/EditorView.tsx) is a fully generic
single-textarea body editor (shared with Character/Location/Concept/world-lore
bodies) and never applies that parsing on the write side.

**Direction:** give scene-version editing a dedicated layout — separate
Beats/Ausformulierung/Notizen regions instead of one raw box.
**No data-model change needed** — this is a frontend-only change (`update_entity`
and `writer.rs` keep receiving/writing one plain body string, unaware of the
internal structure).

**Status: spec'd, ready to build.**

### Spec

**Scope:** only `EditorView` when the resolved entity is a `scene-version`
(i.e. `resolveEditorEntity`'s `bodyKey` contains `::`). Every other entity type
(Character/Location/Concept/Chapter/world-lore/Document) keeps today's single
raw `CodeMirrorEditor` box, completely untouched.

**Hard requirement — reversible parsing, never lossy:** the real creation
template ([`writer.rs:1119-1121`](../src/writer.rs)) is
`\n# Version {id}\n\n## Beats\n\n1. \n\n## Ausformulierung\n\n` — note the
`# Version …` heading *before* `## Beats`, which none of the existing
[`sceneVersion.ts`](../ui/src/lib/sceneVersion.ts) extractors capture (they're
read-only/display-only and discard it, along with list-marker style `1.` vs
`-`). Reusing those extractors directly for editing would reformat/mangle the
file on first save. The app also takes checkpoint commits on change
([`versioning.rs`](../src/versioning.rs)), so a lossy round-trip wouldn't just
be ugly, it'd pollute git history on the first open of every existing
scene-version file. Required instead: a **new** `splitSceneVersionBody(body)`
that returns raw substrings `{ preamble, beats, prose, notes } | null` (not
reformatted arrays), and `joinSceneVersionBody(parts)` that concatenates them
back exactly. Returns `null` — triggering fallback to today's single raw
editor — whenever `## Beats`/`## Ausformulierung` aren't found in the expected
order (old files predating the Notizen convention, hand-edited oddities,
non-conforming agent output). Never guess-and-mangle a body it doesn't
confidently recognize.

**Layout:** three stacked `CodeMirrorEditor` instances (same component as
today — line numbers, undo history, scroll handling all preserved, just three
scoped instances instead of one), mirroring the grouping already validated in
`ScenesView`'s read-only view:
- **Beats** — compact, on top.
- **Ausformulierung** — large, gets the majority of vertical space (this is
  where actual writing happens) and autofocus on open (not Beats, unlike a
  naive top-to-bottom default).
- **Notizen** — below, visually de-emphasized, collapsed-by-default when
  empty with an expand-to-add affordance (same pattern as the "add
  relationship" flow in `CharactersPage`).

**Interaction model — decided:** freeform for v1. All three boxes stay plain
markdown text editing (type `1. ...`/`- ...` yourself), **no** structured,
reorderable beat-list widget (individual bullet objects with add/remove/reorder
controls) in the first version. That's a possible later enhancement, not part
of this spec.

**Save pipeline:** unchanged. Each box's `onChange` updates local
`{preamble, beats, prose, notes}` state; the joined string feeds into the
*existing* `handleChange`/autosave-debounce/`flushSave` logic already in
`EditorView.tsx` — same conflict banner, same save-status line, same
`update_entity` call.

**Accepted consequence:** scroll/cursor-position restoration (currently one
ref per entity in `App.tsx`) will only track the Ausformulierung box going
forward for scene-versions; Beats/Notizen won't remember scroll position
across navigation. Minor, noted so it's not a surprise regression later.

---

## Problem 3 — storylines don't work, and a better idea emerged

**Diagnosis of the current `Storyline` entity:** structurally just two flat
reference lists (`scenes: []`, `characters: []` —
[`model.rs:186-195`](../src/model.rs)) dressed up as a full CRUD entity (own
page, images, status, description). Functionally it's only used as a filter
facet on the scene list ([`SceneFilter.tsx`](../ui/src/components/SceneFilter.tsx))
and a tag chip on scene details. **Confirmed dead in practice:** the filter is
barely used, the entity itself "literally never."

**Decision:** keep Storylines as-is for now. Do **not** retire yet — revisit
once the new character path view (below) is built and has actually replaced
whatever role storylines played in daily use.

### New idea: character path view

**What it is:** pick one character; see their scenes as a horizontal,
chronologically-ordered sequence of stops. Each stop shows the scene, its
location, and a badge for each other character present in that scene (so you
can see "meets A, continues with A, meets B, alone, meets A again" at a
glance). An event tie-in (time-indicator) is a nice-to-have, not required for
v1.

**Visual model, explicitly chosen:** a linear journey/path (like a subway
line with stops) — **not** a force-directed graph (GraphView's topology-only
layout doesn't encode time) and **not** a full multi-character "braided"
storyline chart in the XKCD *Movie Narrative Charts* sense (parallel lines that
merge/split) — that needs real crossing-minimization layout work. Badges on a
single focal line cover the actual need with far less complexity.

**v1 scope — explicitly deferred, not rejected:**
- Per-scene 1-2 line "what the character does here" blurb — no field for this
  exists; would be new data (user-authored vs. AI-generated-with-override is an
  open fork, deliberately not decided).
- "What happens to get from scene A to scene B" transition captions — same,
  new data, deferred.
- Concept linkage per scene — **real gap, not just an unbuilt view**: there is
  currently no `Scene → Concept` reference anywhere in the model (checked
  `model.rs`/`graph.rs` — confirmed absent). Adding it would mean a new
  `Scene.concepts: []` field, same shape as `storylines`. Deferred: most
  concepts aren't scene-related anyway, so this is a "some concepts only"
  nice-to-have.

**What v1 needs is already free**, backend-wise:
`scenes_with_character()` and the `timeline_after` chain-walk in
[`graph.rs:119-180`](../src/graph.rs) give the ordered path;
`Scene.location`/`characters`/`focus`/`event` cover the rest. No model changes
required for v1.

**Placement — the harder, not-fully-settled question:**
- Ruled out: folding this into GraphView. Graph isn't part of the daily
  workflow either, so it'd risk the same "out of sight" fate.
- Ruled out: making it a tab/mode on the existing Characters page that expands
  to fill available space — conflicts with wanting Problem 1's context rail to
  coexist with the scene editor; a wide canvas and a narrow docked rail can't
  be the same component.
- Leaning direction: a button on the Character detail page (e.g. "Show
  journey") that swaps the main content area to a full-bleed canvas — same
  pattern the app already uses for the editor (opening `EditorView` takes over
  the main content area from a detail page).
- **Not fully settled.** The user wants to generally "mix up the views more"
  (this is the same underlying wish driving Problem 1) — so the exact
  entry point may evolve once Problem 1's rail exists and it becomes clearer
  how the two pieces should relate spatially/navigationally.

---

## Suggested next step

Problem 2 (raw scene editor) is the most scoped, lowest-risk, and needs no data
model change — a reasonable place to start actually designing/building,
independent of how Problems 1 and 3 eventually resolve. Problems 1 and 3 are
directionally agreed but need more detailed spec work before implementation.
