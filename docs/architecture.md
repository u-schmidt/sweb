# Architecture

How Sweb works today. [Design decisions](decisions.md) explains the reasoning behind the larger choices. The [story authoring skill](agent-skills/sweb-story-authoring/SKILL.md) helps agents work with story files.

## Overview

Sweb is a desktop workbench that organizes a story as a typed graph over plain Markdown files. The files are the source of truth. Everything in memory can be rebuilt from them.

```text
React UI (ui/)
  │  invoke / listen, through ui/src/runtime/tauri.ts
  ├─ Tauri shell (src-tauri/)          desktop app: IPC commands, app state, watchers, chat
  └─ Mock backend (ui/src/mock/)       plain browser tab: in-memory fixtures, same commands
       │
Backend library (src/)                 parser, graph, writer, persistence, versioning
       │
Story folder                           Markdown files, images/, private .git
```

`ui/src/runtime/tauri.ts` decides at runtime whether the real backend or the mock answers, so the whole UI can be used in a browser without the desktop shell.

The desktop shell depends on the root `sweb` crate via a Cargo path dependency. The desktop app and the CLI share that backend library.

## Code map

| Area | Location | Responsibility |
|---|---|---|
| Model | `src/model.rs` | Entity structs and the `Entity` enum |
| Parser | `src/parser.rs` | Frontmatter and body parsing, recursive story loading |
| Graph | `src/graph.rs` | Typed edges, timeline ordering, timeline validation |
| Cache | `src/cache.rs` | Last parsed state of one story folder |
| Writer | `src/writer.rs` | Entity creation, metadata saves, renames, splits, chain repointing |
| Frontmatter edits | `src/frontmatter_edit.rs` | Rewrites only the changed frontmatter entries, with a full serialization as fallback |
| Revisions | `src/revision.rs` | File revisions and guarded text saves |
| Persistence | `src/persistence.rs` | All low-level file writes and the write lock |
| Watcher | `src/watcher.rs` | Debounced file events |
| Versioning | `src/versioning.rs` | Private per-story Git checkpoints |
| Scene format | `src/scene_format.rs` | Conversion of stories in the earlier scene format |
| Diff | `src/diff.rs` | Entity-level diff between two checkpoints |
| Images | `src/images.rs` | Image pool index, content hashes, thumbnails |
| IPC | `src-tauri/src/lib.rs` | Commands, settings, chat transport, watcher wiring |
| Tablet server | `src/tablet.rs`, `src-tauri/src/tablet.rs` | Web server for reading and correcting on a tablet; its connection to the app |
| Tablet page | `ui/tablet.html`, `ui/src/tablet/`, `ui/src/lib/correction.ts` | The page it serves |
| Speech | `src-tauri/src/speech.rs` | Requests to the reading service or Ollama |
| Reading aloud | `ui/src/lib/speech.ts`, `ui/src/lib/readAloud.ts` | Text in pieces, playback, the app's one reader |
| App shell | `ui/src/App.tsx` | Story loading, navigation stack, view switching |
| Drafts | `ui/src/lib/draftStore.ts`, `ui/src/hooks/useEntityDraft.ts` | Unsaved text, autosave, recovery, conflicts |
| Scene texts | `ui/src/lib/sceneText.ts`, `ui/src/hooks/useSceneTexts.ts` | Keys and drafts of beats, notes, remarks and summary |
| Inline beats | `ui/src/lib/inlineBeats.ts`, `ui/src/lib/beatLines.ts` | Beats within a scene's text: reading them, and showing them in the editor |

## Story data

A story is a folder. Sweb scans it recursively and classifies each Markdown file by the `type:` in its frontmatter, so folder names do not affect reading. New entities are created in canonical subfolders.

Entity types are story, scene, scene beats, scene notes, scene remarks, character, location, chapter, event, concept and document. World lore, guidelines and the glossary are documents with a role on the story.

### Scene files

| File | Content |
|---|---|
| `Scenes/<id>.md` | Metadata, with the summary as the field `summary`. The body is the scene's text, with optional inline beats. |
| `Scenes/<id>-beats.md` | Beats, `type: scene-beats` |
| `Scenes/<id>-notes.md` | Notes, `type: scene-notes` |
| `Scenes/<id>-remarks.md` | Remarks made while reading, `type: scene-remarks` |

Beats, notes and remarks name their scene in `scene:` and have no ID or title. Their file exists only while it holds text: the first text creates it, emptying it removes it. Renaming and deleting a scene carry them along. Splitting a scene copies the beats to the new one, while notes, remarks and summary stay with the original.

A remark quotes its paragraph as `> …`, with `==…==` around the marked words if it is not the whole paragraph, followed by what was said about it. Only the UI interprets this (`ui/src/lib/remarks.ts`). The quote is also how the place is found: first the same paragraph, otherwise the one that shares most of its words, otherwise the remark is listed without a place. Nothing in the scene's file refers to a remark, so changing the text never has to update one. Ticking a remark off removes it from the file.

An inline beat is a line of its own in the scene's text: `%% @Name: text %%`, where `@Name:` is optional and states the focus from there on. Only the UI interprets it. Manuscript, preview and word counts use the text without these lines (`proseOf`), while the full text search covers them. Moving passages between neighbouring scenes (`ui/src/lib/passageMove.ts`) computes both new texts in the UI and writes them with `replace_scene_texts`, which checks both revisions and writes nothing unless both files are as read. The backend treats them as ordinary text, so drafts, conflicts and splits need no special case.

### Earlier scene format

Stories used to keep beats, prose and notes together in version files (`type: scene-version`). Sweb still reads them, for the conversion and for older checkpoints, but every command that writes story entries refuses such a story with `story_needs_migration`. The UI shows `MigrationPage` in place of all views except the history and the settings, and the chat cannot send.

`preview_scene_migration` names what would move and what stands in the way. `migrate_scenes` needs versioning and runs between two checkpoints. It refuses to start if any line of text would be missing afterwards. It writes the new files, reads them back, and only then removes the old ones, so an aborted run can be repeated.

Restoring the whole story to a checkpoint from before the conversion brings the earlier format back, and with it the conversion page. Restoring a single scene from such a checkpoint converts it.

### Identity

- Ordinary entities share one global ID namespace across all types.
- Beats and notes are identified by type and scene together. The UI and the load result use the keys `<scene>::beats`, `<scene>::notes` and `<scene>::remarks`.
- Ordinary lookups exclude them.
- Saves and deletes reject ambiguous targets and mismatched entity types.
- New IDs cannot contain path separators or control characters, and cannot be `.` or `..`.
- Existing duplicate IDs are reported, never renamed automatically.

### Graph and timeline

`build_graph` turns entity references into typed edges: focus, presence, location, chapter membership, timeline order, event membership, location nesting, chapter order and character relationships.

Events are the primary points in time. `full_timeline` sorts them topologically by their predecessor chain and places each event's scenes inside it. A scene without an event can join the chain as a standalone node through its own predecessor. All other scenes are collected in an unassigned group.

`validate_timeline` reports problems without changing any file:

| Issue | Meaning |
|---|---|
| `Fork` | Several nodes claim the same predecessor |
| `DanglingPredecessor` | The predecessor ID no longer exists |
| `IneffectivePredecessor` | The predecessor exists but does not count in this ordering context |

## Loading and live updates

1. Opening a story parses the folder into `EntityCache`.
2. A recursive watcher collects Markdown changes. It delivers a burst after 300 ms of silence, and after at most one second under continuous activity.
3. The Tauri callback patches all changed paths while holding the cache lock, then emits one `story-changed` event.
4. Directory changes, overflow flags, uncertain notifications and watcher errors request a full rescan.
5. The UI reloads the story. Each load is bound to the selected story and a request generation, so a late response cannot replace newer data or another story.

Paths reported by the operating system are normalized to the spelling of the selected root, which prevents duplicate cache entries through symlinked paths.

## Saving

Every save goes through `persistence.rs`, and one process-wide lock serializes those writes. Restoring a checkpoint is the exception: it writes the files directly from the Git objects and then discards the cache.

### Save paths

| Save | Command | Changes | Protection |
|---|---|---|---|
| Text | `update_entity_body` | Body only, frontmatter stays byte for byte | Mandatory expected revision, empty for beats or notes without a file |
| Metadata | `update_entity` without body | Changed fields only, body stays byte for byte | Field-wise against the entity the UI read; file must not change between read and write |
| Metadata batch | `update_entities_batch` | Changed fields of several files | Field-wise per entry; every file is checked before and during the batch |
| Scene texts | `replace_scene_texts` | Bodies of several scenes, frontmatter stays byte for byte | Mandatory expected revision per scene; nothing is written unless all match |
| Creation | `create_*` commands | New files | Exclusive creation, never overwrites |

`update_entity` also accepts a body, which is used only to initialize an entity promoted from the glossary.

### Field-wise metadata saves

A metadata save sends the entity it wants and the entity as the UI read it (`base`, built in `ui/src/lib/metadataSave.ts`). The backend writes only the fields that differ between the two; every other field keeps what the file holds now, even a value changed by an agent or editor that the UI has not loaded yet. A changed field that the file holds with a third value refuses the save with `fields_changed`, naming the fields, and nothing is written. The same change on both sides is no conflict. Lists such as `images`, `order` or `relationships` count as one field.

The event form saves through `update_event` with the fields it opened with as `base`, and follows the same rule (a missing importance counts as 3, as the form shows it).

The check runs before any side effect: a refused scene, chapter or event save repoints no neighbour in the chain, and a batch writes no file. A save without `base` (an entity created a moment ago) writes all schema fields as before.

### Frontmatter text

Metadata saves merge schema-owned fields into the existing YAML mapping, so unknown custom keys survive. Only the top-level entries whose value changed are rewritten: untouched entries keep their exact text, comment lines between entries and the file's line endings stay, removed entries lose their lines and new ones are appended. The edited block is parsed again and must read as exactly the intended mapping; where that is not possible (anchors, a flow mapping at the top level, duplicate keys), the whole block is serialized as before. A comment inside a changed entry goes with its old value. Files without a closing `---` are refused.

### File writes

Sweb writes into the existing file. It overwrites from the start and trims the file afterwards, so the file is never empty in between. Attributes, creation date, permissions, hard links and symlinks survive, and no temporary files appear in the story folder.

If a write fails, for example on a full disk, the original content is restored from memory and the error is reported.

### Revisions

A revision is the SHA-256 hash of the exact file bytes, including frontmatter and line endings. Timestamps are for display only.

For beats and notes, an empty revision stands for "no file". Saving against it creates the file and is a conflict if there is one by now. Saving blank text removes the file.

A text save resolves the exact entity, compares its expected revision, then compares the file bytes once more under the write lock. A mismatch returns a conflict with the current body and revision. Deleted, unparseable, ambiguous or reidentified targets fail without modifying anything.

### Batches

Deleting a scene or chapter updates the files that referred to it in one batch before the file itself is removed. Only the referring field changes; the text of those files stays byte for byte.

Each batch entry carries the bytes its replacement was prepared from. Nothing is written unless every file still has those bytes. Each file is compared again immediately before its own write. If a later step fails, files already written are rolled back, except a file that changed again in the meantime, which is kept and reported.

## Editor drafts

All text surfaces use the same draft system: the full editor, inline manuscript prose, beats, notes, scene summaries, context-card descriptions, the Markdown modals and the glossary.

### Draft identity

One `EditorDraft` exists per `(story path, entity key)`. A scene has up to four: its text under the scene ID, and beats, notes and summary under `<scene>::beats`, `<scene>::notes` and `<scene>::summary`. Every surface showing the same text shares its draft. The summary draft saves through `update_entity`, because the summary is a metadata field.

### Lifecycle

```text
saved ──edit──▶ pending ──800 ms or flush──▶ saving ──ok──▶ saved
                                               │
                                               ├─ write failed ──▶ error
                                               └─ file changed ──▶ conflict
```

- Each draft runs one write at a time. Text typed during a write is saved afterwards, and intermediate edits are coalesced.
- Leaving an editor flushes its draft. A failed save keeps the text and the error for retry.
- Command/Ctrl+S saves all open drafts of the selected story.
- The app header lists retained drafts and opens them.

### Conflicts

A draft enters `conflict` when the backend or the watcher reports a different text in the file. Automatic writes stop until the user decides:

- **Adopt external** replaces the draft with the file's content.
- **Keep local** saves the draft against the current revision.

A change to the metadata alone, such as a new status, is no conflict: the draft takes over the new revision, and a save refused for it is repeated against that revision. The text save keeps whatever frontmatter the file holds, so neither side is lost.

Another external change before that retry produces a new conflict. The choice applies to the whole text of that file.

### Recovery

Unsaved drafts are copied to `localStorage` with their base text, base revision and last error. Opening a story restores those copies. A copy whose base text no longer matches the file comes back as a conflict and is never written automatically.

## Safety net

With Git versioning enabled, which is the default, each story has a private local repository managed through `gix`. There is no remote and no network access. Commits use a fixed `Sweb` signature, never the user's identity. An existing repository is reused.

Checkpoints are created around chat turns, before risky structural actions such as splitting a scene, and through the manual commit button.

Restoring first commits the current state, then applies the chosen checkpoint and commits the result, so a restore never discards history. It is refused while a chat turn is running.

## Chat agent

The chat panel talks to an external agent server, Hermes, through `/api/sessions/{id}/chat/stream`. The server keeps the conversation history, so Sweb sends only the new message and its context.

- `agent_path_mappings` translates host paths into the agent's container paths.
- `stop_chat` is a soft stop: the UI resets at once, but the server may finish its current step.
- The configured `model` is sent, but the current streaming endpoint does not read it.

## Images

Images live in an external pool folder chosen in the settings. Entities store shortened SHA-256 content hashes, so links survive renaming or moving a file inside the pool. Sweb keeps a thumbnail cache and watches the pool for changes. Images can also be copied into the story folder.

## Reading aloud

`ui/src/lib/speech.ts` cuts a text into pieces that never cross a paragraph and asks the backend for each through the `speak` command, which returns WAV. The first piece is short, so that reading starts soon. About a minute is prepared ahead and older pieces are dropped, so a long chapter does not stay in memory; the total time is therefore an estimate until every piece has been spoken. Voices end with silence of varying length, which is replaced by a fixed pause.

The paragraph being read is identified by its words and by how many equal paragraphs come before it, not by its position. The editor, which has the beats, and the preview, which does not, thus find the same one, also after edits elsewhere; a paragraph changed while it is read loses its mark. A view scrolls along only while the previous paragraph was in sight.

The story's `pronunciation` field maps words to the spelling a voice says correctly. `ui/src/lib/pronunciation.ts` replaces them only in what is sent to the voice, so the shown text and the paragraph's mark keep the original. Case counts, except that a lower-case entry also matches with a capital. A change applies to the pieces not yet prepared.

The reader lives outside the views and stops when the story changes. The backend uses no proxy and follows no redirects, and accepts the reading service only on this computer.

## Reading on a tablet

When switched on, the app runs a small web server (axum, port 8290) in its own process. It works on the same cache as the commands and writes through `save_body`, under the same lock and with the same revision check. The library part knows the app only through the trait `Host`, so it can be tested without a window.

| Route | Purpose |
|---|---|
| `/`, `/assets/…` | The page, a second entry of the UI build |
| `POST /api/pair` | Exchanges the code shown in the settings for a token |
| `GET /api/story` | Chapters and scene texts of the open story, with their remarks and the names of characters and locations; no other entries, no notes, no paths |
| `GET /api/changes` | Waits until the story differs from the version the page has, 25 s at most |
| `POST /api/scenes/{id}` | Replaces a scene's text, with the revision it was read at |
| `POST /api/scenes/{id}/remarks` | Replaces a scene's remarks in the same way; without a checkpoint, as the text stays |

There is no route that creates, deletes, restores or changes settings. Every request must come from a private address and name the server by an address or a local name, which also keeps websites from reaching it through the browser at home, and a reverse proxy from offering it under a public name. All routes but the page and pairing need the token. The app keeps only its hash, in `tablet.json`, apart from the settings because the settings page writes those back as it once read them.

The page sends whole scene texts but changes one paragraph. On a conflict it looks for that paragraph in the current text (`rebaseCorrection`): if it is unchanged, the correction is put there and saved against the new revision; otherwise both versions are shown and nothing is written until the user chooses. A remark is added to, changed in or removed from the newer file instead. The open correction is kept in the browser's `localStorage`.

Before the first correction, and after 30 minutes without one, the server makes a checkpoint. If that fails, the correction is saved all the same and the page says so.

## UI shell

### Navigation

The sidebar opens Story, Schreiben, Timeline, Charaktere, Orte, Konzepte, Glossar, Bilder and Verlauf. Manuskript sits under "Weitere Ansichten". The header provides back and forward navigation across views. The Kontext tab has its own navigation history for following links between entries.

`WritingDesk` is the main writing screen, with a chapter and scene outline beside the editor. The outline can follow timeline order or chapter order. Scenes and chapters belong to the outline and open in place; other texts opened in the editor get an entry below "Schreiben" in the sidebar (`ui/src/lib/deskEntry.ts`).

### Side panel

The side panel shows one tab at a time: tabs published by the active view, plus Chat. It remembers the selected tab per view. The unsent chat message survives switching views and closing the panel, but is not written to disk.

The layout keeps 192 px for navigation and at least 480 px for the main content. Below a window width of 932 px, the panel floats over the content instead of squeezing it.

## Known limits

- **No atomic replacement.** A crash or power loss during a write can leave that one file with mixed content, and can leave a batch partly applied. Git checkpoints are the recovery path.
- **External programs do not share Sweb's lock.** The moment between the last comparison and the write cannot be closed on a plain filesystem.
- **Structural operations are not transactional.** Creating, deleting or promoting entities can involve several separate steps.
- **Recovery depends on `localStorage`.** Copies belong to one app installation and are not a file backup. Copies for deleted or renamed entities have no separate recovery screen.
- **Not tested:** Windows, network shares, cloud-synced folders and real power loss.

## Testing

```bash
cargo test
```

```bash
npm --prefix ui test
```

Rust tests cover the backend with temporary fixtures. UI tests run production hooks, stores and editor components with controlled timers and mocked IPC. They do not drive the native desktop window.
