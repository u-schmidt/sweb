# Devlog

A running journal of how Sweb evolved through daily use: what felt wrong, what was investigated, what was decided and what happened afterwards. Dead ends and reverted ideas are kept on purpose.

Entries are kept as written at the time, so older ones can describe code that has changed since. For the current system, see [architecture.md](architecture.md). For the lasting design choices, see [decisions.md](decisions.md).

Names and titles from the story used for testing are replaced with placeholders.

## Overview

The Foundation Review contains Problems A to C, which code comments refer to by name.

| Status | Meaning |
|---|---|
| Context | Background for later entries |
| Shipped | Built and still part of the app, possibly changed later |
| Fixed | A bug that was resolved |
| Partly shipped | Some parts built, others parked or dropped |
| Superseded | Replaced by a later entry |
| Reverted | Built and then rolled back |
| Removed | Code that was deleted |
| Open | Still unresolved |

| Date | Entry | Status |
|---|---|---|
| 2026-09-07 | [Actual usage today](#actual-usage-today-2026-09-07) | Context |
| 2026-09-07 | [The core diagnosis](#the-core-diagnosis-2026-09-07) | Context |
| 2026-09-07 | [Problem 1 — assets diverge from the writing](#problem-1--assets-diverge-from-the-writing-2026-09-07) | Shipped |
| 2026-09-07 | [Problem 2 — the scene editor is too raw](#problem-2--the-scene-editor-is-too-raw-2026-09-07) | Shipped |
| 2026-09-07 | [Problem 3 — storylines don't work, and a better idea emerged](#problem-3--storylines-dont-work-and-a-better-idea-emerged-2026-09-07) | Superseded |
| 2026-09-10 | [Problem 4 — character path is built but doesn't fit daily workflow](#problem-4--character-path-is-built-but-doesnt-fit-daily-workflow-2026-09-10) | Shipped |
| 2026-09-10 | [Suggested next step](#suggested-next-step-2026-09-10) | Superseded |
| 2026-09-10/11 | [Foundation Review](#foundation-review-2026-09-1011) | Partly shipped |
| 2026-09-11 | [Known rough edge — stale cached graph after external edits](#known-rough-edge--stale-cached-graph-after-external-edits-2026-09-11) | Fixed |
| 2026-09-11 | [Known watch-item — one-time freeze + wrong scene count in the real app](#known-watch-item--one-time-freeze--wrong-scene-count-in-the-real-app-2026-09-11) | Open |
| 2026-09-11 | [Known dead code — the modal-based MarkdownEditor path](#known-dead-code--the-modal-based-markdowneditor-path-2026-09-11) | Removed |
| 2026-09-12 | [Back-button consistency pass — done](#back-button-consistency-pass--done-2026-09-12) | Shipped |
| 2026-09-12 | [Chapter-page "doesn't feel 100%" — brain-dump session](#chapter-page-doesnt-feel-100--brain-dump-session-2026-09-12) | Partly shipped |
| 2026-09-12 | [Diff-view granularity — item #7 from the brain-dump, part A done](#diff-view-granularity--item-7-from-the-brain-dump-part-a-done-2026-09-12) | Partly shipped |
| 2026-09-12 | [ManuscriptView — v1 shipped](#manuscriptview--v1-shipped-2026-09-12) | Shipped |
| 2026-09-12 | [Item #5 from the brain-dump — focus-character avatar in scene cards](#item-5-from-the-brain-dump--focus-character-avatar-in-scene-cards-2026-09-12) | Reverted |
| 2026-09-13 | [Manuskript-Seite nützlicher machen](#manuskript-seite-nützlicher-machen-2026-09-13) | Shipped |
| 2026-09-13 | [Struktur-Werkzeuge im Lesefluss](#struktur-werkzeuge-im-lesefluss-2026-09-13) | Shipped |
| 2026-09-13 | [TOC-Konzept, Teil 1: Struktur-Werkzeuge (siehe oben) + Navigation](#toc-konzept-teil-1-struktur-werkzeuge-siehe-oben--navigation-2026-09-13) | Shipped |
| 2026-09-13 | [Manuskript-Ansicht als Struktur-Werkzeug, Teil 2: Szenen anlegen](#manuskript-ansicht-als-struktur-werkzeug-teil-2-szenen-anlegen-2026-09-13) | Shipped |
| 2026-09-13 | [Timeline-Dualismus: Event + Szenen-Kette zusammen — geprüft, geparkt](#timeline-dualismus-event--szenen-kette-zusammen--geprüft-geparkt-2026-09-13) | Superseded |
| 2026-09-13 | [Id collision across entity types: found via the workaround above](#id-collision-across-entity-types-found-via-the-workaround-above-2026-09-13) | Fixed |
| 2026-09-13 | [Chapter titles clickable in ManuscriptView](#chapter-titles-clickable-in-manuscriptview-2026-09-13) | Shipped |
| 2026-09-13 | [Multiple open editor entities instead of one](#multiple-open-editor-entities-instead-of-one-2026-09-13) | Shipped |
| 2026-09-13 | [Statistics idea, scoped](#statistics-idea-scoped-2026-09-13) | Partly shipped |
| 2026-09-13 | [Richer "Zuletzt bearbeitet" feed](#richer-zuletzt-bearbeitet-feed-2026-09-13) | Shipped |
| 2026-09-13 | [Manuscript snapshot stats on the Story page](#manuscript-snapshot-stats-on-the-story-page-2026-09-13) | Shipped |
| 2026-09-13 | [Thousands separator for word counts](#thousands-separator-for-word-counts-2026-09-13) | Shipped |
| 2026-09-13 | [Sidebar unification (Chat + Context-Rail) revisited, still parked](#sidebar-unification-chat--context-rail-revisited-still-parked-2026-09-13) | Superseded |
| 2026-09-14 | [Glossar: a third reference-document role for minor entities](#glossar-a-third-reference-document-role-for-minor-entities-2026-09-14) | Shipped |
| 2026-09-14 | [Glossar gets its own nav view](#glossar-gets-its-own-nav-view-2026-09-14) | Shipped |
| 2026-09-14 | [Glossar entries become editable/deletable](#glossar-entries-become-editabledeletable-2026-09-14) | Shipped |
| 2026-09-15 | [Timeline-Dualismus: both parked restrictions lifted](#timeline-dualismus-both-parked-restrictions-lifted-2026-09-15) | Shipped |
| 2026-09-15 | [Timeline-Dualismus: cross-type auto-repoint fix + real-story fork](#timeline-dualismus-cross-type-auto-repoint-fix--real-story-fork-2026-09-15) | Fixed |
| 2026-09-15 | [Timeline-Dualismus: the "relocation vs. insertion" fix](#timeline-dualismus-the-relocation-vs-insertion-fix-2026-09-15) | Fixed |
| 2026-09-15 | [Timeline-Dualismus: the actual rendering bug, found last](#timeline-dualismus-the-actual-rendering-bug-found-last-2026-09-15) | Fixed |
| 2026-09-15 | [New entity doesn't auto-select after creation](#new-entity-doesnt-auto-select-after-creation-2026-09-15) | Fixed |
| 2026-09-15 | [New scene auto-gets a first version](#new-scene-auto-gets-a-first-version-2026-09-15) | Shipped |
| 2026-09-15 | [Manuscript view: first scene always re-expands](#manuscript-view-first-scene-always-re-expands-2026-09-15) | Fixed |
| 2026-09-15 | [Manuscript scene header: whole row toggles, not just the chevron](#manuscript-scene-header-whole-row-toggles-not-just-the-chevron-2026-09-15) | Shipped |
| 2026-09-15 | [Same clickable-header fix, extended to ChaptersPage's card](#same-clickable-header-fix-extended-to-chapterspages-card-2026-09-15) | Shipped |
| 2026-09-15 | [Glossary entry promotion, v1](#glossary-entry-promotion-v1-2026-09-15) | Shipped |
| 2026-09-15 | [Sidebar unification (Chat + Context-Rail) shipped](#sidebar-unification-chat--context-rail-shipped-2026-09-15) | Superseded |
| 2026-09-15 | [Sidebar unification: dropped the stacked layout for a single tabbed column](#sidebar-unification-dropped-the-stacked-layout-for-a-single-tabbed-column-2026-09-15) | Shipped |
| 2026-09-15 | [Glossary overview tile](#glossary-overview-tile-2026-09-15) | Shipped |
| 2026-11-20 | [Typing lag from the Git status check; checkpoints still hash every file](#typing-lag-from-the-git-status-check-checkpoints-still-hash-every-file-2026-11-20) | Shipped |
| 2026-11-25 | [Checkpoints reuse the status cache](#checkpoints-reuse-the-status-cache-2026-11-25) | Shipped |

---

## Actual usage today (2026-09-07)

Only 3 views get regular use: **Timeline** (navigate scenes), **scene editor**
(write/edit content), **Chat panel** (discuss ideas). Everything else —
Characters/Locations/Concepts/Storylines/Chapters pages, and GraphView — exists,
works, but sits mostly unused.

## The core diagnosis (2026-09-07)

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

## Problem 1 — assets diverge from the writing (2026-09-07)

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

**Update (2026-09-11) — the "later" arrived.** Built as part of a broader
decision: a global, app-level side panel next to Chat
([`SidePanel.tsx`](../ui/src/components/SidePanel.tsx)), independently
toggleable via a header button, persisted open/collapsed/width across
sessions. Any view can contribute tabs to it via a small external-store
registration hook
([`usePublishSidePanelTabs`](../ui/src/lib/sidePanel.ts)) — deliberately a
plain pub/sub store rather than React context state, since context state
living above every view would re-render the contributing view on its own
publish and risk a loop with an unmemoized tabs array. Multiple contributed
tabs get a tab bar; a single tab shows without one. First (and so far only)
tenant: `EditorView`'s Kontext/Pfad tabs, migrated out of the old
editor-only `SceneContextRail` (which used to render its own resizable
`<aside>` with its own tab bar) into
[`useSceneContextRailTabs`](../ui/src/components/SceneContextRail.tsx), a
hook that just returns tab descriptors. No other view contributes tabs yet —
adding one (e.g. a "Notizen" tab from `ChaptersPage`) is now a matter of
calling the same hook, not building new panel chrome.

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

**Update (2026-09-11) — second tenant: `CharactersPage`.** Deliberately
exercised the "any view can contribute" claim above before trusting it:
`CharactersPage` now publishes Szenen/Beziehungen/Pfad as three rail tabs
under owner id `"characters-page"`, moved out of what used to be permanent,
always-expanded blocks below the description. Confirms the mechanism scales
past its first tenant without changes to `SidePanel.tsx` or `sidePanel.ts` —
only a new `usePublishSidePanelTabs` call site was needed.

The Pfad tab reuses the *same* vertical-path component the editor rail
already had (Problem 4's Tab B), rather than building a third path
presentation next to it and `CharacterPathView`. That component moved out of
`SceneContextRail.tsx` into its own
[`CharacterPathTab.tsx`](../ui/src/components/CharacterPathTab.tsx), with its
former `sceneId: string` prop generalized to `currentSceneId?: string | null`
— only the editor tenant has a "current scene" to ring-highlight; on
`CharactersPage` there is none, so the tab just renders the full path with no
"jetzt" marker or scroll-to-now banner. `CharacterPathView` (the separate,
full-page horizontal chain) stays as-is — same "leave both standing"
decision as before, now for a second call site too.

One deliberate behavior difference from the editor rail: clicking a
companion chip in the editor's Pfad tab only swaps which character *that
tab* displays (`pathSubjectId` local state) — the scene being edited doesn't
change. On `CharactersPage`, a companion click calls the page's own `select`
(the master-detail selector from `useEntityCrud`) directly, so it navigates
the whole page to that character. No separate "which subject is the tab
showing" state was introduced — on this page "which character" already *is*
the primary state, so tying the two together is simpler, not a shortcut.

---

## Problem 2 — the scene editor is too raw (2026-09-07)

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

## Problem 3 — storylines don't work, and a better idea emerged (2026-09-07)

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

**Update (2026-09-11):** revisited as part of the Foundation Review below.
Checked the real story data directly instead of guessing: 2 `Arc`/Storyline
entities exist, and all 41 scenes carrying a `storylines:` field have it as
an empty `[]` — zero non-empty references anywhere. Confirmed fully dead,
not just underused. **Retired**: entity, dedicated view (`StorylinesPage`),
`Scene.storylines` field, and all edges/graph plumbing removed from the app
(backend `model.rs`/`graph.rs`/`parser.rs`/`writer.rs`/`diff.rs`, frontend
`types.ts`/`App.tsx`/`entityMeta.ts`/`Sidebar.tsx`/`SceneFilter.tsx`/
`ScenesView.tsx`/`GraphView.tsx`/`StoryPage.tsx`/`EntityDiffView.tsx`/
`mockBackend.ts`). Existing story files' stray `storylines:` frontmatter and
the `Arcs/` folder are left untouched on disk — inert, harmless, no forced
migration of user data.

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

**Rail shortcut: built.** A small Route-icon button next to a character
card's "open full page" link (only on character cards, not location cards)
now jumps straight into `CharacterPathView` via the same `onShowPath` callback
threaded through `EditorView`. Verified live: opens the right character's
path, Back returns cleanly to the exact scene-version editor via the
existing nav-stack.

---

## Problem 4 — character path is built but doesn't fit daily workflow (2026-09-10)

**Symptom:** Problem 3 shipped `CharacterPathView` as a full-page destination
— a horizontal "subway line" of stop-cards, reachable via "Pfad anzeigen" on
`CharactersPage` or the Route-icon shortcut in `SceneContextRail`. In
practice it doesn't get opened. That lines up with
[Actual usage today](#actual-usage-today-2026-09-07) above: only Timeline, the scene
editor, and Chat see daily use — this view is a fourth destination that
requires leaving the one view (the editor) where the time actually goes.

**Root cause, confirmed against the concrete complaint that surfaced this:**
the recurring question — "when did my focus character last meet this
companion?" — comes up *while writing* a scene, but today answering it costs
a full navigate-away/read/navigate-back round trip, so in practice it gets
guessed instead of looked up. A destination view, however well it's drawn, is
the wrong shape for a question that recurs mid-sentence.

Secondary, independent of placement: companion chips are flat, uncolored
text, so "meets the same person again" has to be *read*, not *seen*, even
though that recognition is the feature's whole value proposition (see the
"meets A, continues with A, meets B, alone, meets A again" framing under
Problem 3 above). No structural rhythm (event/chapter boundaries are a 10px
label) and no overview for long paths compound it — but placement is the
primary fix here; the visual issues are secondary.

**Decision:** rework as two tightly-coupled pieces of the existing panel
instead of revising the standalone page:

1. Turn `SceneContextRail` into a tabbed panel. **Tab A** = today's content,
   unchanged (focus/present characters, location — Problem 1's generic
   relation rail). **Tab B** = a new vertical, per-character path.
2. Tab B's subject character defaults to the current scene-version's focus
   character, and is switchable by clicking any character chip — in Tab A or
   within Tab B itself — reusing the existing chip affordance instead of
   adding a selector control.
3. Tab B renders `buildCharacterPath()`'s stops (already built,
   [`characterPath.ts`](../ui/src/lib/characterPath.ts), unchanged)
   **top-to-bottom instead of left-to-right**, auto-scrolled so the current
   scene-version's stop sits pinned near the top on open — "what's next" one
   scroll down, "what came before" one scroll up. One surface serves both the
   glance and the deep-dive instead of splitting them into two.
4. Companion chips get a **stable color per character**, extracted from
   `TimelinePage`'s `CHARACTER_COLORS`/`useCharacterColors`
   ([`TimelinePage.tsx:55-84`](../ui/src/components/TimelinePage.tsx)) into a
   shared helper, reused by both Timeline's POV chips and Tab B's companion
   chips — so "meets the same person again" reads as a repeated color, not
   re-read names. **Known gap to close while extracting:** the current hook
   only assigns a color to characters who have been somebody's scene `focus`
   at least once (`e.focus`, line 78); a character who only ever appears as
   `present`/companion, never `focus`, gets no color today. The shared
   version needs to assign by *any* character appearing in `present`/`focus`
   edges, not just `focus`, or some companions in Tab B would render
   colorless.
5. Each stop's dot is colored by **scene status**, reusing
   `statusStage(scene.status).dotClass` from
   [`lib/statusMeta.tsx`](../ui/src/lib/statusMeta.tsx) (gray/new,
   amber/draft, blue/reviewed, emerald/final) — no new palette. The
   **current scene-version's stop** is marked on a separate channel — a ring
   or card highlight, not a color — so status and "you are here" stay
   independently legible instead of one swallowing the other.
6. A small sticky line pinned to the top of Tab B's scroll area, independent
   of which stop is currently visible: "↑ *N before* · *current scene title*
   · *N after* ↓", updated via an intersection observer on the visible
   stops. Doubles as a "back to now" control — tapping it scrolls Tab B back
   to the pinned position.

**No backend/data-model changes.** Same `full_timeline` command, same
`story.edges`, same `buildCharacterPath()` — this is purely a presentation
rework of the existing Problem 3 data path.

**v1 scope — explicitly deferred, not rejected:**
- Rhythm/weight by companion count (card or dot size scaling with how
  crowded a stop is) — worth revisiting once the plain vertical version is
  live and proven, not a v1 blocker.
- Event/chapter section banding along the vertical line — same reasoning,
  smaller win once status-colored dots and colored companions already carry
  most of the "what kind of stop is this" signal.
- Tab B subject-persistence across scene navigation: does switching the
  subject (e.g. to a companion) stick when you move to a different scene in
  the editor, or reset to that scene's new focus character each time? Needs
  a product decision, not an implementation default — flagging rather than
  guessing.

**Decided (2026-09-10) — fate of the standalone `CharacterPathView` page and
its two entry points** (`CharactersPage`'s "Pfad anzeigen" button, the
Route-icon shortcut in `SceneContextRail`): same call as Storylines above —
**keep it as-is for now**, don't retire yet. Revisit once Tab B is built and
has actually proven itself as the better way to ask "where has this
character been," the same way Storylines' fate waits on Problem 3/4 proving
themselves.

**Status: built, then retired (2026-09-11).** Tab B shipped as
`CharacterPathTab.tsx` (this session, see also its second tenant added to
`CharactersPage` under item c). With that revisit condition met — the vertical
rail path is reachable from both places that used to link to the full page,
same underlying `buildCharacterPath()` data, no gap in capability — the
retire call the note above was waiting on: `CharacterPathView.tsx` deleted,
`CharactersPage`'s "Pfad anzeigen" button and `SceneContextRail`'s Route-icon
shortcut removed along with the now-dead `onShowPath` plumbing through
`EditorView`/`App.tsx`. Exactly the pattern Storylines went through earlier —
this was the second view in this project retired for the same reason: it
stopped earning its place once a better-placed answer to the same question
existed.

---

## Suggested next step (2026-09-10)

Superseded by the Foundation Review below.

Problems 1–4 are built (see their Status lines above). The next actual
priorities are set by the Foundation Review session below, not by this line —
it's kept here for history.

---

## Foundation Review (2026-09-10/11)

A long review session. No code changed during the session itself.

**Why this exists.** After Problem 4 shipped, a growing feeling set in that
the app had "come over a peak" — every individual change was well-executed
but the whole wasn't getting better, and might be getting worse. This section
is the record of the long stock-taking conversation that followed, so the
next session doesn't have to re-litigate it. Nothing below was implemented;
this is purely findings + direction.

### Headline conclusion: the foundation holds

Repeatedly tested and confirmed, not assumed:

- **Markdown + frontmatter as storage** — sound. Portable independent of
  sweb (still usable in Obsidian/Finder/VS Code if sweb ever stops existing),
  and simple for an agent to consume directly (mention a character → load
  that file).
- **Frontmatter/prose split per entity** — exactly as wanted, already
  working, not to be changed. Concretely: identity/linking fields (id, slug)
  and workflow/meta fields (`status`: new/draft/reviewed/final) are fine to
  keep structured, because they're either purely mechanical or genuinely
  closed vocabularies. Substantive narrative content (a character's age,
  backstory, etc.) is deliberately kept as freeform prose, not typed fields —
  tried once, rejected on purpose (an AI character has no age; a ghost has
  two). Retrieval over that freeform content is a natural-language-question
  job, which is exactly what the Chat panel already does well — not a
  reason to add more structured fields.
- **Structural hygiene** (splitting the story into chapters/scenes/entities
  rather than one giant file) was the original motivation from day one — not
  "I was lost and needed rescuing," a value in itself, same instinct as not
  writing a whole program into one `.c` file.
- **The Chat panel** is the one piece of the app that already feels right,
  and stays untouched.

Conclusion: there is no case for abandoning markdown, the entity/prose
split, or the categorized-file approach. The real problems are narrower.

### Problem A — the fabula/timeline ordering mechanism is actually broken

Confirmed against the code, not just a hunch. `Event.timeline_after` and
`Scene.timeline_after` ([model.rs:64-88, 160-165](../src/model.rs)) are
per-item, optional, unvalidated predecessor pointers — each scene/event
names at most one predecessor, and `full_timeline()`
([graph.rs:197-327](../src/graph.rs)) reconstructs an order from them via a
Kahn's-algorithm topological sort. Two silent failure modes, both confirmed
against real, lived pain (hand-editing/reordering scenes corrupted the order
badly enough to need git-history recovery via an agent):

1. **Forks are invisible.** Two scenes can both name the same predecessor;
   nothing rejects this. The sort resolves the ambiguity using incidental
   edge/iteration order, not anything the user chose.
2. **Orphans are invisible.** A scene with no predecessor and no event
   silently drops into the `__unassigned` bucket, unsorted, at the very end —
   not flagged as broken, just quietly relocated.

**Two fixes were proposed and explicitly rejected — record why, so they
don't get re-proposed identically:**

- A centralized `Story.timeline: Vec<Moment>` list of `{event, scenes}`
  records. Rejected: "dirty," and a nested list-of-boxed-objects in
  frontmatter is inconsistent with every other field in this model, which is
  flat scalars or flat lists of scalar refs (`chapter: kap-1`,
  `characters: [a, b]`).
- A flat per-scene `rank`/sort-key scalar (Trello/Figma-style fractional
  ranking). Rejected: it forces every scene onto one precise, globally
  comparable position immediately — more certainty than the user actually
  has while drafting (often "sometime after scene X," not an exact slot).
  That over-specification is *why* it felt dirty, not a superficial taste
  issue.

**Actual direction, agreed:** keep relative "comes after" as the primary way
order gets asserted — it's a partial order, which is the right shape for
partial knowledge, and matches how the user actually thinks about time while
writing. Absolute dates stay as the existing optional override. What's
missing isn't a different representation, it's **validation**: reject or
flag two items claiming the same predecessor instead of silently picking one
order; reject or flag a predecessor that no longer resolves instead of
silently reclassifying the scene. The partiality is a wanted property, not
the bug.

**Also resolved: the Event-vs-standalone-scene duality dissolves.** They
were never two different kinds of timeline node needing separate code paths —
every scene attaches to one "moment," which optionally carries Event-style
metadata (title/date/importance/category) and holds 0, 1, or N scenes:

- 0 scenes = a pure background happening, structurally important, never
  dramatized (today's "Event with no scenes").
- 1 scene = the ordinary case (today's "standalone scene").
- N scenes = the same happening from N different POVs (today's "Event with
  multiple scenes"). These N scenes still need relative order **among
  themselves** (confirmed: this is a deliberate, still-valid compromise to
  avoid needing scenes to model actual durations, not a flaw to remove) —
  whatever storage shape wins for the top-level order should nest the same
  way for this case.

**Not yet solved:** the concrete storage shape for "validated relative
ordering." Both proposals above were rejected; no replacement has been
designed yet. This needs a real design pass, not a rushed implementation —
mistakes here risk further real corruption of existing story data.

**Update (2026-09-11) — validation shipped, no storage change needed.** The
"not yet solved" line above was about representation; the actual agreed fix
("what's missing isn't a different representation, it's validation") didn't
need one, so this landed as a small, additive, purely-diagnostic feature
rather than the big redesign the "don't rush into code" warning was guarding
against.

**What shipped:** `Graph::validate_timeline()`
([graph.rs](../src/graph.rs)), a read-only check alongside `full_timeline()`
that walks the same `timeline-after` chains and flags two failure modes,
split by real severity (found by running it against the actual story data
before deciding how to grade them — same approach as every other decision in
this doc):

- **Fork** — two+ nodes claim the same direct predecessor. Detected in
  *both* ordering contexts `full_timeline()` actually uses: the top-level
  chain (events + event-less scenes) and each event's own scene sub-chain
  independently, since they're separate Kahn sorts today.
- **DanglingPredecessor** — `timeline-after` points at an ID that doesn't
  exist anywhere (typo, or the target was since deleted). Self-references
  count as this too.
- **IneffectivePredecessor** — `timeline-after` points at a real entity that
  just doesn't count in *this* node's ordering context — concretely, a scene
  with an `event:` whose `timeline-after` names a scene under a *different*
  event. Split out as its own, lower-severity kind after running this
  against the real Beispielstory data turned up **23** of these (and zero
  Forks, zero Dangling) — all harmless today (each event has its own correct
  chain driving real ordering) but silently-ignored, misleading leftover
  data from before `event:` existed on those scenes. Lumping this in with
  Fork/Dangling would have cried wolf on every open.
- Backed by 8 unit tests (`validate_timeline_*` in `graph.rs`) covering a
  clean chain, both Fork contexts, dangling/self-reference, valid
  same-event ordering, and the cross-event Ineffective case.

**Exposed as a new, separate Tauri command** (`timeline_issues`) rather than
folded into `full_timeline`'s return shape — `full_timeline` has three other
callers (`SceneContextRail`, `CharactersPage`, `CharacterPathTab` via
`characterPath.ts`) that have no use for this and would've needed an
unrelated destructuring change. Only `TimelinePage` calls it, since ordering
is the one thing that view is actually about.

**Surfaced in `TimelinePage`** as a collapsible amber banner (new
`TimelineIssuesBanner`) above the axis: header line counts Fork+Dangling
prominently ("N mehrdeutige Reihenfolgen erkannt") with the Ineffective count
folded in more quietly ("+ N unwirksame Vorgänger-Angaben"); expanded, each
line names the affected node, describes the conflict (Fork names who it's
fighting with; Dangling/Ineffective name the bad predecessor), and is
clickable to scroll straight to that node via the existing
`pendingScrollId`/`nodeRefs` mechanism the focus-request flow already uses —
no new navigation primitive.

**No data-model or file-format change, no migration** — exactly the shape
the doc predicted: validation added on top of the existing representation,
not a replacement for it.
### Problem B — one data-modeling habit, several symptoms

The recurring shape: an important fact represented in more than one place,
with nothing designating which one is authoritative.

- **Storylines** — resolved, see Problem 3 above: confirmed fully dead
  against real data and retired (entity, view, field, all plumbing removed)
  on 2026-09-11.
- **Chapter/scene** — checked directly in `ChaptersPage.tsx` (`saveOrder`,
  around line 138-160): this is **already handled correctly**.
  `Chapter.order` is authoritative ("die Wahrheit" per the code's own
  comment), `Scene.chapter` is a synced, derived cache. Correcting an
  overclaim made earlier in this same conversation — not a live bug.
- **Scene/scene-version split** — **partially addressed (2026-09-11,
  `8eef786`).** The real usage pattern showed up: 35/40 scenes in the real
  story have exactly one version, none have 3+. Rather than deciding
  retire-vs-keep on the data model, shipped the display-only fix the data
  actually called for — the version pills/star/add/delete chrome (and
  ChaptersPage's matching "not selected" warnings) now only appear when
  there's an actual choice (2+ versions) or none yet; a single version just
  shows its content under a plain "Text" heading. No model change. **Still
  open:** whether multi-version is worth keeping as a capability at all, or
  should be retired like Storylines was — this fix made the common case
  transparent, it didn't answer that question.
- **Event/standalone duality** — see Problem A; resolves as a side effect of
  the "moment" unification once that's designed.

### Problem C — the interaction layer has no shared primitives

No unifying interaction model exists across the app's independently-built
views — each was designed to solve its own local problem the day it was
built. Confirmed gaps, concretely:

1. **No search/filter over Scenes** — total dependency on Timeline (itself
   broken) to find anything.
2. **No lightweight peek** at another scene's prose without fully navigating
   away and losing your place. Confirmed real-world workaround: manually
   copy-pasting the last paragraph of the previous scene into the current one.
3. **Scene → scene-version hop** feels like an unnecessary extra step.
4. **Back-button inconsistency** — fine in the editor, awkwardly placed
   everywhere else.
5. **No "read the whole manuscript" view** at all.
6. **Adding a scene to a chapter is a name-only, unsearchable hunt** —
   confirmed in code: `Dropdown.tsx` has no search/filter logic whatsoever.
   Bad enough that Timeline gets used as a crutch just to locate the scene
   first.
7. **`ChaptersPage`'s "Manuskript" section already is most of the desired
   "read the story" experience** — collapsible per-scene, real rendered
   prose in place, real reading order, word counts
   ([ChaptersPage.tsx:288-464](../ui/src/components/ChaptersPage.tsx)) — and
   goes unused anyway, for concrete, checkable reasons: it's dressed
   identically to the unused CRUD asset pages (same list+form shell as
   Characters/Locations/Concepts/Storylines); the readable content sits
   below a metadata form (cover image, title, status, "Nach" ordering field);
   it only ever shows one chapter at a time with no continuous flow across
   chapters; and its one interactive action (add a scene) is the same broken
   dropdown as #6.
8. **The two right-docked panels** (Chat + Context Rail) feel uncoordinated,
   "v1" — built at different times, never given one unifying design pass.
9. **Collapse-state in `ChaptersPage`** is remembered across view switches,
   but only for the currently-selected chapter — switch chapters and back,
   everything re-expands.
10. **Scroll position isn't remembered** across view switches in Chapters.
    Note: a working, proven pattern for exactly this already exists
    elsewhere in this codebase — `CodeMirrorEditor`'s
    `initialScrollTop`/`onScrollChange` props, used by `EditorView` — this is
    applying an existing pattern, not inventing one.
11. **Concrete example tying several of the above together:** fixing a
    single typo via the Manuskript view today takes seven steps (scroll to
    the scene header → click through to Scenes → click through to edit the
    version → scroll to find the error → fix it → back → back → scroll back
    down to where you started). Real, lived evidence for the direction
    below, not a hypothetical.

**Update (2026-09-11) — item #3 (scene → scene-version hop) resolved,
Scene/scene-version split question answered without a merge.** Pulled the
real distribution from the actual story data before deciding anything (same
approach as the Storyline retirement): 35 of 40 scenes have exactly one
version, 5 have exactly two, none have three or more. Given that, a
structural merge would optimize for a case (multiple drafts) that barely
occurs, while making the rare 5 scenes that *do* use it harder to model. The
"much more transparent" half of the original ask was the right lever instead
of the "merge" half.

**What shipped:** in [ScenesView.tsx](../ui/src/components/ScenesView.tsx),
the version-switcher row (pills + star "mark as final" + add/delete) now
only renders when a scene has 2+ versions (real choice to make) or 0 (needs
a first one). At exactly one version — the overwhelming common case — it's
gone entirely: the version's content appears directly under a plain "Text"
heading, with small `+`/trash icon buttons folded into that heading's action
row as the escape hatch into multi-version mode. Creating a second version
makes the full switcher reappear automatically (driven by `sceneVersions.length`,
no separate mode flag).

This also exposed a matching false-positive in `ChaptersPage.tsx`: the
Manuskript view's "N Szenen ohne explizit ausgewählte Version" warning (and
the per-scene "nicht ausgewählt" chip) fired for *every* unstarred
single-version scene — i.e. almost always, on almost every scene, for a
"decision" that was never actually ambiguous (`effectiveVersion` already
falls back to the sole version). Both now gate on `sceneVersions.length > 1`
instead of `> 0`, so the warning only appears for genuine multi-version
ambiguity — which today means it essentially never fires, correctly.

No entity merge, no migration, no change to `SceneVersion`'s data model —
purely a display-layer simplification, same category of fix as Problem 1's
"ship narrow, stay reversible."

**Update (2026-09-11) — items #9 and #10 resolved (collapse-state +
scroll position survive leaving Chapters).** Root cause for both: `App.tsx`
mounts exactly one view at a time (`{story && currentView === "chapters" &&
<ChaptersPage .../>}`, same pattern for every other view) — navigating away
fully unmounts `ChaptersPage`, tearing down all its component state,
including `collapsedScenes` (a plain `useState`). So it wasn't "remembered
but only per-chapter" as originally written above — it was never remembered
across a real view switch at all, only within a single mounted session.

**What shipped:** applied the exact pattern already proven for the editor
(`editorScrollRef`/`editorSelectionRef` in `App.tsx`) instead of inventing a
new one — two `useRef`s owned by `App.tsx` (`chaptersScrollRef: Record<string,
number>`, `chaptersCollapsedRef: Set<string>`), which survive
`ChaptersPage` unmounting because the ref lives one level up, in the parent
that stays mounted. Passed down as `scrollPositionsRef`/`collapsedScenesRef`
props. `ChaptersPage` seeds its local state from these refs on mount and
writes back into them on every change, so React state stays the source of
truth for rendering while the ref is purely the durable backing store.
Scroll position is keyed by chapter id (mirrors the editor's per-entity
keying) via a manual `onScroll` handler + a restore `useEffect` on
`selectedId` change, since the detail column is a plain `overflow-auto` div,
not `CodeMirrorEditor` (which already has this built in). Collapse-state
stays a flat `Set<string>` of scene ids — scenes belong to at most one
chapter, so no chapter-keying is needed there.

Verified live: collapsed a scene in Kapitel 1, switched to Story and back —
scene stayed collapsed. Scroll-position restore uses the identical
mechanism, but the mock backend's single-chapter/single-scene fixture has no
scrollable overflow to actually exercise it — worth confirming feel with a
longer real chapter.

**Update (2026-09-11) — found in the real app: collapse-state also broke
across chapters, not just across views.** After restarting the real Tauri
app, the user reported collapse-state still not surviving a plain switch
between two chapters (not a view change) — a scenario the mock's
single-chapter fixture had never been able to exercise, so the fix above was
never actually tested against it. Root cause: "Alle Szenen
einklappen"/"ausklappen" (collapse-all/expand-all) called
`setCollapsedScenes(new Set(scenes.map(...)))` / `setCollapsedScenes(new
Set())` — a full REPLACE of the entire cross-chapter `collapsedScenes` Set,
not an update scoped to the currently-viewed chapter's scenes. Since that
Set is deliberately flat/global (scene ids are unique across chapters, see
above), clicking either button in Chapter B silently wiped out whatever
Chapter A had remembered — invisibly, since Chapter A wasn't even on screen
at the time.

**Fix:** replaced both handlers with `collapseAll`/`expandAll` that add/
remove only the given chapter's scene ids into/from the *existing* Set,
leaving every other chapter's entries untouched, in
[ChaptersPage.tsx](../ui/src/components/ChaptersPage.tsx). Added a second
chapter fixture (`kap-2`, plus a third scene `scene-106`) to
`mockBackend.ts` specifically so this cross-chapter scenario is actually
testable going forward — the original single-chapter fixture structurally
could not have caught this. Verified live: collapsed a scene in Kapitel 1,
then clicked "Alle Szenen einklappen" *and* "Alle Szenen ausklappen" in
Kapitel 2, switched back to Kapitel 1 each time — its scene stayed collapsed
throughout, where before either button in Kapitel 2 would have reset it.

**Update (2026-09-11) — item #6 (unsearchable scene-add dropdown), reworked
after pushback on the first proposal.** Original plan was to add a search
box to the generic `Dropdown` component. User pushed back: search only
helps if you already remember the scene's title — the actual problem is
identifying *which* scene an entry is, the same lesson already learned from
the prev/next feature above (people think positionally/by-character, not by
title). Chosen fix instead: sort by chronological position (reuse
`chronoOrder`, same `full_timeline` principle as everywhere else) and show
Fokus-Charakter + Status as a subtitle per option — the identifying
information, not a way to type around not having it.

**What shipped:** rather than inventing a third picker pattern, generalized
the already-existing `EntityPickerField` (searchable, previously used only
as a labeled form field for Fokus/Ort/Event in Scenes' edit mode):
`PickerOption` gained an optional `subtitle` (ReactNode, rendered as a second
line per entry), `label` became optional (omit it for a bare trigger button
instead of a "Label: Value" row), and a new `showClearOption` (default
`true`) suppresses the "leeren"/clear entry for pure add-triggers that have
no persistent selection to clear. `ChaptersPage`'s "Szene hinzufügen…" now
uses this instead of the plain `Dropdown`, fetching `full_timeline` itself
(same staleness-safe `entities`-in-deps pattern used throughout) to sort
`unassignedScenes` and building each subtitle from the same Fokus/Status
fields the Scenes master list and Manuskript cards already show — no new
data, just reused in one more place. The search box that was already part
of `EntityPickerField` stays as a secondary aid, not the primary fix.

Scope deliberately narrow: only the ChaptersPage picker, not the other three
`Dropdown` sites that list scenes/events (`ScenesView` CreateSceneModal
"Nach", `EventModal` "Nach welchem Element?", `TimelinePage`'s per-scene
event-assign) — those still use the plain, unsearchable `Dropdown`, on
purpose, pending a decision on whether they need the same treatment.

Verified live: added a fixture unassigned scene to `mockBackend.ts`
("Felix' Hinweis", `timeline-after: scene-104`, no chapter) to actually
exercise this — confirmed the picker shows it with a "⭐ Felix" subtitle,
adding and removing it round-trips correctly, and the picker resets to the
placeholder afterward rather than sticking on the last pick.

**Update (2026-09-11) — item #8 (Chat + Context Rail) discussed, deliberately
parked.** Confirmed the two panels are duplicated, not just visually
uncoordinated: two independent toggle buttons in `App.tsx`, two separately
resizable panels (`SidePanel.tsx`/`ChatPanel.tsx`), each with its own
drag-handle and localStorage width-persistence logic built at different
times. Proposed direction: fold Chat into the same tab strip the context
rail already uses (`SidePanelTab`), one shared resize/collapse instead of
two. Real tradeoff surfaced immediately: on a small laptop screen only one
panel is ever open anyway (space-constrained), but on a larger desktop
monitor Chat stays open continuously — a single-tab-at-a-time model would
cost that simultaneous chat+context view, unless done as a costlier
split-within-one-panel instead (context tabs on top, chat pinned below).

**Decision: don't design this yet.** Explicitly deferred at the user's
request until there's been more real usage of the now-populated rail
(Reihenfolge/Notizen tabs, etc. — all shipped this same session) to judge
from actual behavior how often both panels are wanted open together, rather
than guessing. Revisit once that experience accumulates.

### Emerging direction (not designed yet) — the manuscript-first chapter view

From a "blank screen, what should actually be here" exercise: re-center
`ChaptersPage` as a real, continuous, **editable** table-of-contents /
manuscript view, instead of a metadata form with a read-only manuscript
section bolted on. Wanted properties:

- Chapters in real reading order (`Chapter.after`/`.order`) — never
  re-sortable by other criteria ("no one reads a book alphabetically").
- Scenes collapsible/expandable — supports both "just the skeleton" and
  "read it all continuously."
- **Edit in place.** This one design choice resolves two separate items from
  the list above simultaneously, not two separate features: the previous
  scene's content is already visible just above, with no navigation, which
  is the peek-without-losing-your-place problem (#2) dissolved rather than
  patched; and the seven-step typo fix (#11) collapses to "click the
  sentence, fix it, done." A real answer collapsing multiple problems into
  each other, rather than one more lens added per problem, is the strongest
  signal all night that an idea is actually right.
- Open, not yet researched: does this become one unmanageable scroll for a
  full-length book? Believed to be ordinary, solved UI-engineering ground
  (collapsed-by-default sections, only rendering expanded content, sticky
  "you're in Chapter N" headers) — not confirmed by building anything yet.

**Landing page — separate question, already has a confirmed-good answer,
don't lose it while redesigning Chapters.** The current Story landing
page's "resume where you left off" (~5 recent items) and cover-image
"identity/mood" framing were explicitly confirmed as valued and worth
keeping — the manuscript/TOC idea does not replace this. Open: does the
manuscript view become the actual entry point on opening a story, or does a
distinct landing screen stay the entry point with the manuscript view one
click away?

**Update (2026-09-11) — item f), first slice shipped: edit-in-place +
ordering moved to the SidePanel.** Scoped deliberately narrower than the
full vision above — see what's still open at the end of this note.

**What shipped**, both in [ChaptersPage.tsx](../ui/src/components/ChaptersPage.tsx):

1. **Edit-in-place for scene prose.** The manuscript's "Ausformulierung" per
   scene (new `ManuscriptSceneCard` component) is now a click target: click
   the rendered text, it becomes a `CodeMirrorEditor` box with debounced
   autosave (same 800ms pattern as `EntityQuickCard`'s mini-editor from item
   c), click "Fertig" (or just leave it — the debounce isn't blur-gated,
   same as `EntityQuickCard`) to go back to reading. This directly resolves
   Problem C's #11 (seven steps to fix a typo → click, fix, done) and #2
   (peek at a scene without navigating away). Saves via the existing
   `splitSceneVersionBody`/`joinSceneVersionBody` round-trip (only the prose
   section is replaced, Beats/Notizen untouched) — when a version's body
   doesn't conform to that convention (`splitSceneVersionBody` returns
   `null`), the card falls back to read-only with a link into the full
   `EditorView`, same defensive fallback `EditorView` itself already uses,
   rather than guessing at a body it can't parse safely. Beats/Notizen
   editing still goes through the full `EditorView` (an `Edit3` icon per
   scene card) — a continuous-scroll reading surface is the wrong shape for
   those two, they stay a deliberate side-trip.
2. **Reorder/add/remove moved into the SidePanel** as a new "Reihenfolge" tab
   (second tenant to reuse the mechanism from item c, after
   `CharactersPage`) — `usePublishSidePanelTabs("chapters-page", ...)`. The
   main column lost its move-up/down/remove buttons and the "Szene
   hinzufügen" dropdown entirely; it's now just the continuous read (+ inline
   edit), with chapter-structure editing a tab-click away instead of
   competing for the same vertical space.

**Verified live** (browser preview against the mock backend, real Tauri
desktop app not exercised this round): click-to-edit enters/exits cleanly,
autosave word-count updates live, the Reihenfolge tab's add/move/remove all
work, and switching between Chapters' and the editor's own SidePanel tabs
(different owner ids) hands off correctly.

**Deliberately deferred, not forgotten:**
- **Continuous scroll across multiple chapters** — still one chapter at a
  time via the left list. The full-book scroll-performance question flagged
  above is still "believed fine, not confirmed by building anything" —
  unchanged by this pass, on purpose, so this shipped slice didn't have to
  bet on an unverified assumption to land.
- **Whether the manuscript view becomes the landing page** — still open,
  still a separate product decision from the editing-mechanics work done
  here.

**Update (2026-09-11) — item #1 needed one more piece, not a rebuild.** The
"No search/filter over Scenes" gap had, by this point in the project,
already been substantially closed elsewhere (`SceneFilter.tsx` — status/
chapter/POV filters) without a dedicated update note here. But real usage
surfaced a case filtering genuinely can't cover: "I'm working on scene X,
I want to edit the one right before it — chronologically or in the chapter's
reading order — without knowing its title or focus character." That's a
*positional* question, not a search query, so no filter/search UI could ever
answer it.

**What shipped:** `ScenesView.tsx` now fetches `full_timeline` itself
(same staleness-safe pattern just learned above — the effect depends on
`entities`, even though it doesn't read it, so it refetches on reload) and
flattens it via the newly-exported `flattenTimeline` (moved from
`characterPath.ts`, now shared rather than duplicated — same "reuse
full_timeline, don't reimplement ordering" principle as everywhere else in
this doc). Two independent prev/next control pairs sit above the scene
header: **Chronologisch** (from the flattened timeline order) and **Im
Kapitel** (from that chapter's own `order` array) — kept separate rather
than merged into one, since a chapter's reading order is a deliberate
authorial choice and can legitimately diverge from story chronology. Each
button is disabled with a specific tooltip ("Keine vorherige Szene" /
"Erste Szene im Kapitel", etc.) rather than just vanishing, and clicking
reuses the existing `selectScene` — no new navigation primitive, no page
change, just re-selecting within the same master-detail view.

**Update (2026-09-11) — the Scenes list itself had no real order.** User
noticed the master list has no sort control and asked how it's ordered
today. Traced the whole load path (`parser.rs::collect_md_files` →
`load_entities` → `graph::build_graph` → `lib.rs::load_story`): the one
`sort_by_key` in that chain only repositions `Entity::Chapter` items; every
scene keeps `usize::MAX` as its key, so — being a stable sort — scenes just
retain whatever order `std::fs::read_dir` happened to return, which Rust's
own docs call platform/filesystem-dependent. The comment that used to sit in
`SceneFilter.tsx` claiming scenes were "already sorted via the
`timeline-after` chain" was simply wrong — no code anywhere ever applied
that. Not a data-corruption risk (it's the same silent-fallback flavor as
Problem A, just cosmetic instead of structural), but a real, user-visible gap.

**What shipped:** rather than inventing a new sort primitive, reused
`EntityListColumn`'s existing `showSort`/`defaultSortKey="chain"` mechanism
(the same one `ChaptersPage` already uses) plus the `chronoOrder` array this
component already computes for the prev/next buttons above. `ScenesView`
now pre-sorts `filteredScenes` by chronological position before handing them
to `EntityListColumn` as `items`; the column's own "chain" sort key means
"keep arrival order, don't re-sort" — which now means chronological instead
of arbitrary. Added a `chainLabel` prop to `EntityListColumn` (was hardcoded
to "Kapitelreihenfolge") so the popover correctly reads "Chronologisch" for
Scenes. "Titel (A–Z)" and "Erstellt (neueste zuerst)" come for free from the
same component. Verified: `tsc --noEmit` clean, `npm run build` clean, sort
popover confirmed live showing all three options with "Chronologisch"
selected by default (mock backend's single-scene fixture couldn't exercise
actual multi-scene reordering — worth a quick look in the real app with real
data).

### What NOT to do next

- **Don't add another view/lens over the existing graph and call it a fix.**
  This was the actual failure pattern of the last several sessions —
  well-executed features (the character-path Tab B built earlier this same
  day) that don't move the felt experience, because they display existing
  data rather than fixing what's actually wrong.
- **Don't rush Problem A into code.** No storage shape has been agreed yet;
  getting this wrong risks further real corruption of existing story data.
- **Don't re-open "is the whole architecture wrong."** Explicitly
  investigated across this entire session, with concrete evidence checked
  each time it came up, and rejected each time.

### Suggested next-session entry points (roughly independent, any order)

- Design (not implement) the validated relative-ordering mechanism for
  Problem A — the one piece of real, un-resolved design debt.
- Decide the scene/scene-version split's remaining question — retire
  multi-version like Storylines, or keep it as a capability? (Storylines'
  fate itself is resolved — retired; the single-version *display* case is
  also already handled transparently, see Problem 3/B above.) A product
  decision, not a technical unknown, and cheap once decided.
- Small, bounded, independent UX fixes: search/filter over Scenes; reuse
  that same search for a real scene-picker in Chapters (replacing the
  unsearchable dropdown); `ChaptersPage` collapse-state keyed per-chapter;
  scroll-position persistence in Chapters (reuse the existing
  `initialScrollTop`/`onScrollChange` pattern); a back-button consistency
  pass — **done, see below.**
- Larger, design-heavy: the manuscript-first Chapter view rework (in-place
  editing, continuous multi-chapter read, its relationship to the landing
  page).

**Status: reflection complete, nothing implemented. Ready to resume with
design work on Problem A, or with any of the independent smaller items,
next session.**

---

## Known rough edge — stale cached graph after external edits (2026-09-11)

**Symptom:** user edited Tom Becker's scenes directly in Obsidian (outside
the app). The Characters-page Pfad tab and the full-page `CharacterPathView`
showed only 4 of his scenes; `TimelinePage` correctly showed all of them with
the right Fokus chip. Clicking "Neu laden" fixed it — Pfad then showed 18
(9 as focus + 9 more as a present side-character, which is correct: the path
intentionally includes both, see `characterPath.ts`'s `involvesCharacter`).
Not a logic bug — confirmed the real backend (`build_graph`/`full_timeline`
run directly against the actual story folder) computes the right edges from
the files on disk.

**Root cause, as far as diagnosed:** `entities`/`edges` used by most views
come from one app-level `story` state (`App.tsx`'s `loadStory`), refreshed
only by the `story-changed` watcher event or the manual reload button.
`TimelinePage` (and the Pfad views' own `timeline` prop) instead call
`full_timeline` fresh on every mount — always current regardless of whether
the cache is stale. That's *why* Timeline looked right while Pfad, which
mixes a fresh `timeline` with the stale cached `edges`/`entities` for its
`involvesCharacter`/`byId` lookups, silently dropped scenes the cache didn't
know about yet.

What's unconfirmed: *why* the watcher (`watcher.rs`, wired up in
`src-tauri/src/lib.rs:1469` `watcher_loop`) missed the change in the first
place — read through both and the recursive-watch/re-spawn-on-path-change
logic looks structurally sound, so this may have been a one-off (app window
open before the Obsidian edits happened, or something about how the edit was
saved) rather than a systemic watcher failure. Could not reproduce live
(agent sessions run against the mock backend in the browser preview, not the
real Tauri window with the real watcher).

**If this happens again, check:**
1. Does "Neu laden" fix it? If yes, it's this same staleness class, not a new
   bug — no need to re-derive the above.
2. Does it happen right after external edits while the app was already open
   (watcher should have caught it live), or only after reopening a
   long-idle app/story (more likely just "hadn't reloaded yet")? The former
   would point at an actual watcher bug worth digging into for real (e.g.
   whether the story folder's sync mechanism — Obsidian, iCloud, etc. —
   saves in a way `notify`/FSEvents doesn't catch cleanly).
3. Longer-term fix to consider (not done): make every view that reads
   app-level `entities`/`edges` for character/scene lookups pull from data
   fetched together with (not independently of) any fresh per-component
   calls like `full_timeline` — right now freshness is inconsistent across
   views by accident of which ones happen to do their own round-trip.

**Update (2026-09-11) — recurred, and the diagnosis above was wrong.** Same
symptom (Tom's Pfad tab back down to 4 scenes) came back after the Problem A
work. This time "Neu laden" alone did *not* fix it — only reload plus
switching views did — which contradicted point 3 above (if `entities`/`edges`
were the stale half, a reload alone should have fixed it, same as the first
time). That contradiction is what exposed the real bug, backwards from what
was written above:

**Actual root cause, found in the code, not guessed:** `entities`/`edges` were
never stale — they're props, always current. The stale half was the Pfad
tab's *own* local `timeline` state, fetched in a `useEffect` in both
`CharactersPage.tsx` and `SceneContextRail.tsx` with dependency arrays of
`[storyPath, hasSelection]` and `[storyPath, sceneId]` respectively. Neither
`storyPath` nor `hasSelection`/`sceneId` changes on a reload (same character
still selected, same scene still open) — so the effect never re-ran, and
`timeline` stayed pinned to whatever it was when the component first fetched
it, silently drifting behind the ever-fresh `entities`/`edges` it was being
combined with. A view switch fixed it only because it unmounts/remounts the
component, forcing a brand-new fetch — not because anything about the reload
itself worked differently. `TimelinePage` never had this problem because its
own reload already runs through an explicit `reloadSignal` counter, bumped by
both the manual refresh button and the `story-changed` watcher handler in
`App.tsx` — the Pfad views had no equivalent signal at all.

**Fixed:** both effects now also depend on `entities`/`edges`. `App.tsx`'s
`loadStory()` replaces the whole `story` object on every load, so `entities`/
`edges` get fresh array references on every reload (watcher-triggered or
manual) — exactly the signal needed to make the effect re-run, with no new
prop/signal plumbing required. Verified: switching characters still fetches
correctly, no refetch loop (the effect only fires on a genuine story reload,
since normal re-renders don't produce new `entities`/`edges` references).

Retracting point 3 above as the "longer-term fix to consider" — it's done,
and it was simpler than framed: not a cross-view architecture problem, just
two effects missing the dependencies that would have made their staleness
impossible in the first place.

---

## Known watch-item — one-time freeze + wrong scene count in the real app (2026-09-11)

**Symptom:** in the real Tauri desktop app (not the browser/mock preview),
right after the `entities`/`edges` dependency fix above, clicking into
Charaktere froze the app briefly; once it unfroze, Tom's Pfad tab showed 4
of 9 scenes again. Restarting the app a third time made it work correctly
and it hasn't recurred since.

**Not chased further** — a one-time, non-reproducing freeze in the real
desktop app is something this session can't investigate directly (agent
sessions only reach the mock backend via the browser preview, never the real
Tauri window). Logged here instead of guessed at.

**Best current guess, unconfirmed:** cold-disk-I/O on the very first
`load_story`/`full_timeline` read of the session — e.g. if the story folder
sits on a network/cloud-synced volume (iCloud Drive, etc.) whose files
weren't yet materialized locally. `load_story` already does the same kind of
full-folder synchronous read elsewhere without a known freeze issue, so this
doesn't look like a newly-introduced blocking bug from the dependency-array
fix — restarting wouldn't "fix" a logic bug, but would leave a warmer OS file
cache behind, which fits a story that got fast again after repeated
restarts.

**If this recurs, check:**
1. Does it reproduce on a *cold* app start every time, or only intermittently?
   Consistent-on-cold-start would confirm the disk-I/O theory; intermittent
   would point elsewhere (e.g. a real race between overlapping `invoke`
   calls — the `cancelled`-flag guard in the `timeline` effects protects
   against a stale response winning, but only if React's cleanup actually
   ran between two effect firings; worth instrumenting if this comes back).
2. Does the freeze duration track story/folder size, or the story folder's
   storage location (local disk vs. cloud-synced)?
3. Whether the transient "4 of 9" during the freeze is reproducible enough to
   confirm it's the same stale-`timeline`-momentarily-before-first-resolve
   state, rather than a distinct bug.

---

## Known dead code — the modal-based MarkdownEditor path (2026-09-11)

**What it is:** `MarkdownEditor.tsx`, a full-screen modal editor, predates
`EditorView`/`CodeMirrorEditor`. Four asset pages
(`CharactersPage`/`LocationsPage`/`ConceptsPage`/`ChaptersPage`) still get an
`editorOpen`/`setEditorOpen` boolean from the shared `useEntityCrud` hook and
render `{editorOpen && selected && <MarkdownEditor .../>}` — but grepped
across all of `ui/src`, **`setEditorOpen(true)` is never called anywhere**.
Their actual "edit the long body" affordance is a different, working button
that calls `onOpenEditor?.(selected.id)` and navigates to the full
`EditorView` instead — that's the real, live path; the modal is unreachable.

`StoryPage.tsx` has its own separate, parallel instance of the same
dead-end: `storyBodyEditorOpen`/`setStoryBodyEditorOpen` plus its own
`<MarkdownEditor>` block for the Story's own Beschreibung — also never
triggered (its "Bearbeiten" button also calls `onOpenEditor`, not
`setStoryBodyEditorOpen(true)`). **Not** dead, and must stay: StoryPage's
`editingDoc`/`setEditingDoc` state, which genuinely opens `MarkdownEditor`
for World-Lore/Guidelines documents via `DocSection`'s "Öffnen" button — a
real, working call site. So `MarkdownEditor.tsx` the component stays either
way; only the four-asset-page path plus StoryPage's story-body instance are
dead.

**Effort to remove, if we do it:** small and mechanically safe — no backend
changes, no data-model changes, no test-suite impact, pure deletion of
unreachable frontend code, one repeated pattern across 6 spots:

- `hooks/useEntityCrud.ts`: drop the `editorOpen` state + its one reset call
  + its two return-object entries (`saveBody` itself stays — ChaptersPage's
  new Notizen rail tab, see above, genuinely depends on it).
- `CharactersPage.tsx` / `LocationsPage.tsx` / `ConceptsPage.tsx`: each
  drops the same ~8-line modal block + the `editorOpen`/`setEditorOpen`
  destructure entries + the now-fully-unused `saveBody` destructure entry
  (it's used nowhere else in these three files) + the now-unused
  `MarkdownEditor` import.
- `ChaptersPage.tsx`: same modal-block + `editorOpen` removal, but keep
  `saveBody` (still used by the Notizen rail tab) and keep checking whether
  `MarkdownEditor` is still imported for any other reason (it isn't, so drop
  that import too).
- `StoryPage.tsx`: drop `storyBodyEditorOpen`/`setStoryBodyEditorOpen` + its
  own ~8-line dead modal block. Keep the `MarkdownEditor` import and
  `editingDoc`/`setEditingDoc` — still live for World-Lore/Guidelines.

Roughly 60-65 lines removed total across 6 files, zero lines added.
`noUnusedLocals`/`noUnusedParameters` are already on in `tsconfig.json`, so
`tsc --noEmit` will immediately flag anything left dangling (e.g. `saveBody`
destructured but unused) — a strong, cheap safety net for a change that's
otherwise easy to eyeball-verify. Realistically a 15-20 minute change
including a live click-through of each page's actual (`onOpenEditor`-based)
edit flow to confirm nothing but dead code was touched.

**Update (2026-09-11) — done.** Removed as scoped above: 87 lines across the
same 6 files, 1 line changed (a stale comment), 0 added beyond that.
`tsc --noEmit`/`npm run build` clean; verified live that the real edit paths
(Characters/Locations/Concepts/Chapters via `onOpenEditor` → `EditorView`,
and Story's World-Lore/Guidelines documents via `editingDoc` →
`MarkdownEditor`, which stays) all still work untouched.

---

## Back-button consistency pass — done (2026-09-12)

**The actual inconsistency, confirmed against the code (not the one-line
doc mention above):** `App.tsx`'s `navStack`/`goBack`/`goToRoot` is already
one generic drilldown mechanism used by every "jump to a related entity"
action (`goToEntity`, `openEditor`). But the header only rendered a single
global "Zurück" button, and only when `currentView !== "editor"` — because
`EditorView` drew its **own** Zurück *and* "Zurück zur Übersicht" (Home)
buttons instead. Net effect: only the Editor ever got a one-click "jump back
to where this drilldown started"; every other multi-hop chain (e.g.
Characters → related Location → related Event) only had single-step back,
even though `goToRoot()` was already fully generic and capable of it.

**Why the Editor wasn't just cosmetically different:** its bespoke buttons
called `requestBack`/`requestToRoot`, which flushed the pending debounced
autosave *before* navigating away — needed to avoid a real race where the
view unmounts/switches before the save lands. A naive "just always show the
global buttons" fix would have reintroduced that race for the Editor.

**Fix:** kept one behavior instead of two UI patterns.
- `App.tsx` now renders both **Zurück** (`navStack.length > 0`) and
  **Zurück zur Übersicht** (`navStack.length > 1`, Home icon) in the global
  header, for every view including the Editor.
- Added a generic `beforeNavigateRef`/`registerBeforeNavigate` mechanism in
  `App.tsx`: the currently-active view may optionally register a
  `() => Promise<void>` flush function; `goBack`/`goToRoot` (both now async)
  `await` it before mutating nav state. Views that have nothing to flush
  register nothing — no per-view special-casing needed to add this.
- `EditorView.tsx` no longer renders its own Zurück/Home buttons or
  `onBack`/`onToRoot` props. It registers its autosave-flush via
  `registerBeforeNavigate` instead (through a stable `flushSaveRef` so the
  once-registered function never closes over a stale `entity`/`storyPath`
  from an earlier render). The existing unmount-flush effect stays
  unchanged as a catch-all for navigation paths that don't go through
  `goBack`/`goToRoot` at all (e.g. a Sidebar click to a different top-level
  view) — `flushSave` already no-ops if the body is unchanged, so the two
  mechanisms overlapping on the navStack paths is harmless, not a double-save
  bug.

**Verified live** (mock backend, browser preview): drilled Characters →
Scenes → Editor (`navStack.length === 2`) and confirmed both buttons now
appear in the global header from within the Editor; typed an edit, clicked
"Zurück zur Übersicht" immediately (before the 800ms autosave debounce), and
confirmed the edit was present and marked "Gespeichert" after landing back
on Characters — proving the flush-before-navigate ordering holds through the
new generic path. Single-step "Zurück" from the Editor also verified.
`tsc --noEmit` and `npm run build` both clean.

---

## Chapter-page "doesn't feel 100%" — brain-dump session (2026-09-12)

User confirmed the landing-page feeling on Story open is good, don't touch
it — but ChaptersPage still feels off in a way that was hard to articulate
up front. My own first-pass hypotheses (chapter-level Status duplicating
per-scene-version status; the cover-image picker not mapping to anything
meaningful for a chapter) were valid observations but explicitly **not**
the main thing. Asking for a plain, unsorted brain-dump instead worked much
better — recorded here even for the parts not acted on now, since the user
was explicit these aren't necessarily all worth doing, just worth having on
the table for direction-finding.

**The list, as given:**
1. The Kapitel master-list (left column) and the Reihenfolge SidePanel tab
   both feel like "a table of contents" — one for chapters, one for scenes
   — competing rather than being clearly different jobs.
2. Click-to-edit on manuscript prose has 3 states in practice (read / inline
   edit / full EditorView for Beats-Notizen), the inline edit box resized to
   a fixed height with its own scrollbar (visually distinct from the read
   flow), it triggered accidentally from ordinary clicks while reading, and
   the "Klicken zum Bearbeiten" tooltip fired just from hovering to read.
3. Loses sense of place while reading — unclear which scene you're
   currently in while scrolling the manuscript.
4. A chapter doesn't feel like "a real thing" — a wrapper/grouping with no
   content of its own, yet it gets full entity treatment (header, cover
   image, status) like a Character or Location. Raised idea: maybe a
   chapter's visual identity should be composed from what it *contains*
   (its scenes' images) rather than have its own separate image slot.
5. Images across the app (per-entity cover/portrait pictures) are rarely
   reused anywhere outside that entity's own detail view — untapped
   potential for using them to make things more identifiable elsewhere
   (e.g. chapter/scene lists). Cross-cutting, not chapter-specific.

**Two more, explicitly unrelated to Chapters, flagged as "worth remembering"
for later:**
6. A statistics/activity view — a GitHub-style contribution calendar (which
   days had how much writing activity) plus richer "what changed recently"
   metadata, extending the Story landing page's already-valued "5 last
   edited items."
7. The diff view: currently line-based and (mostly) agent-change-only. Since
   manual line breaks are rarely used in the real prose, most paragraphs are
   one long line — so line-based diffing shows little useful granularity
   within a paragraph. Also wanted for the user's own manual edits, not only
   agent-made changes.

**Sorting pass on 1/3/4 — they collapse into one root cause:** chapters
currently live as separate one-at-a-time pages (master-detail, full entity
chrome) with the manuscript merely embedded inside. If reading became one
continuous scroll across chapters (sticky "Kapitel N" headers as you pass
into each one), #1 resolves as a side effect (master-list becomes a
jump-to-chapter spine, Reihenfolge goes back to being purely about
reordering, not also navigation), #3 resolves the same way ("you are here"
via the sticky header), and #4 dissolves (a chapter stops needing its own
detail-page-with-cover-and-status once it's a section divider in a
continuous read, not a page). This matches the doc's own previously-deferred
"continuous scroll across multiple chapters" idea (see Problem C's
Emerging-direction section above) — the brain-dump landed on the same spot
independently.

**Important refinement — NOT a ChaptersPage rework.** User does not want to
turn the existing Chapters view into the manuscript (no problem with
one-chapter-at-a-time + one-click switching, which already works). Instead:
a **new, separate Manuscript view** that combines Chapter + Scene content
into one continuous read/write surface, coexisting with the current
Chapters and Scenes pages — built additively, not as a replacement. Whether
Chapters/Scenes stay relevant once it exists is an explicitly open question
for later, decided by real usage (same "prove it's dead before removing it"
bar Storylines was held to), not decided now. **Status: idea on the table,
not designed, not scheduled.**

**#2 — done, same session.** Scoped as its own small, independent
interaction fix (unlike 1/3/4, doesn't depend on the bigger Manuscript-view
question). Three changes, all in
[ManuscriptSceneCard](../ui/src/components/ChaptersPage.tsx):
- Click target narrowed from "anywhere in the prose block" to just the
  pencil icon (still hover-revealed) — removes the accidental-trigger risk
  from ordinary reading clicks (positioning a cursor, selecting text).
- The `"Klicken zum Bearbeiten"` tooltip moved off the wrapping block and
  onto just the pencil icon, so hovering the text to read no longer pops it.
- Added an `autoHeight` prop to
  [CodeMirrorEditor](../ui/src/components/CodeMirrorEditor.tsx) (opt-in,
  every other call site keeps its existing fixed/inherited height
  unchanged): skips `scrollPastEnd()` and switches `.cm-scroller` to
  `overflow: visible` with `height: auto` instead of `100%`, so the editor
  grows with its content instead of being locked into a fixed-height box
  with its own inner scrollbar. `ManuscriptSceneCard`'s edit view now uses
  it, dropping the old fixed `h-64`.
- Verified live: hovering the prose text no longer shows a tooltip; the
  pencil only appears on hover, in the corner; clicking it enters edit mode
  at the same visual height as the read view; typing multiple additional
  sentences grows the box smoothly with no scrollbar and no leftover blank
  space (confirming disabling `scrollPastEnd()` for this mode was the right
  call). `tsc --noEmit`/`npm run build` clean.

---

## Diff-view granularity — item #7 from the brain-dump, part A done (2026-09-12)

Two asks bundled under "the diff-view could be more useful": (A) line-based
diffing shows almost no granularity for prose without manual line breaks
(a whole paragraph is one line, so any edit anywhere in it shows the entire
paragraph as removed+added), and (B) it's only reachable for agent-made
changes, not the user's own manual edits. Tackling (A) first — purely
technical, self-contained; (B) needs a product decision first (see below).

**(A) — done.** [BodyDiffModal.tsx](../ui/src/components/chat/BodyDiffModal.tsx)
switched from `diffLines` (row-per-line, "+"/"−" gutter) to
`diffWordsWithSpace` (already available — the `diff` package, already a
dependency, ships both), rendered as one continuous flowing block of inline
spans instead of separate line-rows: unchanged text plain, removed text
struck-through in the existing `negative-bg`/`negative-text` theme tokens,
added text underlined in `positive-bg`/`positive-text` — the same "track
changes" visual language readers already know from word processors, rather
than a code-diff gutter. Backend (`src/diff.rs`) is untouched — it already
hands the frontend raw `body_before`/`body_after` strings and always did;
only how the frontend diffs and renders those two strings changed.

Confirmed via a quick Node check (same `diffWordsWithSpace` call the
component makes) that a single changed/added word in an otherwise-long,
single-line paragraph now shows only that word's chunk changed, with the
rest of the paragraph staying one "unchanged" span — exactly the
granularity gap this was meant to close. Styling verified visually against
the real theme tokens in the browser (colors/decorations legible in dark
mode). Not verified through an actual live agent chat turn end-to-end —
doing so needs a real agent backend this session's browser preview can't
drive; `tsc --noEmit`/`npm run build` are clean and the change is
low-risk (a well-known diff-library function plus a straightforward
span-per-chunk render, same `Props` shape as before).

**(B) — not started, deliberately parked** (same "let it sit" call as the
scene/scene-version split and Chat/Rail consolidation). Checked
[versioning.rs](../src/versioning.rs)/`ChatPanel.tsx`'s checkpoint wiring
to pin down what "against the last chat-turn checkpoint" (the option
leaned toward when this comes back up) actually requires:

- A turn's shown diff (`checkpoint_before → checkpoint_after`, via
  `git_diff_turn`) is deliberately just that turn's own agent-driven
  changes.
- Any manual edit made *between* turns has no commit boundary of its own —
  `commit_snapshot` just commits whatever's dirty the next time
  `git_checkpoint` runs, which happens right as establishing the *next*
  turn's `checkpoint_before`. That gap (previous message's
  `checkpoint_after` → next message's `checkpoint_before`) is never
  diffed or shown anywhere today, but both commit IDs already exist in the
  message history — nothing new to compute or store.
- So this specific option is smaller than it first looked: `git_diff_turn`
  already takes two arbitrary commit IDs, so this is mostly a UI-wiring
  task (surface that ID pair somewhere) rather than new backend or
  data-model work, whenever it's picked back up. Other candidates (a
  session-boundary checkpoint, a manual "mark a checkpoint" action) stay
  on the table too, not ruled out — just not the current lean.

---

## ManuscriptView — v1 shipped (2026-09-12)

The "Manuscript view" idea from the chapter-page brain-dump session, worked
through and built the same session. Confirmed additive, not a ChaptersPage
rework — user does not want one-at-a-time Chapters replaced (it already
works fine for structure), just wants a SECOND, separate continuous
read/write surface layered on top. Four decisions settled before writing
any code:

1. **Entry point:** a permanent Sidebar item (this is for daily writing,
   unlike `CharacterPathView`, which was deliberately kept out of the
   Sidebar as an occasional lens).
2. **Scope, v1:** pure reading + inline prose editing only. No structural
   editing (reorder, add/remove scenes, Beats/Notizen) — that stays in
   ChaptersPage/EditorView, reached via the same escape hatches
   `ManuscriptSceneCard` already had.
3. **Default state on open:** everything collapsed except near the last
   reading position.
4. **SidePanel tabs:** none in v1.

**What shipped:**
- **Reuse, more than expected going in.** Chapters already come back from
  the backend pre-sorted in reading order (`Graph::chapters_sorted()`,
  [graph.rs:584](../src/graph.rs:584), applied server-side in
  [lib.rs:858](../src-tauri/src/lib.rs:858)) — `entities.filter(e => e.type
  === "chapter")` on the frontend needed zero new sorting logic.
- Extracted [ManuscriptSceneCard.tsx](../ui/src/components/ManuscriptSceneCard.tsx)
  out of `ChaptersPage.tsx` (was page-local) — same component, same
  click-to-edit fix from earlier this session, now shared by both views
  instead of risking a second copy drifting out of sync.
  `ChaptersPage.tsx` now imports it instead of defining it.
- Extracted [lib/manuscriptChapter.ts](../ui/src/lib/manuscriptChapter.ts):
  `resolveChapterScenes` (Chapter.order → scene entities, with the
  scene.chapter fallback) and `buildManuscript` (effective version + prose +
  word count per scene) — both were inline in `ChaptersPage.tsx`, now used
  by both it and the new view from one place.
- New [ManuscriptView.tsx](../ui/src/components/ManuscriptView.tsx): loops
  over all chapters (already ordered), renders a sticky "N — Titel" header
  per chapter (plain CSS `position: sticky`, no JS scroll-tracking needed)
  followed by its `ManuscriptSceneCard`s in one continuous scroll.
- **Default-collapse mechanism** (point 3): tracked as an "expanded" set
  rather than ChaptersPage's "collapsed" set — inverted on purpose, so an
  empty set means "everything collapsed" for free, the correct fresh-session
  default, with no separate "was this ever opened before" flag needed. On
  first-ever mount (ref empty) the set is seeded with the book's first scene
  so there's always something to read; after that, whatever the user has
  expanded persists via a new `manuscriptExpandedScenesRef` in `App.tsx`
  (same ref-survives-unmount pattern as `chaptersCollapsedRef`, kept as a
  **separate** ref — reading the whole book and doing structural work on one
  chapter are different sessions, shouldn't fight over collapse state). A
  single `manuscriptScrollRef` (one number, not a per-chapter map — it's one
  continuous scroll area) restores scroll position the same way.
- New permanent Sidebar entry ("Manuskript", `NotebookText` icon, between
  Szenen and Timeline). New `"manuscript"` case in `App.tsx`, wired through
  the same `goToEntity`/`openEditor` callbacks every other view uses — scene
  links and the Beats/Notizen editor escape-hatch work identically to
  ChaptersPage's manuscript section.
- No backend/Tauri changes — reads `entities`/`bodies` exactly like
  ChaptersPage already does.

**Caught and fixed during review, before it shipped:** the chapter titles in
the real story data already read like "Kapitel 1 — Anfang" (authored text),
so an initial `Kapitel {index+1} — {chapter.title}` sticky-header format
doubled up into "Kapitel 1 — Kapitel 1 — Anfang". Fixed to match
`ChaptersPage`'s own list-row convention instead: a small muted index badge
next to the raw title, not fused into one string.

**Verified live** (mock backend, browser preview): sidebar entry navigates
correctly; first scene of the book expanded by default, second collapsed;
expanding the second scene did NOT collapse the first (confirming the
seeded-initial-state fix actually works, not just the steady-state
behavior); expanded state and view identity survived a full navigate-away-
and-back cycle; inline click-to-edit works identically to ChaptersPage;
clicking a scene title still correctly jumps to ScenesView with working
Back navigation; `ChaptersPage` itself re-verified unchanged after the
extraction refactor. `tsc --noEmit` and `npm run build` both clean.

**Deliberately not in v1** (all explicitly scoped out, not forgotten):
per-chapter collapse-all/expand-all (present in ChaptersPage, would be easy
to add here too if wanted); a jump-to-chapter list (ruled out by decision 4
above); whole-book expand-all (would defeat the performance point of
defaulting to collapsed); any indication of whether ChaptersPage/ScenesView
are still needed once this gets real usage — an open question left for
later, same "prove it's dead before removing it" bar as Storylines.

---

## Item #5 from the brain-dump — focus-character avatar in scene cards (2026-09-12)

"Use the images more" — user picked the most natural of the candidate spots
discussed (focus-character chip, list rows, chapter-identity-from-scenes,
picker options): swap the plain Star-icon chip for the focus character's
actual portrait thumbnail, name kept alongside. Accepted upfront that the
chip gets slightly bigger to fit a recognizable face.

**Checked before building:** every entity already has `images: Vec<String>`
(hash list, first = cover) and a real cached-thumbnail pipeline
(`ensure_thumbnail` in `images.rs`) — small, cheap to render anywhere.
The gap: resolving a hash into a displayable path needs the story's image
pool (`list_story_images`/`list_images`), which was previously only ever
fetched inside `ImagesSection` itself, per entity detail view — nothing
shared existed for a second location to reuse.

**What shipped:**
- New [hooks/useImageResolver.ts](../ui/src/hooks/useImageResolver.ts):
  extracts `ImagesSection`'s existing hash→thumbnail resolution logic
  (story-local copy takes precedence over the external pool original, same
  as there) into a small standalone hook returning `resolveThumb(hash)`,
  for places that want to show an image WITHOUT the picker/gallery
  machinery `ImagesSection` also carries. Includes the same
  `image-pool-changed` live-refresh `ImagesSection` has.
- `ManuscriptSceneCard` gets a new optional `focusAvatarSrc` prop: renders a
  16px circular portrait in place of the Star icon when present, falls back
  to the Star unchanged when absent (the actual case for every character in
  the current test/mock data — no image workflow has touched them yet).
- Both call sites (`ChaptersPage.tsx` and `ManuscriptView.tsx`, which share
  this card) now call `useImageResolver(storyPath, imagePoolPath)` and
  resolve the focus character's `images[0]` into that prop.
  `ManuscriptView` needed `imagePoolPath` threaded in as a new prop (it
  didn't need any image data before this).

**Verification, honestly scoped:** confirmed live that the fallback path
(no image — the real, current state of every character in the test data)
still renders identically in both ChaptersPage and ManuscriptView, no
console errors, `tsc --noEmit`/`npm run build` clean. Could NOT verify the
actual-avatar path end-to-end — the mock backend's image pool is always
empty and story-local image copies only populate by actually attaching a
real file through the picker, which needs a real folder on disk this
session's browser preview doesn't have. Sanity-checked the avatar's
sizing/border-radius/spacing by swapping a synthetic data-URI image into
the live DOM (visual-only, not exercising the real Tauri image-loading
path) — layout held up, chip grew as expected without breaking anything
around it. **Worth a deliberate look once real images are actually
attached to characters**, to confirm the real `convertFileSrc(thumb_path)`
resolution behaves as expected outside `ImagesSection`'s original context.

**Update — extended to the Charaktere list row, then reverted.** Tried the
same portrait treatment on `CharactersPage`'s `EntityListColumn` rows (via
the existing `renderPrefix` slot, no shared-component changes needed).
User tried it against real images in the real app: "not working visually,"
reverted (`bece3dc`) without further diagnosis of exactly what looked
wrong. Worth a different approach if this comes back up rather than
re-trying the same one — the scene-card chip version (this section, above)
stayed and is confirmed working.

**Update — root cause found, re-shipped as an avatar+status ring.**
Follow-up feedback pinned it down: the plain status dot (2px) sitting right
next to the bigger avatar (20px) read as two competing circles of
mismatched weight, not one coherent element. Fix: combine them — the
avatar now carries the status as a colored ring around it (like a
messaging-app presence indicator) instead of a separate dot next to it;
without an image, falls back to the plain dot exactly as before (still
only one element either way, nothing to clash).

Needed a real (not derived) `ringClass` per stage in
[lib/statusMeta.tsx](../ui/src/lib/statusMeta.tsx) — tried deriving it at
runtime from the existing `dotClass` (`"bg-amber-400".replace("bg-",
"ring-")`) first, but Tailwind's build only generates CSS for class names
it can find as literal strings during its source scan; a runtime-assembled
class name would silently produce no CSS at all. Added `ringClass` as its
own literal field per `StatusStage` instead (`ring-amber-400`, etc.) —
confirmed the fix actually mattered by checking the built CSS grew by the
expected amount after adding it.

Verified live: no-image fallback (the real current state of all test data)
unchanged; ring+avatar combination sanity-checked via the same synthetic-
image DOM technique as before (still no real character images in the test
data to exercise the true code path end-to-end) — reads as one coherent
unit, no more competing shapes. `tsc --noEmit`/`npm run build` clean, and
the built CSS size increase confirmed the new ring classes were actually
picked up rather than silently dropped.

**Update — ring overlapped the subtitle line below, fixed.** Follow-up
feedback: "the dot overlaps the line below." Measured it directly instead
of guessing (`getBoundingClientRect` in the live DOM): the title row and
the subtitle line below it sit with ZERO gap between them in
[EntityListColumn.tsx](../ui/src/components/shared/EntityListColumn.tsx)
— fine for a 2px dot, but a Tailwind `ring-*` is a `box-shadow`, which
paints outside its element's box WITHOUT reserving layout space. The
20px avatar's ring reached 3px past its own box, landing squarely on the
subtitle text directly below with no room to clear it. Fixed with a small
`mb-1.5` on the title row's flex container in the shared component — a
universal, harmless bit of extra breathing room between title and
subtitle for every entity list (not just avatar rows). Confirmed via the
same DOM measurement: 3px of real clearance now between the ring's outer
edge and the subtitle line. `tsc --noEmit`/`npm run build` clean.

Still open from that feedback message: "the color... I don't know" —
unclear yet whether this is about the amber ring specifically, the neutral
`ring-ink-muted` used for "Neu" status, or something else. Asked the user
to clarify rather than guessing at another color change.

**Update — clarified with a real screenshot, and simplified all the way
down to a plain avatar, no status indicator.** The real story's actual
Charaktere list showed the real problem: nearly every character is
"Entwurf" (draft, the default/most common status), so nearly every row got
the same bold amber ring — 15+ real photographic portraits all ringed in
the same "caution"-coded color reads as noise, not signal, once you're
looking at real data instead of 2 mock characters. On top of that: "it's
not only the color, it's the size and weight of everything" (the whole
avatar+ring treatment too heavy for a compact list line), and changing the
*shared* status color scheme itself was correctly flagged as out of
proportion for this one experimental spot — it's used nearly everywhere in
the app.

**Decision: drop the status indicator from the list-row avatar entirely.**
Not muted, not thinned, not made conditional on status — just gone. Status
stays reachable via the existing filter dots + detail-view pill, unchanged;
the list row shows a plain 16px portrait and nothing else, sized down from
20px to actually sit inside the line instead of dominating it.

**Reverted along with it, since their only reason no longer existed:**
- `ringClass` field on `StatusStage` ([lib/statusMeta.tsx](../ui/src/lib/statusMeta.tsx)) — was
  only ever consumed by the now-gone ring.
- The `mb-1.5` spacing fix on
  [EntityListColumn.tsx](../ui/src/components/shared/EntityListColumn.tsx)'s title
  row — existed solely to give the ring's box-shadow bleed room to clear
  the subtitle line; a plain `<img>` has no box-shadow overflow, so the
  bug it fixed no longer exists for this usage.

Net result for `CharactersPage.tsx`: `renderPrefix` now does one thing —
return a plain 16px circular portrait if the character has an image,
`null` otherwise, no status coupling at all. Verified live: no-image case
unchanged (no visual regression), plain-avatar case sanity-checked via the
same synthetic-image DOM technique as every prior round (still no real
images in the mock/test data) — sits cleanly in the line, no overlap, no
extra visual weight. Built CSS size dropped back to its pre-ring size,
confirming the `ring-*` utility classes are actually gone from the bundle,
not just unused in source. `tsc --noEmit`/`npm run build` clean.

**Lesson for next time an idea like this comes up:** the mock/test data
(2 characters, no images) couldn't have caught either failure mode here —
the ring-overlap bug needed a 20px+ element to manifest, and the "every row
looks the same" noise problem needed a real list of 15+ characters with
real, mostly-identical statuses to become visible at all. Both only showed
up once tested against the real story. Small mock fixtures are good for
verifying a feature *works*; they systematically under-represent problems
that only emerge at real-world scale or variety.

**Update — the real root cause, and a full revert (2026-09-13).** One more
round of real feedback surfaced the actual problem underneath all of the
above: it was never really about size or status-color noise. The story's
character images are generated at roughly 3:2, and every avatar treatment
this whole thread tried forced them into a 1:1 circular crop
(`rounded-full` + `object-cover`) — which reliably crops heads out of
images that were never composed for a square crop. No amount of resizing,
ringing, or de-ringing could have fixed that; it was a structural mismatch
between the feature's assumed image shape and the story's actual asset
shape, present from the very first commit (`0a662dd`). This is why five
rounds of adjustment felt like they weren't converging — they were all
optimizing around a problem that isn't fixable by tuning a circle.

**Fully reverted** (`git checkout` of `App.tsx`, `ChaptersPage.tsx`,
`CharactersPage.tsx`, `ManuscriptSceneCard.tsx`, `ManuscriptView.tsx` back
to their state at `c626ae6`, plus deleting `hooks/useImageResolver.ts`) —
confirmed the rebuilt bundle hash matches exactly what it was right after
the ManuscriptView commit, i.e. genuinely back to before any of this
"images more" work started, not just visually similar. `ManuscriptView`
itself (unrelated feature, same commit range) is untouched.

**If this comes back up later, don't retry a forced circular crop.**
Two real options were identified, neither requiring the user to manually
re-crop every existing image:
- **Bias the crop point instead of centering it** — `object-position: 50%
  20%` (or similar) on a still-cropped thumbnail assumes the subject's face
  sits in the upper portion of a 3:2 image (a common convention for this
  kind of generated portrait/full-body shot) — zero data changes needed,
  but a heuristic, not a guarantee, for any given image.
- **Don't force a square/circle at all** — a small rounded-*rectangle*
  thumbnail in (or close to) the image's native aspect ratio shows the
  whole composed image without guessing at a crop, at the cost of not
  being a tidy circle "avatar" anymore — a real shape/space trade-off to
  weigh against whatever list this gets tried in next.
A per-image manual focal-point (click-to-mark-the-face, store as
`object-position` percentages) would solve it precisely but needs real UI
work and a data-model addition — worth it only if the lighter options
above still don't feel right.

---

## Manuskript-Seite nützlicher machen (2026-09-13)

User's blunt, accurate framing: ManuscriptView was "just the chapter view
without its header (and all chapters at once)" — `ManuscriptSceneCard`
(bordered box, status pill, version label, word count, edit icon) is a
*management* card, stacked across every chapter with nothing shaped for
continuous reading. Sorted four candidate fixes:

1. Strip the management chrome while reading (identified as the one
   actually driving the complaint — changes what the page *feels like*).
2. Scene-level "where am I" while scrolling (needs a TOC concept).
3. Full-text search across the whole book (new capability, not a feel fix).
4. Jump-to-chapter affordance (same TOC concept as #2, different trigger).

Agreed: do #1 now, since it's concrete and self-contained; revisit
#2+#4 (one real "TOC" question, not two) once the reading experience
itself feels right — easier to judge what navigation is actually missing
once the page isn't cluttered. #3 stays parked as its own idea.

**#1 — done.** Added a `readingMode` flag to
[ManuscriptSceneCard.tsx](../ui/src/components/ManuscriptSceneCard.tsx)
rather than forking the component — the editing/autosave logic is
identical either way, only the surrounding chrome differs:
- **Default (`false`), ChaptersPage unchanged**: exactly the same bordered
  card, status pill, version label, "nicht ausgewählt" warning, word
  count, and always-visible edit icon as before. Verified pixel-identical
  live.
- **`readingMode` (ManuscriptView only)**: no card border/background at
  all — scenes are separated by a plain `border-t` divider instead of a
  box. The header shrinks to just: collapse chevron, focus chip, scene
  title (click → ScenesView, unchanged) — status pill, version label,
  "nicht ausgewählt" warning, and word count are all gone. The Beats/
  Notizen edit-icon (`onOpenEditor`) stays as an escape hatch but only
  appears on hover, matching the same discreet pattern the prose-edit
  pencil already used. Also dropped `ManuscriptView`'s outer `space-y-3`
  spacing — the card's own `border-t + pt-3` now owns the gap between
  scenes, so the two didn't stack into an oversized gap.

**Verified live**: reading mode renders visibly lighter (no boxes, no
badges) and reads much closer to an actual manuscript page; collapse
toggle, hover-reveal edit icon, inline click-to-edit-and-save, and the
scene-title navigation link all still work identically to before; switched
back to ChaptersPage and confirmed its card is unchanged. `tsc --noEmit`/
`npm run build` clean.

**Next, not started**: shape the TOC concept (#2+#4) once there's been
some real reading time in the lighter view to judge what's actually
missing. #3 (full-text search) stays a separate, parked idea.

---

## Struktur-Werkzeuge im Lesefluss (2026-09-13)

Follow-up from actually reading in the new `readingMode`: the user hit a
concrete structural-editing need mid-read — a scene in chapter 1 turned out
long enough to deserve being its own chapter, with a bigger POV jump wanted
right after it. Walked through the *then-current* manual path (remove
scenes from chapter 1's Reihenfolge-Panel, remember their order, create a
new chapter, re-add them there one by one) and asked "or do I miss
something?".

Turned out chapter reordering itself was **already fully supported and not
missing** — editing a chapter's "Nach" field
([ChaptersPage.tsx:431-448](../ui/src/components/ChaptersPage.tsx)) goes
through `update_entity`, which already auto-repoints the whole `after`
chain ([lib.rs:1224-1240](../src-tauri/src/lib.rs)) exactly like
`create_chapter` does — the user just hadn't been using it for this. The
real, confirmed gap was **moving scenes between chapters**: doable only by
bouncing between two chapters' Reihenfolge side-panels, remembering the
target order across the switch.

User's own proposed fix, adopted as-is: a three-dot menu on each scene *in
ManuscriptView's readingMode* (not ChaptersPage — that already has the
Reihenfolge panel for this) with four actions:
- **Kapitel nach dieser Szene teilen** — this scene stays in the current
  chapter, everything after it moves into a new chapter inserted right
  after (in the `after`-chain).
- **Kapitel vor dieser Szene teilen** — this scene and everything after it
  moves into the new chapter; the current chapter keeps only what's before.
- **Ins vorherige/nächste Kapitel verschieben** — moves just this one scene
  to the end of the previous chapter, or the start of the next.

**Implementation**
([ManuscriptSceneCard.tsx](../ui/src/components/ManuscriptSceneCard.tsx),
[ManuscriptView.tsx](../ui/src/components/ManuscriptView.tsx)):
- The card takes an optional `chapterActions` prop (four `() => void | null`
  callbacks — `null` = "not applicable here", renders as a disabled menu
  item rather than hiding it, so the four actions always sit in the same
  place). Only `ManuscriptView` passes it; `ChaptersPage`'s call site
  doesn't, so the menu doesn't appear there.
- Split/move actions are disabled when they'd produce an empty chapter
  (split-after on the last scene, split-before on the first) or have no
  neighbor chapter to target — computed per-scene in `ManuscriptView` from
  each chapter's *effective* scene order (`manuscript.map(m => m.scene.id)`,
  i.e. `resolveChapterScenes`'s result), not raw `chapter.order` directly —
  this also means any previously-inconsistent "scene.chapter set but not in
  order" scene gets folded into a real `order` entry the next time it's
  touched, instead of the inconsistency being carried forward.
- Splitting calls `create_chapter` (auto-repoints a previous successor, see
  above) with an auto-generated id/title (`<slug>-teil-N` / "Kapitel-Titel
  (Teil N)", N bumped past any collision) — deliberately no title prompt,
  since a modal mid-read would undercut the whole point of `readingMode`;
  rename inline afterward instead. If the follow-up
  `update_entities_batch` (writing the split scene lists + reassigning
  `scene.chapter`) fails after the chapter was created, the empty orphan
  chapter is deleted again (`delete_entity`) as best-effort cleanup before
  surfacing the error.
- Moving a single scene between chapters is one `update_entities_batch`
  call touching both chapters' `order` + the scene's `chapter` field — same
  shape as `ChaptersPage.saveOrder`, just spanning two chapters instead of
  one.
- Extracted `slugify` out of `ChaptersPage.tsx` into
  [lib/slugify.ts](../ui/src/lib/slugify.ts) so chapter-split id generation
  reuses the exact same logic as "Neues Kapitel" instead of a second copy.

**Bug found and fixed during live verification**: the open dropdown menu
used `z-10`, the same as `ManuscriptView`'s sticky per-chapter headers —
same-index ties resolve by DOM order, and a *later* chapter's header is
later in the DOM than an *earlier* chapter's open menu, so opening the menu
on the last scene of a chapter (exactly the case where "move to next
chapter" matters most) got visually painted over by the next chapter's
sticky header. Fixed by bumping the menu to `z-20`.

**Mock-backend gap found and fixed while testing**
([mock/mockBackend.ts](../ui/src/mock/mockBackend.ts)): the dev mock never
implemented `create_chapter` at all (so "Neues Kapitel" in ChaptersPage was
apparently never exercised against it either), and `load_story` never
reordered chapters by their `after` chain the way the real
`lib.rs::load_story` does (`graph.chapters_sorted()` + a stable sort by
chain position, see [lib.rs:856-870](../src-tauri/src/lib.rs)) — so a
freshly-split chapter appeared at its array-insertion position instead of
its actual reading-order position. Added both (`create_chapter` case +
`chaptersSortedIds`/`sortEntitiesByChapterChain` mirroring the Rust logic)
since the split feature is the first thing to actually need them; without
this the browser-based verification would have been misleading (chain data
correct, display order wrong).

**Verified live**: three-dot menu appears only in ManuscriptView reading
mode; disabled items render grayed-out at the right times (single-scene
chapter → both split actions disabled; first/last chapter → move-prev/
move-next disabled); "move to next/previous chapter" moves a scene and
updates both chapters' scene lists correctly; "split after" on chapter 1's
first scene (of two) correctly created "Kapitel 1 — Anfang (Teil 2)"
between chapter 1 and chapter 2 in the chain, reflected identically and
immediately in both ManuscriptView and ChaptersPage. `tsc --noEmit` and
`npm run build` clean throughout.

**Bug found in production, not just the mock**: right after shipping the
above, the user hit "Command create_chapter not found" in the real built
app. `create_chapter` was a real `#[tauri::command]`
([lib.rs:960](../src-tauri/src/lib.rs)) but had never been added to the
`generate_handler!` list
([lib.rs:1394-1431](../src-tauri/src/lib.rs)) — Tauri's IPC never routed to
it, so it was rejected outright. The dev mock doesn't enforce this
registration step at all, which is exactly why this survived every
mock-based verification above. Since ChaptersPage's pre-existing "Neues
Kapitel" button calls the same command, it had been silently broken in the
real app before this fix too — not something introduced by the split
feature, just first exposed by it. One-line fix, confirmed with `cargo
check`.

## TOC-Konzept, Teil 1: Struktur-Werkzeuge (siehe oben) + Navigation (2026-09-13)

Continuing "Struktur-Werkzeuge im Lesefluss": after using it for real, the
user liked the reading experience but named a real fear before asking to
build the TOC/navigation half (#2+#4 from the original brain-dump) — after
the images-feature spiral, worried this could either (a) make
ManuscriptView feel cluttered again, undoing the whole point of
`readingMode`, or (b) turn into a complex tree-view that doesn't actually
help. Worth taking seriously rather than just plowing ahead.

Talking through a concrete tree-view wishlist (drag-drop reorder, add
scenes/chapters inline, rename inline, jump-to, "where am I") led the user
to their own key realization: **a fully-collapsed manuscript view already
IS a table of contents** (chapter titles + scene titles, nested). Of the
five wishlist items, only jump-to and "where am I" are actually
navigation problems — reorder/add/rename already exist elsewhere
(ChaptersPage's Reihenfolge panel, the three-dot menu above, "Neues
Kapitel"). A second tree duplicating those would just be a second way to
do the same things — exactly the "complex, doesn't help" risk named up
front. Scope narrowed to just the two real gaps.

**Shipped — "Inhalt" side-panel tab**
([ManuscriptView.tsx](../ui/src/components/ManuscriptView.tsx)): mirrors
the existing `chapterManuscripts` data (no second data model) as a nested
chapter → scene list in the (previously always-empty) side panel. Clicking
a chapter or scene scrolls the reading pane to it (`scrollIntoView`);
clicking a collapsed scene also auto-expands it first (via
`requestAnimationFrame`, so the scroll target has its final height before
scrolling). `ms-chapter-<id>`/`ms-scene-<id>` DOM ids added to
ManuscriptView/ManuscriptSceneCard for this; scenes get `scroll-mt-12` so
the sticky chapter header doesn't cover the top of the scrolled-to scene.

**Bug found while verifying scroll**: ManuscriptView's own root div was
`flex-1 overflow-auto`, but its parent (App.tsx's content wrapper) isn't a
flex container — `flex-1` only has an effect on a flex item, so it was
dead code. The div just grew to fit its content instead of the viewport,
and the *actual* scrolling happened one level up in App.tsx's generic
content wrapper. Confirmed via `getBoundingClientRect`/`scrollHeight`
measurements in the live DOM: two different `.overflow-auto` ancestors
both "contained" the same chapter element, and the outer one — not
ManuscriptView's own — was the one with real overflow. This silently broke
scroll-position memory (`scrollTopRef`) on any real (multi-screen)
manuscript, not just the new jump-to feature, since `scrollTopRef` tracks
*this specific div's* scrollTop, which never actually needed to move.
Fixed to `h-full overflow-auto`, matching ChaptersPage's own root div
convention (`h-full`, not `flex-1`) — `h-full` resolves against the
parent's actual height regardless of whether the parent is a flex
container, so it doesn't have this failure mode.

**Shipped — "where am I" highlight**: the scene (and its chapter) sitting
in a thin detection band just under the sticky chapter header gets
highlighted in the Inhalt tab. First attempt used an
`IntersectionObserver` with an accumulated "currently visible" `Set` — the
standard scrollspy pattern. While verifying against a scene stretched long
via inline edit, its tracked state got stuck: a scene that had clearly
scrolled out of the band stayed marked "visible" indefinitely, while a
brand-new `IntersectionObserver` created on the spot with identical
`root`/`rootMargin` reported the correct state instantly at the same
scroll position — proving the rootMargin math was right and the bug was
specifically the accumulated Set going stale (root cause not fully
tracked down, but the failure mode was clear enough not to need it).
Replaced with a direct recomputation inside the existing `onScroll`
handler instead: no persisted state that can drift out of sync, cheap
enough for a manuscript's scene count, and easy to reason about. Also
special-cased "scrolled to the end" (with an `scrollHeight > clientHeight`
guard so a manuscript that fits on one screen doesn't falsely mark its
*last* scene current at scroll position zero) — the last chapter/scene is
often shorter than the detection band needs, and you can't scroll further
than there is content, so without this the indicator would stay stuck on
an earlier scene forever once you reached the end of the book.

**Verified live**: repeatedly stretched a scene's prose via inline edit to
force real overflow, then checked scroll position at top/middle/bottom via
direct DOM measurement (not just eyeballing) — highlight correctly follows
the current scene and its chapter while scrolling, stays put at the true
end of the book, and shows no highlight before the first scene has been
reached (top-of-page, still on the "Manuskript" summary header). Jump-to
click still lands correctly and the clicked scene ends up highlighted.
`tsc --noEmit`/`npm run build` clean throughout both parts.

## Manuskript-Ansicht als Struktur-Werkzeug, Teil 2: Szenen anlegen (2026-09-13)

Liked the TOC work (noted the visual language has drifted slightly from
older, more chrome-heavy views — accepted as fine, not asked to reconcile).
Named the next friction directly: adding a new scene to a chapter — most
concretely, an empty chapter with nothing in it yet — took four steps
(ScenesView to create the scene, ChaptersPage to select the chapter,
Reihenfolge panel to attach it via dropdown, then back to Manuskript). User
proposed the fix themselves: reuse the existing `CreateSceneModal`, trigger
it from something on the chapter header similar to the scene three-dot
menu.

**Shipped**: a hover-reveal "+" button on each chapter's sticky header
([ManuscriptView.tsx](../ui/src/components/ManuscriptView.tsx)) — a single
button rather than a dropdown/three-dot menu, since there's exactly one
chapter-level action right now; easy to promote to a menu later if more
show up. Opens the same `CreateSceneModal` [ScenesView.tsx:1113](../ui/src/components/ScenesView.tsx)
already shared by ScenesView and TimelinePage — its own `create_scene` call
and timeline-chain repointing run completely unchanged, then ManuscriptView
follows up with one `update_entities_batch` that appends the new scene to
that chapter's order and sets its `chapter` field, mirroring the same
pattern `moveSceneToChapter`/`splitChapter` already use in this file. Four
steps and three view switches down to one modal, without touching
`create_scene` itself (which structurally still can't take a chapter — the
attach step is a deliberate, separate write, same as everywhere else this
model shows up).

**Also fixed, flagged in passing by the user**: `CreateSceneModal` was the
last remaining create-modal in the app asking for a raw ID before the
title even existed to derive one from — every other one (chapters,
documents) leads with title and suggests a slug via `slugify`. Since a
third call site was about to be added to this exact modal, reordered it to
match: title first (autofocus), ID auto-fills via `slugify` as you type,
stays manually editable. No change to the `onCreate` contract, so
ScenesView's and TimelinePage's existing usages needed no changes and were
re-verified working (modal still opens, still creates) after the reorder.

**Verified live**: created an empty chapter via ChaptersPage, then used the
new "+" button on its header in ManuskriptView to create a scene entirely
without leaving the view — appeared immediately under that chapter with
the "Inhalt" tab and ChaptersPage both reflecting the attachment
consistently. Re-checked ScenesView's and TimelinePage's own "+ Neue
Szene" flows still work after the modal's field-order change. `tsc
--noEmit`/`npm run build` clean, no console errors.

**Real-project bug found immediately after shipping**: trying the new "+"
button against the user's actual story (scene title "Keller: Der nächste Tag", attached to chapter "Der nächste Tag") failed with `Entität
'scene-keller-der-naechste-tag' nicht gefunden` — a `create_scene`
success immediately followed by a lookup of that same scene failing.
Root cause, confirmed with a Rust unit test reproducing it exactly
([writer.rs](../src/writer.rs), `create_scene_mit_doppelpunkt_im_titel_bleibt_auffindbar`):
`create_scene`/`create_chapter`/`create_event`/`create_entity` built
frontmatter via raw string interpolation (`"title: {title}\n"`) instead of
proper YAML serialization. A colon in the title turns that into invalid
YAML ("mapping values are not allowed in this context") — the write itself
reports success, but `parser::load_entities` *silently skips* any file it
can't parse on every subsequent read (see its `Übersprungen — ...` log
line), so the entity just vanishes from the entire app with no user-facing
error, until something happens to look it up again by id. This bug
predates the new feature and affects every entity-creation path in the
app equally — the "+" button's immediate follow-up lookup is just what
finally surfaced it, most other creation flows would have silently lost
the entity with no error at all.

**Fixed** with a shared `yaml_scalar()` helper (`serde_yaml::to_string` on
the value, trimmed) used everywhere a free-text field gets interpolated
into hand-built frontmatter — quotes only the values that actually need
it, byte-identical output for everything already working (e.g. "Kapitel 1
— Anfang" stays unquoted, confirmed by the existing test suite passing
unchanged). Added regression tests for scene/chapter/event titles (and an
event description) containing colons — checking not just that the write
succeeds, but that `load_entities` finds the entity again afterward, since
that's the actual failure mode here. 142 Rust tests pass, `cargo check`
clean.

**Cleanup needed on the user's real story**: since `create_scene` itself
"succeeded" before the follow-up lookup failed, there's a leftover corrupted
file at `Scenes/scene-keller-der-naechste-tag.md` in their story folder
— invisible to the app, safe to just delete once confirmed. The chapter
attachment itself never happened (`write_entities_batch` resolves every
target path before writing anything, so the failed lookup aborted the
whole batch before touching the chapter), so "Der nächste Tag" is
unaffected. Needs a rebuild to pick up the fix (compiled Rust, not just
frontend JS) — same as the `create_chapter` registration fix earlier.

Cleanup done directly on the user's real story (not this repo): deleted
the corrupted `Scenes/scene-keller-der-naechste-tag.md`, and first
repointed `scene-tom-der-ausflug`'s `timeline-after` back from the broken
scene to `scene-tom-am-see` — `create_scene`'s auto-repoint had already
wired "Der Ausflug" to chain after the about-to-be-deleted scene before the
batch step failed, so deleting first would have left it dangling on a
nonexistent predecessor. Confirmed via grep that no other file in the
story referenced the deleted id afterward.

## Timeline-Dualismus: Event + Szenen-Kette zusammen — geprüft, geparkt (2026-09-13)

Retry after the rebuild worked, and surfaced a real, separate caveat while
using it for real: a scene ("Keller: der nächste Tag") needed to sit
*after* another scene ("Tom am See") *within the same event*
("Eröffnungstag") — but ScenesView's editor won't let a scene have both an
`event` and its own `timeline-after` at the same time. The moment `event`
is set, [ScenesView.tsx:1038-1052](../ui/src/components/ScenesView.tsx)
force-clears `timeline-after` and disables that field ("Timeline-Position
kommt vom gekoppelten Event").

Checked whether this is a real backend limitation or just a frontend
simplification: it's the latter. `graph.rs::full_timeline` already groups
scenes by event and then sorts *within* that group by their own
`timeline-after` chain — there's an existing, passing test for exactly this
(`full_timeline_sortiert_szenen_nach_eigener_kette`,
[graph.rs:1114](../src/graph.rs)), and the `Scene` model has no
mutual-exclusivity between the two fields either. The auto-repoint logic
(`find_scene_successor`) also operates on the *global* scene chain
regardless of event membership, so allowing both wouldn't need any backend
changes — purely a frontend UI restriction to lift.

**Deliberately not fixed now.** The user wants to think it through first,
worried a quick fix (e.g. "just restrict the 'Nach' dropdown to scenes
sharing the same event") could have edge cases not fully thought through
(e.g. what happens to that scoped ordering if a scene's event assignment
changes later while it's mid-chain). Immediate workaround: create a second
event to force the correct order in Timeline view rather than fighting the
UI. Left as a parked, well-understood caveat rather than a queued task —
picking it back up should start from this note, not rediscovery.

## Id collision across entity types: found via the workaround above (2026-09-13)

Trying that exact workaround — creating a new event "Der nächste Tag" —
immediately hit a second, unrelated bug: the event was created (no error)
but never showed up in Timeline view. Diagnosed directly against the user's
real story data (a small Rust example binary calling
`sweb::parser::load_entities`/`full_timeline` on their story folder, not
just the mock): a chapter titled "Der nächste Tag" already existed with
`id: der-naechste-tag`, and the new event auto-slugified to the *identical*
id. `full_timeline`'s final step resolves each timeline node back to its
entity via a generic, type-blind id lookup (`entity_by_id`) — it found the
chapter, which matches neither the "is this an Event" nor "is this a Scene"
arm, and `filter_map` silently dropped the row. No error anywhere, because
the write itself was fine — only the *later* generic lookup was ambiguous.

Root cause: unlike scenes (which have always baked their type into the id,
`scene-...`), chapters/events/characters/locations/concepts only got a type
prefix on the *filename* — the `id` field itself, which is what every
cross-reference and lookup actually uses, stayed a bare slug. Two entities
of different types with the same title collide outright.

Audited the user's whole story for other such collisions first (a second
small diagnostic script, grouping all loaded entities by id across types) —
this was the only one, not a wider existing problem.

**Fixed immediately on the user's real story**: renamed the new event's id
to `event-der-naechste-tag`. That rename orphaned one dependent reference
— `create_event`'s auto-repoint had already wired "Ben zieht um" to
chain after the old (colliding) id — updated that too, then re-verified via
the same diagnostic script that the chain reads
`Eröffnungstag → Der nächste Tag → Ben zieht um` correctly.

**Fixed in sweb itself, both halves the user asked for**:
1. `graph.rs::full_timeline` ([graph.rs](../src/graph.rs), commit `ccb6513`)
   now resolves ids through type-scoped lookups (`event_by_id`/
   `scene_by_id_strict`, dispatched by which set — `event_ids` vs
   `standalone_ids` — an id came from) instead of the generic, type-blind
   `entity_by_id`. A stray collision elsewhere can no longer make a timeline
   entry silently vanish. Added a regression test reproducing the exact
   collision (`full_timeline_findet_event_trotz_id_kollision_mit_chapter`).
2. New chapters/events/characters/locations/concepts now get their type
   baked into the *id* itself, not just the filename (commit `3eb4044`) —
   matching what scenes already did. Each creation modal
   (`CreateChapterModal`, `EventModal`, `EntityModal`) derives the prefixed
   id from the title the same way `CreateSceneModal` already does: a "Wird
   zu: chapter-..."-style hint, still manually editable, with a duplicate-id
   check before submit. Backend (`create_event`, `create_entity`) no longer
   also bakes a prefix into the filename on top of that, since the id
   already carries it — doing both would have doubled up
   ("event-event-....md"). `create_entity`'s now-redundant `prefix`
   parameter was removed end to end (Tauri command + frontend invoke call);
   `EntityModal` keeps the `prefix` prop client-side, only to build the id.

Existing files are untouched by the second fix — `parser::load_entities` is
content-based, not filename-based, so old (unprefixed) ids keep working
exactly as before. Only new entities get the safer id from here on.

**Verified**: 143 Rust tests pass (including the new collision regression
test and the writer.rs filename-assertion updates the id change required),
`cargo check` clean. Live in the browser: created a chapter, an event, and
a character all titled "Der nächste Tag" back to back — each got a
distinct, correctly-prefixed id ("chapter-...", "event-...", "char-..."),
the event showed up in Timeline immediately, no console errors.

## Chapter titles clickable in ManuscriptView (2026-09-13)

User noticed scene titles and focus-character chips already navigate away
via `onNavigateToEntity`, but the chapter heading right next to them didn't
— no particular reason, just never wired up.

Wiring it turned up a real, separate bug:
[ChaptersPage.tsx](../ui/src/components/ChaptersPage.tsx) never accepted
`focusRequestId`/`onConsumeFocusRequest` — the props that let a navigation
re-select an entity in a page that's already mounted with something else
selected (`CharactersPage`/`ScenesView` both have this). Nothing had ever
navigated to one specific chapter by id before — chapter navigation was
always either generic (the sidebar) or fresh-mount-only
(`initialSelectedId`) — so the gap went unnoticed. Confirmed live: clicking
"Kapitel 2" from ManuscriptView while ChaptersPage was already mounted
showing Kapitel 1 did nothing until this was fixed; correctly switched
selection afterward. Fixed by wiring `focusRequestId`/
`onConsumeFocusRequest` through to ChaptersPage's `useEntityCrud` call,
matching the existing pattern in the other two pages exactly.

## Multiple open editor entities instead of one (2026-09-13)

Only one entity could be open in the editor at a time, shown as a single
dynamic link below the permanent nav items in the sidebar — opening a
second entity replaced the first. User asked for an effort estimate to
turn this into a real multi-open concept (like tabs) before deciding
whether to build it.

**Investigation found this was the cheap end of the estimate range**: the
"open entity" was a single scalar (`editorEntityId` in
[App.tsx](../ui/src/App.tsx)) with exactly one writer (`openEditor`) that
7 pages called as a plain passthrough — no page had special-case logic.
It was also already a separate concept from each page's own master-detail
selection (`useEntityCrud`'s `selectedId`), so no entanglement risk with
the `focusRequestId` work above. `navStack` already stored `{view,
entityId}` per frame (already id-aware), `EditorView` already re-seeded
itself correctly whenever its `entityId` prop changed while mounted, and
per-entity scroll/selection caches were already keyed maps, not scalars.
Sidebar already had a working close (×) affordance on the one row.

User's choices for the open questions: insertion order (not
most-recently-used), no cap on how many can be open, no persistence
across restarts (unlike `railOpen`, which does survive reload).

**Implementation** ([App.tsx](../ui/src/App.tsx),
[Sidebar.tsx](../ui/src/components/Sidebar.tsx)):
- `editorEntityId: string | null` → `openEntityIds: string[]` (insertion
  order) + `activeEntityId: string | null`.
- `openEditor(id)` appends only if not already open, then activates it.
- New `activateEntity(id)` (replaces `resumeEditor`) switches the active
  tab to any already-open entity, pushing a navStack entry like
  `openEditor` did.
- New `closeEntity(id)` (replaces `dismissEditorSession`) removes an
  entity from the list; if it was active, hands off to a neighbor (next,
  else previous, browser-tab style) or falls back to the Story view if
  none remain.
- `goBack`/`goToRoot` — which can point at an editor entity that was
  since closed via × — now re-add it to `openEntityIds` if missing
  (`restoreEditorEntity`) rather than assuming it's still in the list.
- `Sidebar`'s `editingEntity: {title,active}|null` prop became
  `openEntities: {id,title,active}[]`, rendering one row per open entity
  with its own resume-click and close-× — the existing single-row markup,
  just mapped over a list instead of an `if`.

No page-level component needed any change — all 7 still call the same
`onOpenEditor` prop unmodified.

**Verified live**: opened the story's Beschreibung in the editor (one
sidebar row, "Beispielstory"), navigated to Kapitel, opened a scene's
Ausformulierung from there (second row appears, "Treffen in der Hafenbar", active) — both rows stayed visible simultaneously. Clicked
the first row: switched the main view back to it and re-highlighted it
active, second row still listed but inactive. Closed the now-active
first row via ×: correctly fell back to activating the remaining row
instead of leaving the editor empty. `tsc --noEmit`/`npm run build`
clean throughout.

## Statistics idea, scoped (2026-09-13)

User recalled two previously-parked ideas from memory: the statistics/
activity view (#6 in the Chapters-page list) and the Chat +
Context-Rail unification (Problem C #8). Chose to wait on the rail
unification (still no strong signal from real usage of the now-populated
rail — same "not yet" as 2026-09-11), and scope the statistics idea.

**First framing: a GitHub-style contribution calendar.** Investigated
what data already exists to build it from (see prior message in this
session) — the real blocker: git checkpoints (`versioning.rs`) only fire
at chat-turn boundaries (`ChatPanel.tsx`), so a pure hand-writing day
with no AI interaction produces zero commits. A naive calendar built
from commit timestamps would misrepresent exactly the days it should be
celebrating.

**Explored and rejected: extending checkpoint triggers.** Considered
hooking `git_checkpoint` to editor-exit (`registerBeforeNavigate`,
already fires there) or a periodic idle timer, to get a real per-session
activity signal. User's pushback, and the right call: this is optimizing
for *data creation* (manufacturing commits to feed a future chart)
instead of *data usage* (building from what already exists) — the same
category of overreach the app has avoided all session. Also surfaced a
second, independent reason this direction was wrong even setting the
philosophy aside: `commit_snapshot` rebuilds and hashes the *entire*
story tree per call, unlike the existing per-file editor autosave
(`EditorView.tsx`, 800ms debounce) — tying checkpoint frequency to
autosave or navigation cadence would be meaningfully more expensive, not
just noisier history.

Separately clarified (not a design decision, a factual check the
question raised): the existing 800ms-debounced autosave itself is not an
SSD concern — small per-file writes, well within normal SSD write
endurance, and the same pattern already running continuously via
Obsidian on these same story files.

**Decision: scope statistics to existing data only, accept the gaps.**
No calendar heatmap (would imply a completeness the data can't back).
Three buildable pieces identified: (1) a richer "recently changed" feed
from filesystem `modified_at` (already computed, already ranks by
recency); (2) live snapshot stats (current word count, current status)
— no history, just current state; (3) a genuine checkpoint-history list
from chat-turn commits as they naturally occur, honestly framed as
"what changed during AI-assisted sessions," not a complete daily-activity
picture. (3) not started — only (1) scoped further and built this
session (see below); (2) not started.

## Richer "Zuletzt bearbeitet" feed (2026-09-13)

First concrete piece of the statistics scoping above. The existing list
on the Story page ([StoryPage.tsx](../ui/src/components/StoryPage.tsx))
was a flat top-5, sorted by mtime, icon + title + type + relative time.
Chose two of four proposed enhancements (day-grouping + word count) over
a type-filter and status pill, as giving the most value for the least
surface area — the other two stay easy add-ons if the list needs them
later.

**Implementation:**
- `formatDayLabel()`: buckets by calendar day (not 24h-diffs, so
  "Gestern" is still correct just after midnight) — "Heute"/"Gestern"/a
  localized date.
- Window raised from 5 to 20 entries, grouped by day in a single pass
  (the list is already mtime-sorted descending, so same-day entries are
  always contiguous — no second sort needed).
- `entityWordCount()`: live word count per entry, reusing the existing
  `wordCount()`/`extractProse()` helpers
  ([sceneVersion.ts](../ui/src/lib/sceneVersion.ts)). scene-version
  bodies live under the composite `${scene}::${id}` key (same pattern
  noted earlier this session for the editor's `editorEntityId`) and only
  the Ausformulierung counts as prose; everything else (chapters,
  characters, locations, concepts, documents, and a scene's own body —
  confirmed via `mockBackend.ts` that a Scene can carry its own note
  body, separate from its scene-versions' prose) counts its body
  directly. Badge only renders when count > 0, so entities with no body
  yet (a bare scene, an unwritten event) don't show a misleading "0
  Wörter".
- Explicitly a snapshot, not a trend — no historical word count is
  stored, consistent with the scoping decision above.

**Verified live** against the mock data: "Heute" group header renders,
word counts appear next to chapters/characters/locations/scenes/concepts
with actual body content ("Kapitel · 8 Wörter", "Charaktere · 13
Wörter"), and entries with empty bodies (Bibliothek, Marktfest, Treffen,
Felix' Hinweis, Der Streit) correctly show no word-count suffix.
`tsc --noEmit`/`npm run build` clean.

## Manuscript snapshot stats on the Story page (2026-09-13)

Second piece of the statistics scoping above (item #2: live snapshot
stats). Added a "Manuskript" section
([StoryPage.tsx](../ui/src/components/StoryPage.tsx)) between Übersicht
and Zuletzt bearbeitet: total word count across the whole manuscript,
plus a stacked-bar + legend breakdown of scenes by progress status
(Neu/Entwurf/Geprüft/Fertig).

**Reused, not reinvented**: word count and "effective version" (the
selected scene-version, else the first one as a reading fallback) come
straight from `buildManuscript()`
([manuscriptChapter.ts](../ui/src/lib/manuscriptChapter.ts)) — the exact
same derivation ChaptersPage/ManuscriptView already use per-chapter,
just called once across ALL scenes instead of one chapter's. No new
word-counting logic.

**Bug found and fixed while verifying against mock data**: a scene with
a legacy/unrecognized status value (`"new"`, not one of the four
canonical keys) silently disappeared from both the bar and the legend
instead of falling back to "Neu" — confirmed against `mockBackend.ts`'s
3 fixture scenes (draft/reviewed/"new"), where only 2 of 3 showed up
before the fix. Cause: the first implementation used the *raw* status
string as the tally's map key; `STATUS_STAGES.map(...)` then never
looked up a key that isn't one of the four canonical ones, so that
scene's count was silently dropped rather than counted anywhere.
`statusMeta.ts`'s own `statusStage()` already exists specifically to
normalize exactly this case ("ein unbekannter/alter Wert... fällt auf
'Neu' zurück") — used here instead of the raw field, same pattern the
rest of the app already follows. Verified fixed: all 3 fixture scenes
now show up ("1 Neu · 1 Entwurf · 1 Geprüft"), matching the "3 Szenen"
overview count.

Pure current-state snapshot, no trend over time — consistent with the
statistics-idea scoping decision above. `tsc --noEmit`/`npm run build`
clean; verified live.

## Thousands separator for word counts (2026-09-13)

Small follow-up: displayed word counts (`wordCount()` results) had no
thousands separator, unreadable once a manuscript gets long. Added
`formatWordCount()` ([sceneVersion.ts](../ui/src/lib/sceneVersion.ts),
`n.toLocaleString("de-DE")`) and applied it at all five display sites —
StoryPage's manuscript stats and recently-changed list, ManuscriptSceneCard,
ManuscriptView, ChaptersPage. "12345" now reads "12.345". `tsc --noEmit`/
`npm run build` clean.

## Sidebar unification (Chat + Context-Rail) revisited, still parked (2026-09-13)

User asked to think about the Chat + Context-Rail unification again
(Problem C #8, previously discussed and parked 2026-09-11 — see that
entry above). Re-confirmed the duplication is unchanged in the current
code: `SidePanel.tsx`/`ChatPanel.tsx` still have independent
`DEFAULT_WIDTH`/`MIN_WIDTH`/`MAX_WIDTH`, separate localStorage keys, and
copy-pasted drag-resize logic; the rail side has grown since then
(Kontext/Pfad/Reihenfolge/Notizen/Inhalt tabs). Asked the open question
from before — does the user actually keep both panels open
simultaneously in practice, or is it one-or-the-other — but the
conversation moved to the Glossar topic (below) before that got
answered. **Still parked, no new decision.** Pick up by re-asking that
same question when revisited again.

## Glossar: a third reference-document role for minor entities (2026-09-14)

User's real problem, from actually writing: lots of minor one-off
characters (met once, at e.g. a gas station) either get lost in prose
text (can't find them again by name later) or get promoted to full
Character sheets anyway, cluttering the Characters list with entries
that will never be reused. Same pattern independently noticed for small
one-off concepts/invented terms — too small to feel worth a full Concept
entity, so they never get written down at all, and are then just as lost
as the unlogged minor characters.

**Recognized as one root cause wearing two costumes**, not two separate
problems: a long tail of low-effort, rarely-referenced entries that
pollute Character/Concept list browsing if given full entity treatment,
but need to be *findable* later when the writer forgets a name. Proposed
(and user agreed): one shared "Glossar" — name + short description
entries, grouped by rough category — rather than a ranking/importance
field on Characters (which doesn't fix the concepts side, and still
requires the full creation-friction the user was trying to avoid) and
rather than a separate ad-hoc feature per entity type.

**Two design forks resolved by the user, both narrowing scope
favorably**: (1) entries only need to be *findable* (read/search the
page), not individually referenceable-by-id or clickable-from-prose like
real Character/Concept entities — this ruled out a new lightweight
Entity type in favor of the cheapest option. (2) No "promote a glossary
line to a full entity" path needed for v1 (nice-to-have, explicitly
deferred, not designed). Category grouping (Personen/Begriffe/Orte, not
flat-alphabetical) WAS wanted for v1, with the explicit constraint that
it stay free text the user can rename/extend rather than a fixed,
code-enforced list.

**Implementation reuses an existing, already-proven pattern (this is now
its 3rd instance) instead of inventing anything new**: World-Lore and
Guidelines are already a single freeform markdown `Document` entity,
linked from the Story by role and edited in the same `MarkdownEditor`
everything else uses ([StoryPage.tsx](../ui/src/components/StoryPage.tsx),
[DocumentModal.tsx](../ui/src/components/DocumentModal.tsx)). Glossar is
a third role on that same mechanism — no new entity type, no new list
view, no new modal. Category grouping comes from markdown `##` headings
alone (`renderMarkdown` already renders headings distinctly) — literally
nothing in the code parses or depends on the heading text, satisfying
"stay open to extend" by construction, not by a rule that had to be
remembered.

**Changes**: `Story.glossary: Vec<String>` added alongside
`world_lore`/`guidelines` ([model.rs](../src/model.rs)).
`writer::create_document` ([writer.rs](../src/writer.rs)) accepts the new
role and seeds the body with `# {title}\n\n## Personen\n\n## Begriffe\n\n##
Orte\n` when `role == "glossary"` (plain `# {title}` for the other two,
unchanged). `create_story`'s default frontmatter template gets a matching
`glossary: []`. Frontend: `DocumentModal`'s role type and `ROLE_LABEL`
gain the third option; `StoryPage` adds a `glossaryDoc` lookup and a
third `DocSection` card (grid widened from 2 to 3 columns). Mock backend
mirrors all of it for browser verification.

**Verified**: new Rust test
`create_document_glossary_bekommt_kategorie_ueberschriften_und_wird_verknuepft`
(144 tests total, up from 143) confirms the seeded headings and the
`story.glossary` linkage. Live in the browser: created a Glossar
document, confirmed the pre-seeded three headings appear in both the
editor and the doc-card preview snippet, added a real entry ("Anna
'Anni' Vogt — Paul Kellers aktuelle Freundin...") under
"Personen", and confirmed it renders as a proper bullet under that
heading in Vorschau mode — separate from "Begriffe"/"Orte" below it (a
first attempt where the browser-automation keystroke didn't actually
insert a newline produced a visibly merged heading+entry line — a test
artifact, not a rendering bug, confirmed by retyping with an explicit
line break and getting the correct grouped output). `cargo test --lib`
144 passed, `cargo check --manifest-path src-tauri/Cargo.toml` clean,
`tsc --noEmit`/`npm run build` clean.

## Glossar gets its own nav view (2026-09-14)

Follow-up the day after the Glossar document feature shipped: the user
pointed out a real usage difference from World-Lore/Guidelines — those
are written once and rarely touched, but Glossar is meant to be a
*living* document, constantly gaining new minor characters/concepts as
the story grows. A card buried at the bottom of the Story page doesn't
fit that; asked for a plan for a dedicated view with its own nav entry.

Used formal plan mode for this one (EnterPlanMode/ExitPlanMode) given
the size of the change (new component, new nav entry, a parser). Two
scope questions asked and resolved before finalizing the plan: (1) v1
is **add-only** in the structured view — editing/deleting an existing
entry still goes through the raw editor, since corrections are rare and
additions are the frequent case this view is for; (2) the Story-page
card is **removed entirely** (single entry point) rather than kept
alongside the new view.

**Storage unchanged, no new backend command** — still the exact same
`Document` entity (`role: "glossary"`) from the previous session. The
new view is 100% frontend: parse the existing `## Category` structure,
render it structured, write back through the same `update_entity`
command `StoryPage.saveDocBody` already uses.

**New file** [glossary.ts](../ui/src/lib/glossary.ts) — mirrors the
existing split/join round-trip pattern already used for scene-versions
(`lib/sceneVersion.ts`). `parseGlossary` treats **any** `## Heading` as
a section (not hardcoded to the three pre-seeded ones — the whole point
was staying "open to extend"), and within a section recognizes
`- **Name** — Description` lines as structured entries; anything else
non-blank is preserved as opaque `{kind:"text"}` content, never dropped
— raw-edited content that doesn't fit the pattern survives a
structured-view save untouched. `serializeGlossary` reconstructs the
body with a blank line *between* sections but none between a heading
and its own items, matching what was confirmed to render correctly as
one cohesive list (see the previous entry's live test) rather than
several fragmented ones.

**New component** [GlossaryPage.tsx](../ui/src/components/GlossaryPage.tsx):
empty state with "Glossar anlegen" (moved here from StoryPage, reusing
the existing `DocumentModal`) when no doc exists yet; otherwise a search
box filtering entries by name/description across all sections (matching
sections collapse out of view, non-matching ones hide), each section
rendered with its entries sorted alphabetically **for display only**
(the underlying file order is never rewritten — new entries always
append at the end of their section, so raw-edit's own ordering is never
fought), and a small inline name+description quick-add row per section
— the actual friction-removal this whole feature exists for, no modal.
"Rohtext bearbeiten" opens the unchanged `MarkdownEditor` for anything
beyond adding (renaming, deleting, reordering, new categories).

**Nav wiring**: `Sidebar.tsx` gains a `Glossar` entry (view `"glossary"`,
`BookMarked` icon) after Konzepte; `App.tsx` routes `currentView ===
"glossary"` to the new page, spread with the same `entityViewProps` bag
other simple pages get. `StoryPage.tsx` loses the `glossaryDoc`
lookup/card/`createDocRole` branch entirely; the doc-card grid goes back
to `sm:grid-cols-2` for World-Lore/Guidelines only.

**Verified live** (mock backend): created the Glossar from the new
page's empty state, confirmed the pre-seeded Personen/Begriffe/Orte
sections render as groups. Quick-added two entries via the "+" button
(Anna "Anni" Vogt under Personen, Testbegriff under Begriffe) —
**note**: Enter-to-submit didn't fire via the browser-automation tool,
but confirmed via a side-by-side test that the *existing*, unrelated
`NewStoryModal` title field's identical `onKeyDown` pattern shows the
exact same non-firing behavior in this tool — a pre-existing automation
limitation with synthetic Enter keystrokes on plain inputs, not a bug in
the new code; click-to-submit worked correctly every time. Searched
"anni", confirmed only the matching entry/section stayed visible.
Added a brand-new `## Fraktionen` category with an entry via "Rohtext
bearbeiten", closed it, confirmed the new section appeared in the
structured view automatically with no code change needed — the generic
(not-hardcoded-to-three) parsing working as designed. Confirmed the
Story page no longer shows a Glossar card and World-Lore/Guidelines
still render correctly as a 2-column row. `cargo test --lib` 144 passed
(unaffected, frontend-only change), `tsc --noEmit`/`npm run build`
clean.

## Glossar entries become editable/deletable (2026-09-14)

Same-day follow-up: v1 had deliberately deferred editing/deleting
existing entries (raw-edit was the escape hatch). User asked to revisit,
correctly noting up front that backend-wise this is nothing new — same
`update_entity` document-body write quick-add already uses, just a
different mutation of the parsed sections before reserializing.

**Implementation** ([GlossaryPage.tsx](../ui/src/components/GlossaryPage.tsx)):
added `updateEntry`/`deleteEntry` alongside the existing `addEntry`, all
three following the identical shape (map/filter the parsed sections,
`serializeGlossary`, `update_entity`, `onReload`). Per-entry UI reuses
established app conventions instead of inventing new ones: hover-reveal
edit/delete icons (`opacity-0 group-hover:opacity-100`, same pattern as
the editor-tab close button in `Sidebar.tsx`), edit swaps the row for
the same two-input layout quick-add already uses (prefilled, Enter or a
checkmark to save, × to cancel), and delete reuses the shared
`ConfirmDeleteInline` component (`variant="text"`) already used by
Characters/Locations/Concepts/Chapters/EventModal/ScenesView instead of
building a fourth bespoke confirm UI.

Only one entry per section editable/delete-confirming at a time
(`editingIndex`/`confirmDeleteIndex` state on `GlossarySectionView`) —
matches the actual use case, keeps state trivial.

**Verified live**: added "Anna" / "Paul Kellers Freundin" via
quick-add, edited it in place to "Anna "Anni" Vogt" (hover →
pencil → prefilled inputs → checkmark), confirmed via "Rohtext
bearbeiten" that the underlying markdown line updated correctly in
place (`- **Anna "Anni" Vogt** - Paul Kellers Freundin`, same
position, rest of the document untouched). Then deleted it (hover →
trash → "Eintrag löschen? Ja, löschen / Abbrechen" → confirm) — entry
gone, section back to "Noch keine Einträge." `cargo test --lib` 144
passed (unaffected), `tsc --noEmit`/`npm run build` clean.

## Timeline-Dualismus: both parked restrictions lifted (2026-09-15)

Picked back up from the 2026-09-13 parked note above, triggered by a
real case: splitting a long event-owned scene ("Die Erste Reise",
`event: die-erste-reise`) into two files left the second half with
nowhere valid to point — its `timeline-after` targeted the *scene*,
which isn't a positioned timeline node once it belongs to an event
(only Events and event-less "standalone" scenes are). The edge was
silently dropped; the new scene fell to the end of the timeline with no
warning.

Root-caused precisely: `graph.rs::full_timeline` only treats Events and
event-less scenes-with-their-own-`timeline-after` as positioned nodes.
A `timeline-after` pointing at an event-owned scene, or an Event's own
`timeline-after` pointing at a scene, both silently no-op (`add()` in
`graph.rs` only checks the target id exists in the generic index, no
type restriction — so nothing crashes, the edge is just quietly never
built into the positioning graph). Confirmed via code, not guesswork,
that lifting both restrictions needs zero backend changes: the intra-
event chain sort (`full_timeline`'s step 1, already covered by
`full_timeline_sortiert_szenen_nach_eigener_kette`) and the mixed
event/standalone-scene Kahn sort (step 3) already handle every
combination correctly.

**Shipped, three frontend-only files:**
1. `ScenesView.tsx` (`SceneRelationFields`): lifted the force-disable of
   "Nach" when `event` is set. Both fields can now coexist. "Nach" is
   scoped by context instead of listing everything: with an `event`,
   only sibling scenes sharing that same event (ordering within the
   event's cluster); without one, events + *other event-less* scenes
   only — a scene already owned by some other event is deliberately
   excluded, since pointing at one is exactly the dead-edge trap above.
   `setEvent()` now clears `timeline-after` on ANY change (set, switch,
   or clear) — not just "set from empty" as before — since a prior
   value almost never survives a context change and a visibly-cleared
   field beats a silently-ignored stale one. Read-only display and
   click-through navigation now resolve/handle both event and scene
   targets (previously assumed "Nach" could only ever be an event).
2. `CreateSceneModal` (same file): identical scoping applied to its
   "Nach" dropdown at scene-creation time — it had the exact same
   unscoped-list bug (already possible to create a scene wired to a
   dead edge from birth, since `create_scene` already accepted both
   `after` and `event` together).
3. `EventModal.tsx`: `afterOptions` broadened from events-only to
   events + standalone scenes (same exclusion rule as above). Needed a
   companion fix in `TimelinePage.tsx` — it was passing the modal a
   pre-filtered `eventItems` (events-only) instead of the full `items`,
   which would have silently capped the dropdown at events regardless
   of the `EventModal.tsx` fix.

**Known, deliberately-not-solved edge case**: no cascading repair. If
scene B chains after scene A and A's `event` later changes, B's
`timeline-after: A` isn't auto-repointed — it just stops counting,
same as any other stale reference elsewhere in the app (the existing
red-chip/orphan pattern is the general answer, not something rebuilt
here). Separately, `writer.rs`'s auto-repoint-on-insert helpers
(`find_successor`/`find_scene_successor`/`would_create_cycle`/
`find_chain_end`) are still type-scoped (events only look for event
successors, scenes only for scene successors) — inserting a *new*
event right before an already-existing successor *scene* (or vice
versa) won't auto-repoint that successor. Pre-existing, symmetric, not
touched — would need its own design pass on what "chain end" means
across mixed types.

**Bonus find while verifying in-browser**: `mockBackend.ts`'s
`fullTimeline()` was a stale/incomplete port — it never implemented the
standalone-scene category at all (any event-less scene went straight to
the unassigned bucket regardless of its own `timeline-after`) and
sorted scenes-under-one-event alphabetically instead of by their own
chain. It also read scenes' predecessor field as `timeline_after`
(underscore) when scenes actually carry it as `"timeline-after"` (wire
key, hyphen) — events use the underscore internally, scenes don't, and
several read sites (`fullTimeline`, `buildGraphEdges`'s scene case) had
silently been reading `undefined`. Rewrote `fullTimeline()` as a proper
port (intra-event chain sort + standalone-node Kahn sort, mirroring
`graph.rs` exactly) and fixed the one-line `buildGraphEdges` bug in the
same pass. Not fixed: `delete_scene`'s mock repoint logic has the same
key-mismatch bug — noticed, left alone (out of scope, no verification
depended on it).

**Verified live** (mock, after the above fixes): gave "Felix' Hinweis"
(a scene chained after event-owned "Treffen in der Hafenbar" via
`timeline-after: scene-104`, previously silently dropped and shown as
"unzugeordnet") the same `event` as its predecessor — it immediately
clustered correctly under that event's card, in chain order. Confirmed
"Der Streit" (a standalone scene) now appears as a selectable "Nach"
target when editing an unrelated Event. `cargo test` 144 passed
(untouched), `tsc --noEmit`/`npm run build` clean on both passes.

## Timeline-Dualismus: cross-type auto-repoint fix + real-story fork (2026-09-15)

Two follow-ups from the fix above, found the same day by actually using
it on the real story.

**#1 — "Nach" dropdown had no type indicator.** `EntityPickerField`
(ScenesView's "Nach" field) had no icon support at all, unlike
`Dropdown` (EventModal/CreateSceneModal), so the newly-mixed
event+scene list there was pure text — no way to tell which was which.
Added an optional `icon` to `PickerOption`, rendered in the closed
value, the read-only display, and each option row; wired up with the
same amber-CalendarClock/sky-BookOpen convention already used
elsewhere.

**#2 — a real fork, found on the user's actual story.** Scene "Besuch im Rathaus" was given `timeline-after: event-der-naechste-tag`
— but the event "Ben zieht um" *already* had that same
predecessor. Two nodes claiming one predecessor is a `Fork`
(`graph.rs::validate_timeline` already detects and names this — real,
not the mock's static stand-in). Root-caused by inspecting the real
story directly (a throwaway `examples/inspect_timeline.rs` calling
`full_timeline()`/`validate_timeline()` against the actual vault, same
technique as the 2026-09-13 id-collision investigation): the scene's
own predecessor was fine, but nothing ever displaced "Ben zieht um" from also claiming it, because `create_scene`'s auto-repoint
(`find_scene_successor`) only ever searched *scenes* for a successor to
displace — never events. The mirror gap exists in `create_event`
(`find_successor`, events-only) and `delete_scene` (only rewrote a
`Scene` successor inline, never an `Event`). This is exactly the "still
type-scoped" caveat flagged as known-but-unsolved in the fix above,
just hit for real, sooner than expected — the very "Nach" dropdown
widening that shipped that day made it possible to reach in the first
place (an event's predecessor becoming a scene, or a scene's a
different event's dead-end, was never reachable before).

**Fixed in `writer.rs`:** merged `find_successor`/`find_scene_successor`
into one `find_timeline_successor` that checks both `Entity::Event` and
`Entity::Scene`, and merged `set_timeline_after`/`set_scene_timeline_after`
into the one (they were already byte-identical text-editing logic, kept
as two copies "to make the scene chain feel separate" — a distinction
that stopped being true once events and scenes started sharing one
chain). Updated `create_event`, `update_event`, `delete_event`,
`create_scene`, and `repoint_scene_timeline` to the unified helper.
`delete_scene`'s inline successor-rewrite got a second match arm for
`Entity::Event` alongside its existing `Entity::Scene` one. Also
generalized `would_create_cycle` to walk Scene edges too (Event-only
before) — defensive, since a cycle could now loop through a scene, but
left untested: its only call site (`create_event`) checks a *brand-new*
id against the existing graph, which by construction can't already be
reachable, so there's no way to exercise it through the public API
today. Not a regression — same close-to-untestable shape it had before
(no test existed at all previously).

New tests: `create_scene_haengt_bisherigen_event_nachfolger_um` and its
mirror `create_event_haengt_bisherigen_scene_nachfolger_um` reproduce
the exact fork shape and assert the old same-type successor gets
displaced onto the new node; `delete_scene_haengt_event_nachfolger_um`
covers the delete-side mirror gap. 147 Rust tests passing (144 + 3
new), `cargo check` clean on both `src-tauri` and the CLI bin.

**Fixed the user's real file too** (`Events/event-ben-zieht-um.md`,
`timeline-after` → the scene) — but *only* as a raw text edit, not
through the Event editor: editing an event's predecessor through the UI
unconditionally treats it as "this event is relocating," and
repoints whatever currently succeeds it back onto its *old* predecessor
(`update_event`'s step 1) — reasonable for an actual move, wrong for
"a new node is being spliced in front of me, my own successor should be
untouched." The user tried exactly that fix through the UI first; it
reshuffled a different, previously-uninvolved event instead. **This
second issue is NOT fixed by the above** — it's a distinct problem (an
overeager unconditional side effect on *any* predecessor edit, not a
type-scoping gap) and remains open. Low risk now that new forks are
much harder to create in the first place, but resolving an
already-existing fork by hand through the Event editor is still not
safe — needs a raw edit, or a future "insert before, don't touch my
successor" affordance distinct from "move me."

Also surfaced while re-verifying against the real story:
`validate_timeline()` found 23 pre-existing `IneffectivePredecessor`
issues elsewhere in it (scenes pointing at a scene owned by a
*different* event) — not forks, not caused by anything here, just
latent backlog the Timeline page's amber banner already has visibility
into. Not touched.

## Timeline-Dualismus: the "relocation vs. insertion" fix (2026-09-15)

The second, previously-flagged-open issue: `update_event`'s repoint
step 1 unconditionally treated any predecessor change as "this event is
relocating away," repointing whatever currently succeeds it back onto
its *old* predecessor. That's the right thing to do for a genuine move,
but wrong for what the user was actually doing — resolving a fork by
picking one of two claimants as the real predecessor, which doesn't
vacate any position at all. `repoint_scene_timeline` has the exact same
shape on the scene side.

**The fix**: distinguish the two cases with one heuristic — if the
*new* predecessor already has, as its *own* predecessor, the same node
I'm currently pointing at (`entity_timeline_after(new_after) ==
old_after`), then a node has simply inserted itself directly in front
of me; my own successor shouldn't move, because I never left my spot in
the chain. Only run step 1 (repoint my old successor) when that's not
the case — a real relocation to somewhere unrelated. Added
`entity_timeline_after()` (type-agnostic own-predecessor lookup, Event
or Scene) to `writer.rs` and gated `update_event`'s and
`repoint_scene_timeline`'s step 1 on `!is_insertion`.

Deliberately a narrow signal, not a general "did the user mean to
move or insert" heuristic (that's genuinely ambiguous with a plain
predecessor field and no other data) — it only fires for the specific,
well-defined shape this bug actually has: the new predecessor is
*already sitting exactly where I used to be*. Two unrelated nodes that
happen to both have no predecessor (both chain-starts) would trigger
it too, on the empty-string case, but the fallback there (successor
stays pointed at me, moves where I moved) isn't a data-destroying
outcome — it's the same "follows by ID reference unless explicitly
repointed" behavior already implicit everywhere else in this model.

New tests: `update_event_bei_einfuegung_laesst_alten_nachfolger_unangetastet`
and its scene-side mirror `repoint_scene_bei_einfuegung_laesst_alten_nachfolger_unangetastet`
reproduce the exact real-world fork-resolution shape (hand-write a
second entity claiming the same predecessor, since `create_event`/
`create_scene`'s own auto-repoint — fixed earlier the same day — would
otherwise prevent the fork from forming in the first place) and assert
the true successor stays where it was. 149 Rust tests passing (147 + 2
new), `cargo check` clean on `src-tauri` and the CLI bin.

Not touched: `repoint_chapter_timeline` likely has the identical
"unconditional step 1" shape, but chapters are a single-type chain with
no fork-via-cross-type-linking risk, and it wasn't part of what broke
here — left alone unless it comes up for real.

## Timeline-Dualismus: the actual rendering bug, found last (2026-09-15)

After both backend fixes above, the user rebuilt, restarted, and still
saw the same symptom: the real scene rendered at the very bottom,
grouped with the truly-unassigned scenes. Re-verified the backend
directly against the real files again (same throwaway
`examples/inspect_timeline.rs` approach) — `full_timeline()` had it
correctly positioned, 5th of 37 items, no issues. So the backend was
never the (whole) problem.

Found it in `TimelinePage.tsx`: `visibleNodes` (the array actually
rendered on the axis) was built from two **separate, sequential**
loops — one over `eventItems` (all events), then one over
`standaloneItems` (all standalone scenes) appended after. That
structurally puts every standalone scene after every event, full stop,
regardless of where `full_timeline()` — which already returns one
correctly interleaved array — actually placed it. The backend fixes
earlier the same day fixed real, separate bugs (forks from type-scoped
auto-repoint, an overeager relocate-assumption on manual fixes) and
were worth doing regardless, but neither could have fixed *this*
symptom — the rendering code was discarding the correct order before
either of them mattered.

This is likely the real explanation for the *original* report days
ago ("events first, scenes behind, always") — the fork/dangling-edge
bugs were real and worth fixing, but even a perfectly-computed,
fork-free `full_timeline()` result would still have rendered wrong
through this loop structure.

**Fix**: build `visibleNodes` with a single pass over `items` (the
`full_timeline()` order) instead, dispatching on `item.type` per
iteration but preserving position. Same per-type filter logic as
before (importance/category for events, location/character for both),
just no longer restructuring the order. `eventItems`/`standaloneItems`
stay as they were for the other things that use them (category list,
location/character filter chips) — only the node-list construction
changed.

**Verified live** (mock): gave a standalone scene `timeline-after:
marktfest` (the first of two events) — it now renders between the two
events instead of after both. `tsc --noEmit`/`npm run build` clean.

## New entity doesn't auto-select after creation (2026-09-15)

Characters/Locations/Concepts/Chapters (via `EntityModal`/
`CreateChapterModal`) never selected the entity they just created —
`onSaved` took no id, so the callers could only close the modal and
reload, leaving whatever was previously selected in place (or falling
back to the first item). Scenes already did this right
(`ScenesView.createScene` calls `setSelectedId(sceneId)`) — that was
the reference pattern.

**Fix**: `EntityModal.onSaved` and `CreateChapterModal.onSaved` now take
`(id: string)`, passing back `finalId` after a successful
`create_entity`/`create_chapter` call. All four pages call
`select(id)` (from `useEntityCrud`) alongside the existing close+reload
in their `onSaved` handlers. Verified live: creating a character jumps
straight to it, selected and showing its detail panel, no more
search-and-click required.

## New scene auto-gets a first version (2026-09-15)

A scene with no version was always a required, immediate second step
(create scene, then manually "Weitere Version anlegen"). Fixed by
having `ScenesView.createScene` call `create_scene_version` (id "v1",
empty label, status "draft") right after `create_scene` succeeds.

First attempt also explicitly set `selected-version: "v1"` via a
reconstructed entity + `update_entity` call, to make the new version
the canonical one. Dropped that — found the existing comment at
`sceneVersions.length !== 1` in the same file: the app already treats
"exactly one version, none explicitly selected" as the designed-for
common case (~90% of real scenes per that comment), falling back to it
everywhere (`effectiveVersion`) without needing the field set. Setting
it explicitly would have added a fragile reconstruction of the just-
written entity shape for a difference nothing actually displays.
Simpler version verified identically live: new scene shows "1 Version"
and its version editor immediately, no manual second step, no extra
round-trip.

## Manuscript view: first scene always re-expands (2026-09-15)

Regression against the design from the original ManuscriptView note
above (2026-09-13): first scene was meant to auto-expand only on the
very first-ever open, then persist whatever the user leaves it as via
`manuscriptExpandedScenesRef`. User reported it re-expanding every time
instead — correctly recalling that a different behavior had been
planned.

Root cause in `ManuscriptView.tsx`: the "has this ever been touched"
check was `expandedScenesRef.current.size > 0`. An empty `Set` is
*also* the fully legitimate, deliberately-reached state "user collapsed
everything" — indistinguishable from "never touched" by size alone. Any
session where the user's net expand/collapse actions landed back at
zero (e.g. immediately collapsing the auto-expanded first scene, the
single most likely first action to take) got the first-scene seed
re-applied on every subsequent open, looking like "always expanded."

**Fix**: `manuscriptExpandedScenesRef` (`App.tsx`) changed from
`useRef<Set<string>>(new Set())` to `useRef<Set<string> | null>(null)`
— `null` now means "never touched" (unambiguous), any real `Set`
(including an empty one) means "respect exactly this." `ManuscriptView`
checks `!== null` instead of `.size > 0`.

**Verified live**: fresh mount seeds the first scene expanded as
before; collapsing it, then navigating away (Characters) and back to
Manuscript, now correctly leaves everything collapsed instead of
re-expanding the first scene. `tsc --noEmit`/`npm run build` clean.

## Manuscript scene header: whole row toggles, not just the chevron (2026-09-15)

User found the collapse/expand chevron too small a target but wasn't
sure whether making the whole header row clickable would clash with
established patterns. It doesn't — the Timeline event card already
does exactly this (whole card clickable, hover icons override via
`e.stopPropagation()`, `role="button"`/`tabIndex`/`onKeyDown` for
keyboard access) — same recipe reused here.

`ManuscriptSceneCard.tsx` (`readingMode` branch only — this is
ManuscriptView-specific, ChaptersPage's card is untouched): the header
row div now carries `role="button"`, `tabIndex={0}`, `onClick`/
`onKeyDown` (Enter/Space) calling `onToggleCollapsed`. The chevron lost
its own `<button>` (redundant once the row itself toggles) and is now
a plain decorative `<span>`. Focus chip and title buttons each stop
propagation in their own `onClick` to keep navigating instead of
toggling; the right-side icon cluster (edit icon + three-dot menu, incl.
its dropdown) gets one `stopPropagation` on its wrapping div rather than
on each of the four dropdown actions individually.

**Verified live**: clicking empty space anywhere in a collapsed scene's
header row expands it; clicking the scene title still navigates to
ScenesView; clicking the focus chip still navigates to the character.
`tsc --noEmit`/`npm run build` clean.

## Same clickable-header fix, extended to ChaptersPage's card (2026-09-15)

Follow-up ask: apply the same whole-row-toggle to `ManuscriptSceneCard`'s
other branch (the bordered card ChaptersPage uses, not just
ManuscriptView's `readingMode`). Same recipe: the header row gets
`role="button"`/`tabIndex`/`onKeyDown`/`onClick` for toggling; the
chevron drops its own `<button>` (now a plain `<span>`, redundant once
the row itself toggles); focus chip, title, and the edit-icon button
each stop propagation. This card has a real background
(`bg-surface-1/60`), so — unlike the borderless readingMode row, which
only got a text-color hover — it also gets `hover:bg-surface-2/60` for
a visible affordance, matching the `surface-1 → surface-2` hover step
used elsewhere in the app.

**Verified live** (ChaptersPage): clicking empty header space collapses/
expands the card; clicking the scene title still navigates to
ScenesView; clicking the focus chip still navigates to the character.
`tsc --noEmit`/`npm run build` clean.

## Glossary entry promotion, v1 (2026-09-15)

The "promote" path explicitly deferred out of the original Glossar v1
scoping ("nice but not needed for v1") — built now. Sketched first
(type picker default from section heading, id/prefix conventions,
create→set-body→remove-from-glossary→jump-to-entity flow, reuse plan),
then implemented as sketched with one simplification found along the
way.

**[GlossaryPage.tsx](../ui/src/components/GlossaryPage.tsx)**:
- New `PROMOTE_TARGETS` map (character/location/concept → label +
  id-prefix + nav view), matching the exact prefixes
  Characters/Locations/ConceptsPage already pass to `EntityModal`
  ("char"/"loc"/"concept"). `defaultPromoteType(heading)` is a loose
  substring heuristic ("person"/"ort"/else-concept) — just a
  pre-selection, never enforced, since category headings are freeform.
- New hover-reveal `ArrowUpRight` icon per entry (only for
  `{kind: "entry"}` rows — opaque freeform text lines have no name to
  promote from) opens `PromoteEntryModal`.
- New `PromoteEntryModal`: NOT a rework of `EntityModal` (that one's
  `type`/`prefix` are fixed per caller; here the user picks among all
  three). Type picker via `EntityPickerField` fed a static 3-option
  list — first non-entity-list reuse of that component, and it worked
  unmodified. Id follows title the same way every other create-modal in
  this app already does (`slugify`, live-editable after, overwritten
  again on the next title edit) — kept as a *raw*, unprefixed id in
  state, with the prefix appended fresh from the currently-selected
  type on every render, so switching type never bakes in a stale
  prefix. Duplicate-id check against **all** entities regardless of
  type, not just the target type's list (the id-collision bug from
  2026-09-13 is exactly why that check can't be scoped narrower).
  Description becomes the new entity's body verbatim.
- `promoteEntry()`: `create_entity` → `update_entity` (sets the body,
  since `create_entity` always seeds just `# {title}`) → removes the
  entry from the glossary via the exact same section-mutation shape
  `deleteEntry` already uses → `onNavigateToEntity` to jump straight to
  the new entity, reusing last week's auto-select-on-create fix instead
  of leaving the user to go find it.
- Added `onNavigateToEntity` to `Props` — was already being passed in
  from `App.tsx`'s `{...entityViewProps}` spread (TSX spread bypasses
  excess-property checks) but silently unused until now.

**Verified live** (mock): added a glossary entry under "Personen",
promoted it — type defaulted to "Charakter", id previewed as
"char-anna", submit landed directly on the new Character page with
the description as its body, and the glossary entry was gone on
return. Added a second entry under "Begriffe" (defaulted to "Konzept"
as expected), confirmed the type picker's other options render and
switch correctly, then set its id to "anna" with type switched to
"Charakter" — correctly resolves to the same "char-anna" as the
just-promoted one and surfaces "ID existiert bereits.", disabling
submit. `tsc --noEmit`/`npm run build` clean.

## Sidebar unification (Chat + Context-Rail) shipped (2026-09-15)

Picked back up the item parked twice (2026-09-11, re-raised 2026-09-13 — see
those entries above) waiting on one question: does the user actually keep
both panels open at once, or one-at-a-time? Asked directly this time —
answer: **depends on screen/context** (both together on a bigger screen, one
at a time on a laptop). That answer ruled out the plain "single tab strip"
merge (would have cost the simultaneous-view case) in favor of the other
option the notes had already sketched: one resizable/collapsible panel,
Context Rail on top, Chat pinned below.

**Shipped as designed**, three nested levels of hide, each reusing a pattern
that already existed elsewhere in the app rather than inventing new
interaction language: (1) mount/unmount for the whole panel — unchanged
`sidePanelOpen`/`sweb.sidePanelOpen`, same default-open semantics `railOpen`
already had; (2) one 44px width-collapse sliver for the whole panel,
replacing the two the separate panels used to have each; (3) independent
per-section height-collapse (Rail default expanded, Chat default collapsed —
matching each section's old default), with a drag-handle between them when
both are expanded (same drag-to-resize/double-click-reset gesture the width
handles already used, just rotated to `row-resize`).

**Files**: `ChatPanel.tsx` lost its own outer `<aside>`/width state/resize
handler/collapsed-44px branch entirely — every session/streaming/message
mechanic inside it is untouched, it now just takes `collapsed`/
`onToggleCollapsed` props and renders a plain flex column sized by its
parent. `SidePanel.tsx` became the merged container: keeps the existing tab-
bar rendering (`useSidePanelTabs`, unchanged) as the Rail section, adds the
Rail/Chat height-split state + drag handle, and renders `<ChatPanel>` as the
second section. `App.tsx` replaced the old `railOpen`/`chatOpen` pair with
four booleans (`sidePanelOpen`, `sidePanelCollapsed`, `railSectionCollapsed`,
`chatSectionCollapsed`), all through one small `usePersistedBoolean` helper
following the exact pattern `railOpen` used before (avoids four copies of the
same boilerplate). The header's two buttons ("Seitenleiste"/"Chat") became
reveal-or-collapse toggles for their section instead of whole-panel open/
close — active-state styling now reads `sidePanelOpen && !sidePanelCollapsed
&& !<section>Collapsed`, an honest readout of whether that section is
actually on screen (the old plain booleans couldn't distinguish "open" from
"open but width-collapsed to a sliver").

**Deliberate behavior change, flagged rather than silent:** Chat's collapsed/
expanded state is now persisted across sessions (`sweb.sidePanelChatCollapsed`)
instead of always starting closed each session (`chatOpen` never persisted
before) — consistent with how Rail's state already persisted, and arguably
nicer (Chat reopens where you left it). No localStorage migration for the
four old keys (`sweb.contextRailWidth`/`contextRailCollapsed`/
`chatPanelWidth`/`chatPanelCollapsed`) — left inert, same "no forced
migration" call already made for Storylines' leftover frontmatter. Merged
width range: MIN 260/MAX 640/DEFAULT 320 (Chat's old MAX, since messages need
the room).

**Verified live** (real Tauri dev server, not just mock): both sections open
simultaneously with the new drag-divider, width/height/collapse state
survives a reload; collapsing Rail only hands Chat the full column height and
vice versa; the 44px whole-panel collapse shows both section icons + close,
restores prior section states on expand; header button active-styling
tracks the real on-screen state correctly in every combination; an existing
Rail tab consumer (`EditorView`'s Kontext/Pfad tabs on a scene-version)
still renders and switches correctly with Chat visible alongside it; resized
to tablet width and confirmed collapsing Rail still hands Chat the full
column there too. `tsc --noEmit`/`npm run build` clean, no console errors.

**Update (2026-09-15) — three-level toggle model simplified to one, after
real usage surfaced it was confusing.** User tried it, confirmed the
stacked-panel direction itself is worth keeping for now, but flagged concrete
chrome problems with the three-level hide (mount/unmount × 44px width-collapse
× per-section height-collapse): the header buttons could never actually
close the panel (only reveal-or-toggle a section — the "it never collapses
or closes the sidebar" complaint); the width-collapse chevron's rotation was
actually a bug, not just confusing — `ChevronUp` rotated +90° and
`ChevronDown` rotated −90° both render pointing right, so expand and collapse
looked identical; the panel's close (X) sat at the bottom of the 44px sliver
but the top of the expanded view; Chat's own collapse toggle was on the left
when collapsed but the right when expanded; the two section headers had
different padding/height; the collapsed-sliver's Rail/Chat icons were pure
decoration, not clickable; and with no background distinction between
sections, it was hard to tell where Rail ended and Chat began.

**Fix: dropped the middle level (44px width-collapse) entirely**, leaving
just two independent, persisted per-section visibility booleans
(`railVisible`/`chatVisible` in `App.tsx`, `sweb.sidePanelRailVisible`/
`sweb.sidePanelChatVisible` — new keys, the four-key set from the version
above left inert same as always). Each section is now either mounted or not,
exactly like the two panels before the merge — `SidePanel` renders `null`
when both are off, so closing both really does reclaim the full width with
no extra step. The header buttons are pure, predictable per-section toggles
again (`onClick={toggleRailVisible}`, no reveal-vs-collapse branching), and
active-styling is just the boolean directly.

Each section now has exactly one "×" (not a chevron) in the same corner
(top-right of its own header), same meaning in both sections: hide this
section — reachable both there and via the matching header button. Rail's
and Chat's headers were made pixel-identical (`px-3 py-2`, same icon size,
same `bg-surface-1/60` tint) specifically so the tinted bars make the
Rail/Chat boundary obvious without having to notice the resize handle
between them; the handle itself also got a resting-state `bg-line` instead
of fully transparent-until-hover, so it's visible without hovering.
`ChatPanel.tsx` lost its `collapsed`/`onToggleCollapsed` props entirely
(reverted to the pre-merge shape: rendered fully or not mounted at all, no
in-between state) — `onHide` replaces them, called from its header's `×`.

**Verified live**: header buttons toggle their section on/off predictably
in every combination, including both off (panel fully gone, full width
back — the exact behavior that was missing before); both sections' `×`
buttons hide only their own section; Rail's tab content (`Notizen` on
`ScenesView`, `Kontext`/`Pfad` on a scene-version in `EditorView`) still
renders correctly under the new header. `tsc --noEmit`/`npm run build`
clean.

## Sidebar unification: dropped the stacked layout for a single tabbed column (2026-09-15)

Third revision of the same feature, same day. User tried the stacked
Rail-on-top/Chat-pinned-below design (previous two entries above) for real,
confirmed the direction itself was worth keeping for the moment, then came
back with a clear verdict on the stacked layout specifically: on a small
screen, two half-height panels is just too little space to work in. Proposed
instead exactly the option this whole thread had originally set aside for
costing the simultaneous-view case — one column, one tab visible at a time,
Chat as just another tab alongside whatever the active view publishes. Given
they'd now tried the alternative and picked this deliberately (not guessing
at the tradeoff anymore), this is the settled direction, not another
tentative pass.

**What changed.** `SidePanel.tsx` no longer stacks two sections — it builds
one flat tab list: whatever `usePublishSidePanelTabs` tabs the active view
contributed, with a `chatTab` (rendering `<ChatPanel>`) always appended
after them. Only one tab's content renders at a time, exactly the pre-merge
`SidePanel` mechanism, with Chat now just one more entry instead of a
separate hard-coded panel. Ordering (view tabs first, Chat last) means a
view with its own tabs (EditorView's Kontext/Pfad, CharactersPage's
Szenen/Beziehungen/Pfad, ChaptersPage's Reihenfolge, ScenesView's Notizen)
still defaults to showing that, with Chat one click away; a view with
nothing to contribute (Story, Timeline, Graph, Manuskript, …) shows Chat
directly, since it's the only tab. Selecting "Chat" while browsing sticks
across view navigation (its tab id is always present, unlike view-specific
ids), matching how the old separate Chat panel could stay open across
navigation.

**Also dropped the width-collapse-to-44px-sliver layer** that both prior
stacked-layout passes had — with a single always-there tab bar and one
plain open/close boolean, that extra layer wasn't solving a problem this
version still has. `App.tsx` is back to one persisted boolean
(`sidePanelOpen`, reusing the original `sweb.sidePanelOpen` key/default —
full circle from where this thread started), and the header lost its
dedicated "Chat" button entirely: Chat is no longer special enough in the
header to warrant its own icon now that it's just a tab, reachable from
the panel's own tab bar like everything else. One "×" at the end of the
tab bar (not per-section, since there's only one section now) closes the
whole panel.

`ChatPanel.tsx` lost the `onHide`/tab-adjacent chrome from the previous
pass — it's back to close to its pre-merge shape (own header, no outer
aside/width/visibility props at all), since visibility is now purely "is
the chat tab selected," decided entirely by `SidePanel`.

**Verified live**: Story page (no published tabs) shows Chat directly under
a plain label; a scene-version in `EditorView` shows a three-tab bar
(Kontext/Pfad/Chat), switching between all three works and each keeps its
own state; the single "×" closes the whole panel and the single header
button reopens it on whichever tab was last active. `tsc --noEmit`/
`npm run build` clean.

## Glossary overview tile (2026-09-15)

Story page's "Übersicht" tile row (`StoryPage.tsx`) had a tile per
entity type plus Graph, but no tile for Glossar even though it got its
own nav view weeks ago — an oversight from before that view existed.

- Glossar isn't an entity type (it's a `Document`, same as
  World-Lore/Guidelines), so its count can't come from the existing
  `overview[type]` map every other tile uses. Added a small parallel
  computation: find the glossary doc the same way `GlossaryPage.tsx`
  does (`story.glossary?.[0]` → matching `Document`), then
  `parseGlossary` its body and count `{kind: "entry"}` items across all
  sections (opaque freeform text lines don't count — they're not
  entries). Defaults to 0 with no doc yet, same as any other
  freshly-created story would show for e.g. Charaktere.
- `OVERVIEW_LINKS` entries with `type: null` (only Graph before this)
  showed a fixed `subtitle` instead of a count. Glossar needed a count
  but isn't type-based, so the render's count resolution grew one more
  branch (`view === "glossary" ? glossaryCount : null`) rather than
  restructuring the whole tile-config shape for what's still a single
  exception.
- Reused the existing `Globe` icon (already Glossar's icon in
  `Sidebar.tsx`) so the tile matches the nav entry it links to.

**Verified live** (mock): fresh story showed a Glossar tile at 0
alongside the other tiles, clicking it navigated to the Glossar view
(same as every other tile). Created the glossary doc, quick-added one
entry under "Personen", returned to Story — tile updated to 1 without
a manual reload. `tsc --noEmit`/`npm run build` clean.

## Typing lag from the Git status check; checkpoints still hash every file (2026-11-20)

Typing in Schreiben became slow and laggy. Cause: the sidebar's
`CommitButton` re-checks `git_has_changes` whenever the story reloads, which
happens on every save while typing. The check ran as a synchronous Tauri
command on the UI thread and read and hashed every file in the story,
images included, which takes seconds in debug builds.

Fixed:
- All Git commands are `#[tauri::command(async)]`, so neither hashing nor
  waiting for `git_lock` blocks the UI.
- `versioning::StatusCache` keeps blob hashes per file, keyed by size,
  mtime and (on Unix) inode/ctime. Only changed files are hashed again. The
  dirty flag itself is never cached: the worktree tree is compared with HEAD
  on every call, so commits, reverted edits and deletions stay visible.
  Entries are pruned per story, so switching stories keeps the other
  story's hashes.
- `CommitButton` runs at most one check at a time plus one trailing check,
  ignores results for a story that is no longer open, and hides the status
  on a story switch until the new check is done.

**Still open:** `commit_snapshot` → `worktree_tree` (chat checkpoints,
manual commits, the safety checkpoint before split/delete) still reads and
hashes every file. Since it no longer runs on the UI thread, typing is not
affected, but large stories with many images make checkpoints slow and hold
`git_lock` longer, so the status check waits behind them. Idea: pass the
`StatusCache` into the commit path and skip reading and writing a file
whose cached blob id already exists in the object database. Needs tests for
the write path (new file, changed file, file reverted to an older blob).
Worth doing once checkpoints feel slow in real use.

The open part is resolved in [Checkpoints reuse the status cache](#checkpoints-reuse-the-status-cache-2026-11-25).

## Checkpoints reuse the status cache (2026-11-25)

The open item from 2026-11-20. Measured first on a copy of the real story
(263 files, 31 images, about 50 MB): every checkpoint took about 120–160 ms
in a release build and 1.6–1.7 s in a debug build, even when nothing had
changed, which is the usual case for the checkpoint before a chat turn. The
warm status check took 2–6 ms for the same story.

Built:
- `versioning::commit_snapshot_cached` builds the tree through the
  `StatusCache`. A file whose stamp (size, mtime, inode/ctime) is unchanged
  is not read again, as long as its blob is already in the object database.
  The status check only computes hashes, so a cache hit alone does not mean
  the content is stored; a missing blob is read and written. When a file is
  read, the id of the bytes actually written is used, never a hash
  remembered from before.
- Like Git's "racy git" rule, a file modified less than two seconds ago is
  always hashed again, so a second change within the same timestamp tick
  (coarse timestamps on FAT or network drives) cannot slip through.
- `git_checkpoint` (before and after chat turns) uses it, taking
  `git_lock` first and then the cache, the same order as everywhere else.
  The manual checkpoint (`commit_manual`, "Sichern") still reads every file
  on purpose: if the cache were ever wrong, the next deliberate checkpoint
  would be complete again.
- Tests for the write path: unchanged files are not read, only the edited
  one; a blob the status check only hashed gets written; deletions; a file
  reverted to content whose blob already exists; freshly modified files are
  read every time until they settle. The existing cache tests now age their
  files explicitly.

Result on the same copy: a checkpoint without changes takes 4–5 ms (release)
and 11 ms (debug), with one edited file 7–10 ms and 16–19 ms.

The first checkpoint after starting the app still reads everything when the
status check has not filled the cache yet. On Windows the stamp has no
inode/ctime; if the project goes public, the cache could be turned off for
checkpoints there.
