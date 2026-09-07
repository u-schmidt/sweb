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
not the entity's whole record.

**Status: built.** Shipped as
[`SceneContextRail.tsx`](../ui/src/components/SceneContextRail.tsx) +
[`sceneContext.ts`](../ui/src/lib/sceneContext.ts), wired into `EditorView`
and `App.tsx`. Matches the spec below as built: edges-driven (not
hand-picked `Scene` fields), full cards for focus character + location,
collapsible chips for other present characters, resizable/collapsible rail
reusing `ChatPanel`'s exact mechanism, Concepts excluded. Verified live:
status/role/body edits from a card round-trip correctly to the entity's own
full page, rail and Chat panel coexist side by side, rail is absent for
non-scene-version entities.

### Spec

**Scope:** the rail renders only inside `EditorView`, only while editing a
**scene-version** (same condition as `sceneVersionParts` in the Problem 2
work — see `EditorView.tsx`). It does not appear when editing a
Character/Location/Concept/Chapter/world-lore body directly — that page
already *is* the full editor for that entity, so there's no "leaving the
flow" problem to solve there. Explicitly excluded, same reasoning as
Problem 3: **Concepts** — there is no `Scene → Concept` edge/reference in the
model at all, so there's nothing to show.

**Ship narrow first, design generic.** A more general "show me what's related
to whatever entity I'm looking at" rail — reusable across
Characters/Locations/Chapters/Storylines/Scenes too, replacing the
inconsistent, hand-rolled relation chip-rows each of those pages currently
has (`CharactersPage`'s "Szenen:"/"Beziehungen:" rows, `ScenesView`'s
"Fokus/Ort/Event/Anwesend/Storylines" row, etc.) — is a plausible, arguably
cleaner direction. Decision: **build the underlying query generically now
(driven by graph edges, not hand-picked per-entity-type fields — see below),
but land the UI only in `EditorView` for this pass.** Whether to later swap
the other pages' bespoke chip-rows for the same rail component is a separate,
smaller follow-up decision once this version has proven itself.

**Data source — edges, not raw `Scene` fields.** The backend already computes
exactly the relationships needed, as `Edge`s in
[`graph.rs`](../src/graph.rs), sent to the frontend as `story.edges` and
today consumed only by `GraphView`. Building the rail on top of hand-read
`Scene.focus`/`characters`/`location` would duplicate that. Instead:

1. Resolve the open scene-version's parent scene id (`entity.scene`, same
   value `resolveEditorEntity` already extracts).
2. Filter `edges` for `e.from === sceneId`.
3. `kind === "focus"` → the focus character (0 or 1).
4. `kind === "present"` → present characters; **exclude the focus id** from
   this set (it's shown separately) — same dedup concern already solved once
   in [`graph.rs::scenes_with_character`](../src/graph.rs).
5. `kind === "located"` → the location (0 or 1).

This requires threading `edges` (`story.edges`, already loaded in `App.tsx`)
down into `EditorView` as a new prop — currently not passed. Small, contained
plumbing change.

**Card contents.** Checked what structured fields these entities actually
have beyond `status` (in `Common`) — Location/Concept have almost nothing
(`parent`/`kind` only), Character has a bit more (`role`, `aliases`). So a
card that only exposed structured fields would be nearly empty for Location.
The real lever is the **body text** — that's what was described as
drifting. Per card:
- Title + `status` (dropdown, same options list as elsewhere) — always
  visible.
- `role` (Character only, `InlineField`-style) — always visible.
- A **collapsible mini body-editor**: collapsed to a short excerpt by
  default, expands into a small `CodeMirrorEditor` box with its own
  debounced autosave (mirrors the `handleChange`/`flushSave` pattern already
  in `EditorView.tsx`, `update_entity` is already entity-type-agnostic — no
  backend change). This is the part that actually fixes "I don't update it
  because updating it means leaving" — the structured fields alone don't.
- A link to open the entity's full page (`onNavigateToEntity`, same callback
  already threaded everywhere) as an escape hatch when the mini-editor isn't
  enough.

**Focus character and Location get full cards, always expanded.** Other
present characters (`present` minus focus) show as compact chips below,
each expanding into the same full-card treatment on click — not all
permanently expanded, so a scene with 4-5 people present doesn't blow out the
rail's height.

**Placement and behavior — locked in, reusing an existing pattern rather than
inventing one:** stacked horizontally, positioned between the writing columns
and `ChatPanel` (Sidebar → Beats/Ausformulierung/Notizen → **rail** →
Chat) — **not tabbed with Chat.** Tabbing would make "rail visible" and
"chat visible" mutually exclusive, which actively works against a real
combination (discussing a character in chat while adjusting that character's
card based on the discussion), and since Chat is one of the 3 regularly-used
views, tabbing it against the rail would mean the rail is rarely actually
visible — defeating its "always in peripheral vision" purpose. Instead,
reuse `ChatPanel`'s own already-proven mechanism
([`ChatPanel.tsx:58-61`](../ui/src/components/ChatPanel.tsx),
[`ChatPanel.tsx:796-819`](../ui/src/components/ChatPanel.tsx)): resizable
(same `DEFAULT_WIDTH`/`MIN_WIDTH`/`MAX_WIDTH` idea, ~300px default) and
collapsible to a thin persistent strip via a chevron toggle, state
remembered across sessions the same way (`localStorage`, same convention as
`WIDTH_STORAGE_KEY`). No new interaction language introduced — same gesture
the user already uses for Chat today.

**Explicitly not in scope for this pass:** the Scene entity's own body
(the short note "direkt am Szenen-Node", separate from any scene-version's
Beats/Ausformulierung/Notizen) is not shown in the rail — the original ask
was specifically about Character/Location drift, not the scene's own note.
Can be added later if it turns out to matter.

**Open for later, not now:** a tiny "peek" of the character's path (e.g. 3
neighboring stops from the Problem 3 canvas) surfaced inside this rail with a
link into the full canvas — a soft bridge between Problem 1 and Problem 3,
not to be designed yet.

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

**Status: built.** Shipped as
[`SceneVersionFields.tsx`](../ui/src/components/SceneVersionFields.tsx) +
the `splitSceneVersionBody`/`joinSceneVersionBody` additions to
[`sceneVersion.ts`](../ui/src/lib/sceneVersion.ts), wired into `EditorView`
with fallback to the original single editor. Verified live: round-trips
correctly through ScenesView's separate read-only display, Preview mode
renders the reassembled body (preamble included), non-scene-version editing
unaffected.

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

**Status: built.** Shipped as
[`CharacterPathView.tsx`](../ui/src/components/CharacterPathView.tsx) +
[`characterPath.ts`](../ui/src/lib/characterPath.ts) (flattens `full_timeline`
and filters by edges, no backend changes), wired into `App.tsx` as the
`characterPath` view and reachable via "Pfad anzeigen" on the Characters page.
Verified live: chronological single/multi-stop rendering, location/companion
navigation, both focus-character and present-only-character paths, and
back/root navigation via the existing nav-stack — no special-casing needed
since character identity rides `lastSelectedByView` like any other view.

### Spec

**Data flow — reuse `full_timeline`, don't reimplement ordering.**
`graph.rs`'s `full_timeline()` (already exposed as the `full_timeline` Tauri
command, already called independently by `TimelinePage` — see
[`TimelinePage.tsx:198`](../ui/src/components/TimelinePage.tsx)) contains the
real chronological-ordering logic: event grouping, per-event scene
sub-sorting, topological sort, date tie-breaking. Reimplementing a second
version of this in the frontend purely from raw `timeline_after` chains would
duplicate a non-trivial algorithm and risk silently drifting out of sync with
what Timeline itself shows. Instead: call the same command, **flatten** its
`TimelineItem[]` result into one ordered scene-id list (walk each `event`
item's nested scene stubs in order, each `standalone_scene` item, then the
`unassigned_bucket`'s scenes at the end), then **filter** that list down to
scenes where the target character is `focus` or `present` (via `story.edges`,
same edge kinds `getSceneContext` already uses for Problem 1). This guarantees
the path view's ordering always agrees with what Timeline already shows.

For each surviving stop, resolve via edges (same pattern, no new backend
code): `located` → location, `marks` → event, `present` (minus the target
character) → companions. **No Rust/model changes at all** for v1.

**Component:** a new top-level `currentView` in `App.tsx` (`characterPath`),
same mechanism `editor` already uses (pushed onto `navStack`, so the existing
global Back/Home header buttons work for free — no bespoke back button
needed). Deliberately **not** a permanent Sidebar entry — same reasoning that
ruled out folding this into GraphView: a nav item nobody reaches for daily
just goes stale. Character identity is tracked via the existing
`lastSelectedByView` mechanism (keyed `"characterPath"`), not a new piece of
top-level state — reuses the same generic drilldown machinery every other
view already gets for free, no special-casing in `goBack`/`goToRoot` needed.

**Entry point — settled:** a "Pfad anzeigen" button (Route icon) on the
Characters page detail header, next to the existing "Im Editor öffnen" link,
opening the view the same way `openEditor` does.

**Rendering:** a horizontally-scrollable row of stop cards (scene title,
location, companion chips, small muted event label), connected by chevrons —
the "subway line" model agreed on above. Click a stop → `scenes` view on that
scene; click a companion chip → their Characters page; click the location →
Locations. Empty state for a character with zero scenes.

**Deferred, not part of this build:** a shortcut from a Problem-1 rail
character card straight into that character's path view. Cheap to add later
(thread one more callback down to `SceneContextRail`/`EntityQuickCard`), but
intentionally held back while the rail's own visual design is still being
iterated on (see the rail redesign above) — no sense bolting a new entry
point onto a component whose layout might still shift.

---

## Suggested next step

Problems 1 and 2 are built (see their Status lines above). Problem 3 is
spec'd and ready to build next. The deferred rail→path-view shortcut noted
just above is a natural small follow-up once Problem 3 ships.
