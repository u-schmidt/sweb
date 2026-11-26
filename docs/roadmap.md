# Roadmap

Where Sweb could go next. This is a working list, not a promise: items are collected and grouped, but **not prioritized yet**. Background for some items is in [ideas.md](ideas.md) and [devlog.md](devlog.md).

Status words: **idea** (nothing decided), **open question** (needs a decision first), **started** (parts exist), **sketched** (tried as a mock-up, not built), **built** (done, with date), **decided** (a direction is chosen), **deferred** (consciously put off), **removed**.

## Dependencies at a glance

- **A is the foundation.** Export (F) and the chapter view (E) need a reliable order of scenes. As long as planning and order are unclear, they stand on shaky ground.
- **D and E mostly extend or tidy up what already exists.** Likely a lot of value for moderate effort.

## A. Planning and structure

| Item | Status | Notes |
|---|---|---|
| Planning view | sketched | Three sketches tried (list board, free pinboard, lanes with height = time); none fit. Latest attempt: a plain text outline with phases → strands → scenes, waiting for feedback. |
| Timeline model | open question | The `timeline-after` chain is heavy and breaks easily. Direction: events become the planning unit, scenes hang on their event, order lives in one central list. |
| Chapters vs. timeline | idea | Creating a scene in a chapter gives no hint where it lands in the timeline. Ideas: a "Nach" picker in the context card; a new scene takes the event of the previous one. |
| Relationship net | open question | Direction: a lookup view for people, not a graph of the whole story. Select a person (e.g. Leon) and see them in the centre with photo and a few facts; around them, everyone they have a relationship to, each with photo (or a default icon), name and the relation ("Mentor", "Onkel", "Verbündeter"). Characters and glossary people look different (colour or size). From there you can navigate on to any neighbour. Creating is part of the view: a "new relationship" button offers picking an existing person or creating a new one in place, including a glossary person (e.g. a school friend, linked as "Schulfreund" in one step). Relation words should be selectable (family terms like Mutter, Schwester, Onkel) and still allow free text. Today the relationship list only knows characters, and the glossary can't be linked from it. Open: do we need the reverse label at all ("Onkel" for Leon, "Neffe" for Emil)? Not decided. The field already exists (`reverse_label`); the cost is the two-field form and keeping both sides consistent. Candidate: fixed pairs for family and mentoring words (Onkel ↔ Neffe/Nichte, Mentor ↔ Schüler), auto-filled and editable, free text as fallback, symmetric relations leave it empty. Also open: whether relations change over the story (from "Mentor" to "Feind" at a given scene). Related: the graph view was removed because it stuttered; this is the person-only, one-at-a-time version of it. |
| Story arcs | idea | Arcs as sub-stories ("lab scientist → activist"), not bound to one character; a scene can belong to several. |

## B. Writing

| Item | Status | Notes |
|---|---|---|
| Merge scenes | idea | Splitting exists. Merge should keep everything from both scenes; the author prunes. |
| Scene summaries in the outline and timeline | built (2026-11-26) | Hover over a scene title in either Schreiben outline order, or open the scene preview on the Timeline, to see its Kurzfassung. |
| Search bar close button | built (2026-11-26) | The ⌘F panel in Schreiben reserves space for the × as the search controls wrap. Verified in the desktop app. |
| Better text search | idea | Today the global search (⌘K, plus the search button) finds entities and opens the right scene, but stops there: the match isn't located in the text. Preview and overview have no text search at all; only the Write tab does, and it has to be triggered again with the same term. Direction: one search that finds text matches across all scenes, lists them with context, jumps to the exact spot and keeps the term highlighted with next/previous in every view. Open: whether ⌘K gets text hits next to entities or becomes a separate mode, and how the term carries over into the scene. |
| Create from the Kontext card | built (2026-11-23) | Linking a place or character in the Kontext card offers to create a new one when the typed name doesn't exist yet. |
| Glossary names in the Kontext card | built (2026-11-23) | Below the existing entries, set apart, the picker lists matching glossary entries from the fitting section ("Personen" for characters, "Orte" for places). Choosing one promotes it the same way the Glossar page does (it becomes a character or place with its description as text and leaves the glossary) and links it in one step. A glossary name also replaces "create new" for the same name, so no duplicate appears. |
| Fixed glossary categories | built (2026-11-24) | Three fixed categories with stable keys (people, terms, places), shown translated and always all three on the Glossar page; they decide what an entry becomes when promoted (character, concept, place), no more guessing. The file keeps plain headings ("## Personen", "## Begriffe", "## Orte"); German and English names are recognised, Begriffe and Konzepte are one category, and adding to a category the file lacks creates its heading in place. Other headings stay as own categories after the fixed ones (promotion type still guessed from their wording); new ones are added in the raw editor. |

## C. Images and web

| Item | Status | Notes |
|---|---|---|
| Images page | started | Large preview, "used by", filters, assigning from the page. |
| Images on the timeline | started | Portraits and event thumbnails done (compact variant). A storyboard variant with large event images is on hold. |
| Add an image from a file | built (2026-11-23) | Pick any image file (or drop it from Finder) on the Bilder page or in the image picker. It is copied into the story's `images/` folder under its hash, so it works like any pool image, without touching cull. |
| Image framing | built (2026-11-23) | A focus point per image (and a zoom for small circles), set in the image details by clicking into the image. Every cropped preview (timeline circles, covers, thumbnails) centers on it. Stored per hash in `<story>/images/image-meta.yaml`, one line per image. |
| Open an attached image in Bilder | built (2026-11-26) | The entity image overlay opens Bilder with the current image selected and scrolled into view. The page switches to used images, clears the search and other filters, and keeps the sort order. Framing is available in the selected image’s details. |
| Notes per image | idea | Own metadata per image in the same `image-meta.yaml`, e.g. a note, a caption or what the image is for ("Kleidung", "Titelbild"), so images added from a file have something to say too, not only cull images. Open: which fields, and where to show and edit them. One file holds up well into thousands of images as long as entries stay short; long texts for many images would mean one file per image or SQLite. |
| Scenes inherit images | partly built | The scene overview shows the linked place cover (or a parent place cover) when the scene has no cover of its own. A collage with characters is still an idea. |
| Images travel along the web | partly built | Derived rows on entity pages such as "was here" or "met", answered through links instead of prose. Text version built in the Kontext tab (2026-11-23); Derived character rows show framed cover portraits where available (2026-11-26). Images on place and event rows are still open. |
| Start page as a way in | idea | Rotating image plus a concrete next step; the story cover stays prominent. |
| cull connection | mostly built (2026-11-24) | Overview of the rows below: showing and filtering cull data, and steps 0–4 (presets, handing prompts over, origin, image as chat context, usage back in cull) are built; step 5 (the vision as grading goal) is deferred, visual search is still an idea. Both tools hash images with SHA-256 over the file contents, so a Sweb image hash is simply the start of cull's `file_hash`: images are matched without any import step. |
| cull: show and filter by cull data | built (2026-11-23) | Show prompt, rating, project and tags for an image; narrow the pool (about 2,400 images) to a cull project, a minimum rating or a tag. |
| cull: visual search | idea | Use cull's CLIP embeddings: describe an image in words and find matching ones, or "more like this" next to a character's cover. Needs cull running. |
| cull step 0: generation presets (in cull) | built (2026-11-24, in cull) | Prerequisite for handing prompts over. Named model settings (model, sampler, steps, CFG, shift, strength, size, clip skip, LoRAs with weights; no prompt, no seed) kept apart from the prompt, picked, saved, updated, renamed and deleted at the top of cull's settings form (`/api/generation-presets`). Along with it, LoRA trigger words: taken from DrawThings' `custom_lora.json`, editable per LoRA in cull, and put at the start of the prompt when a LoRA is picked (as DrawThings does); Auto-Refine and callers asking for it (`add_lora_triggers`) get missing triggers added when queued. So a prompt from Sweb only needs to name a preset. |
| cull step 1: hand a prompt from the chat to cull | built (2026-11-24) | Prompts are mostly written with Hermes in the Sweb chat (characters, places and scenes are there as context). The skill `sweb-cull-prompt` makes Hermes write them as a ```cull block (JSON: prompt, negative prompt, preset, origin, goal); Sweb shows it as a card with the preset changeable (cull's presets, read from its database, also go into the chat context) and a button that sends it to cull's `POST /api/handoff`, starting `Cull.app` if cull doesn't answer. cull opens its Generate form filled in (asking first if the prompt there was edited); nothing is generated. No `cull://` links needed. Later, a stored look prompt per character could keep images of one character consistent. |
| cull step 2: origin in cull | built (2026-11-24) | A handed-over prompt carries a collection (who or what is in the image, e.g. "Ada", across cull projects) and tags (`sweb` by default), editable on the chat card together with the cull project (remembered per story). cull keeps them with every job queued while the handoff is active in its form and puts each resulting image into the collection (created if missing) with the tags, so all variants for one character or scene can be found in cull. Earlier images get nothing; Auto-Refine is left out. |
| cull step 3: from image to description | built (2026-11-24) | The image selected on the Bilder page goes into the chat context with every message: where the story uses it, and cull's project, collections, stars, AI grade with critique, prompt and model, plus the file path as the agent sees it (so a vision-capable agent can look at it); when mappings exist but none fits, the Mac path goes along with a note that it may not be reachable. The skill `sweb-cull-prompt` says how to use it: describe the image, or improve its prompt and hand it back as a ```cull block. Only the Bilder page for now. Covers step 1 of "Talk about an image in the chat" below and, through the path, most of step 2. |
| cull step 4: usage back in cull | built (2026-11-24) | Sweb tells cull which images the open story uses and what for ("Charakter Ada (Cover)"), through cull's `PUT /api/usage/sweb`: the whole list per story, replacing the earlier one, sent when a story opens and shortly after image links change, only while cull runs (retried every minute and on window focus otherwise; the Bilder page shows the state and has a button). cull keeps it in its own table and shows a badge on the thumbnail, a "Used in Sweb" section in the details, a filter (used / not used) and a warning when deleting such an image. Sweb changes nothing else in cull. A renamed story leaves its old entries behind under the old title. |
| cull step 5: the vision as grading goal | deferred (2026-11-24) | Grade images against the intended picture (from the scene or character description), not only against the prompt. Deferred until working with steps 0–4 shows it is missing, e.g. cull grading a variant well that doesn't look like the character. The handoff already carries a `goal`, written by the agent and only shown in cull's form so far. Smaller option first: jobs from a handoff keep the goal and cull's AI grading also checks it, like the hint from "Improve with AI"; the workflow stays the same. Larger option: a "Start Auto-Refine" button on the chat card opens cull's Auto-Refine with the goal as its description, worth it only if Auto-Refine gets used for story images. |
| Talk about an image in the chat | built (2026-11-24) | Done with cull step 3: the image selected on the Bilder page goes into the chat context with its cull prompt, rating, grade and critique (step 1), and with its file path, so a vision-capable agent can open it (step 2, via the path). Still open, only if needed: sending the image as an attachment, for setups where the agent can't reach the file but the Hermes endpoint and model take images; and selecting an image elsewhere than the Bilder page (e.g. in a character's image section). |
| How Sweb talks to cull | decided (2026-11-23) | Both: showing and filtering reads cull's database directly, read-only, so it works while cull isn't running. Everything that acts (handing over prompts, marking usage, similar images, search) goes through cull's local API and only when cull runs; Sweb can start it through `Cull.app` (built 2026-11-23 in cull's `desktop/`). |

## D. Safety net and versions

| Item | Status | Notes |
|---|---|---|
| Usable checkpoint history | built (2026-11-24) | The "Verlauf" page in the sidebar (replacing the old "Sichern" button, the dot still says that something is unsaved) lists the checkpoints grouped by day, newest first. Own checkpoints stand out; runs of automatic ones (before and after chat turns, restores) are folded together. Expanding a checkpoint shows what it changed; the whole story can be set back to any checkpoint, with a safety checkpoint first. "Ältere laden" goes further back. |
| Pending changes | built (2026-11-24) | The top of the Verlauf page lists what changed since the last checkpoint, per entry with its fields and text, plus other changed files. A checkpoint is saved there with its own message (a suggestion is prefilled, ⌘S works too), and a single entry can be discarded without touching the other unsaved changes. |
| Diffs outside the chat | built (2026-11-24) | The Verlauf page uses the same entity and text diffs as the chat turns, for unsaved changes and for every checkpoint ("⇄ Diff" on an entry). |
| Undo for the last change | started | A single entry can now be brought back to how it was in any checkpoint, or restored when it was deleted, without resetting the rest of the story (with a safety checkpoint first). Still missing: a quick undo right where the change happened; a deleted scene and its versions are separate entries, so bringing it back takes several clicks. See ideas.md. |
| Review before structural changes | idea | Show which files and fields a delete, move or split will touch before applying. See ideas.md. |
| Faster checkpoints | built (2026-11-25) | The checkpoints before and after chat turns reuse the hashes of the status check and only read files that changed: about 5 ms instead of 120–160 ms in a release build (11 ms instead of 1.7 s in a debug build) on the real story. The manual "Sichern" still reads every file on purpose. |

## E. Tidy up the views

| Item | Status | Notes |
|---|---|---|
| Chapter click in Schreiben | open question | Clicking a chapter opens Schreiben's overview mode, which was built for scenes: the chapter's summary and its notes, then a list of its scenes (focus, title, words) added as an extra block. Nobody defined this as a chapter view, and it's unclear what it should do: read the chapter as text, edit its summary, or only list its scenes. Decide the purpose first (see "Chapters vs. timeline" in A), then give chapters their own view or fit them into the overview. |
| Timeline preview overlays | open question | Clicking a scene or event in the timeline opens a small floating preview (`ScenePreview` and `EventPreview` in TimelinePage.tsx): focus, place, characters, a summary, and buttons to write, open or edit. It closes on a click outside or Escape. It feels like part of an older way of working, where the timeline led to the editor and the preview was a shortcut; now the Kontext tab and Schreiben cover that. Decide what a click on a timeline item should do (select and show in a side panel, go to writing, or nothing extra), then remove or rebuild the overlays to match. |
| "Weitere Ansichten" | open question | Manuskript, Kapitel, Szenen: give each a clear role, move its functions elsewhere, or remove it. |
| Graph | removed | Stutters on load at the current story size; the big picture only shows "look how many nodes". What is worth keeping is the selection panel, which moves into the connections browser below. |
| Connections browser | built (2026-11-23) | The Kontext tab is the browser in Schreiben, on the character page (replacing Szenen and Beziehungen, relationships editable there) and on the places page: a click on a card title or link shows it in the panel, with back/forward, a trail and a way back; the main view stays. Cards, direct links (scenes in timeline order, with place and chapter) and links through shared scenes ("was at these places", "met", counted). |
| Better back navigation | built (2026-11-24) | Browser-like history for the whole app: back and forward arrows in the header; every jump is a station (sidebar click, link to an entry, opening a text), picking another entry in a list is not, but a station remembers the last pick. Right-click or long press on an arrow lists the stations to jump several at once; ⌘[ / ⌘] (outside text fields) and the mouse's back/forward buttons work too. Per open story, up to 50 stations, not kept across restarts. The Home button is gone; the Kontext panel keeps its own back/forward. |

## F. Preview and export

| Item | Status | Notes |
|---|---|---|
| Reading preview | idea | The Manuskript page grows into a preview of the whole text. |
| Export | idea | Export the whole text. Formats still to decide (Markdown, DOCX, PDF, EPUB). Depends on A for the order. |

## G. Technical and other

| Item | Status | Notes |
|---|---|---|
| Minimal frontmatter edits | idea | Keep comments and formatting written in Obsidian when Sweb saves metadata. See ideas.md. |
| Field-wise metadata conflicts | idea | Only a change to the same field is a conflict. See ideas.md. |
| Chat and agent | open question | Rarely used now; small tasks are faster by hand. Keep, slim down, or rethink? |
| Going public | idea | README, screenshots and a way in for other people. |
