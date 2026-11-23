# Roadmap

Where Sweb could go next. This is a working list, not a promise: items are collected and grouped, but **not prioritized yet**. Background for some items is in [ideas.md](ideas.md) and [devlog.md](devlog.md).

Status words: **idea** (nothing decided), **open question** (needs a decision first), **started** (parts exist), **sketched** (tried as a mock-up, not built).

## Dependencies at a glance

- **A is the foundation.** Export (F) and the chapter view (E) need a reliable order of scenes. As long as planning and order are unclear, they stand on shaky ground.
- **D and E mostly extend or tidy up what already exists.** Likely a lot of value for moderate effort.

## A. Planning and structure

| Item | Status | Notes |
|---|---|---|
| Planning view | sketched | Three sketches tried (list board, free pinboard, lanes with height = time); none fit. Latest attempt: a plain text outline with phases → strands → scenes, waiting for feedback. |
| Timeline model | open question | The `timeline-after` chain is heavy and breaks easily. Direction: events become the planning unit, scenes hang on their event, order lives in one central list. |
| Chapters vs. timeline | idea | Creating a scene in a chapter gives no hint where it lands in the timeline. Ideas: a "Nach" picker in the context card; a new scene takes the event of the previous one. |
| Story arcs | idea | Arcs as sub-stories ("lab scientist → activist"), not bound to one character; a scene can belong to several. |

## B. Writing

| Item | Status | Notes |
|---|---|---|
| Merge scenes | idea | Splitting exists. Merge should keep everything from both scenes; the author prunes. |
| Summary on hover | idea | Show a scene's Kurzfassung when hovering in the outline or selecting it in the timeline. |

## C. Images and web

| Item | Status | Notes |
|---|---|---|
| Images page | started | Large preview, "used by", filters, assigning from the page. |
| Images on the timeline | started | Portraits and event thumbnails done (compact variant). A storyboard variant with large event images is on hold. |
| Add an image from a file | built (2026-11-23) | Pick any image file (or drop it from Finder) on the Bilder page or in the image picker. It is copied into the story's `images/` folder under its hash, so it works like any pool image, without touching cull. |
| Scenes inherit images | idea | A collage of place and characters when a scene has no image of its own. |
| Images travel along the web | idea | Derived rows on entity pages such as "was here" or "met", answered through links instead of prose. |
| Start page as a way in | idea | Rotating image plus a concrete next step; the story cover stays prominent. |
| cull connection | idea | A large topic of its own, broken down below. Both tools hash images with SHA-256 over the file contents, so a Sweb image hash is simply the start of cull's `file_hash`: images can be matched without any import step. |
| cull: show and filter by cull data | built (2026-11-23) | Show prompt, rating, project and tags for an image; narrow the pool (about 2,400 images) to a cull project, a minimum rating or a tag. |
| cull: visual search | idea | Use cull's CLIP embeddings: describe an image in words and find matching ones, or "more like this" next to a character's cover. Needs cull running. |
| cull: usage back in cull | idea | Assigning an image in Sweb marks it in cull (tag or collection per entity), so cull shows what the story uses. |
| cull: generate from Sweb | idea | "New portrait for this character" from the entity's description through cull's prompt assist and Draw Things; the result lands in the pool and can be assigned. A stored look prompt per character could keep images consistent. |
| How Sweb talks to cull | open question | Read cull's database directly (simple, but tied to its schema) or go through cull's local API (needed anyway for visual search and generation). |

## D. Safety net and versions

| Item | Status | Notes |
|---|---|---|
| Usable checkpoint history | started | The manual checkpoint button exists. Missing: browsing the history, seeing what changed, restoring a chosen state. |
| Pending changes | idea | Show which files changed since the last checkpoint and what changed in them, before deciding to save a checkpoint. Today the "Sichern" dot only says *that* something changed. |
| Diffs outside the chat | idea | Entity diffs and text diffs exist but are only reachable from chat turns. |
| Undo for the last change | idea | A lighter alternative to restoring a whole checkpoint. See ideas.md. |
| Review before structural changes | idea | Show which files and fields a delete, move or split will touch before applying. See ideas.md. |
| Faster checkpoints | idea | Checkpoints still hash every file, including images. |

## E. Tidy up the views

| Item | Status | Notes |
|---|---|---|
| "Weitere Ansichten" | open question | Manuskript, Kapitel, Szenen, Graph: give each a clear role, move its functions elsewhere, or remove it. |
| Graph | decided: remove | Stutters on load at the current story size; the big picture only shows "look how many nodes". What is worth keeping is the selection panel, which moves into the connections browser below. |
| Connections browser | idea | Replaces the graph. Select an entity and see all its connections in a compact list, grouped and labeled; one click hops to a neighbor (character → scene → place), back and forward are just as quick. Starting point: the current entity or the Cmd+K search. Lives as a side panel tab, so it works next to the writing, with its own back/forward and a short trail; "open" switches the main view only on request. |
| Better back navigation | open question | Back exists but feels weak. Unclear yet what exactly is missing (forward, keyboard and mouse buttons, a visible trail, a sidebar click clearing the history?). |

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
