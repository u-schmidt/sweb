# Design decisions

Why Sweb is built the way it is. Each entry records a choice, its reason and the price paid for it. Current behavior is described in [architecture.md](architecture.md).

## Data

### 1. Markdown files are the source of truth

**Decision:** A story is a folder of Markdown files with YAML frontmatter. Caches, graphs and indexes are derived and can be rebuilt at any time.

**Why:** Stories stay readable and editable without Sweb, in Obsidian or by an agent working directly on the files.

**Cost:** Sweb must expect files to change underneath it at any moment. Most of the save design follows from this.

### 2. IDs are global, scene versions are compound

**Decision:** Ordinary entities share one ID namespace. Scene versions are identified by scene and version together. Ambiguous targets are rejected, and existing duplicates are reported rather than renamed.

**Why:** References in frontmatter stay short and unambiguous, while every scene can have its own `v1`. Guessing a target could silently write to the wrong file.

**Cost:** A duplicate created outside Sweb blocks saves to that entity until it is fixed by hand.

### 3. The timeline stays a relative chain, with validation on top

**Decision:** Order is stored as "comes after" references. Forks and broken references are detected and displayed, without migrating any files.

**Why:** The real problem was silent damage to the order. What was missing was validation, not a different representation.

**Cost:** Moving an item must repoint its neighbors, and existing forks still need a deliberate repair.

### 4. Images are linked by content hash

**Decision:** Entities reference images by a shortened content hash. Images can stay in an external pool or be copied into the story's `images/` directory.

**Why:** Links survive renaming and reorganizing the pool. A shared pool lets stories reuse images, and story-local copies let the images travel with the story.

**Cost:** Sweb must index the available images to map hashes to paths. A missing pool leaves references unresolved when there is no local copy.

## Saving

### 5. Write into the existing file instead of replacing it

**Decision:** Saves overwrite the file in place. An earlier design used a temporary file and an atomic rename.

**Why:** Replacing a file on every save dropped Finder tags and comments, reset the creation date, broke hard links and refused symlinked files. Creating new entities also depended on hard links, which exFAT and FAT32 volumes do not support.

**Cost:** A crash during a write can leave one file with mixed content. Private Git checkpoints are the accepted recovery path.

### 6. A revision is a hash of the exact file bytes

**Decision:** Conflict detection compares SHA-256 hashes of the complete file. Timestamps are never used for it.

**Why:** Timestamps can be coarse, can be preserved by other tools and say nothing about content. A byte hash also catches changes that affect only frontmatter or formatting.

**Cost:** Every guarded save reads the whole file, which is negligible at the size of a scene.

### 7. Text and metadata are saved separately

**Decision:** Text saves replace only the body and require a revision. Metadata saves replace only the frontmatter and never accept text from the UI.

**Why:** The UI's cached copy can be older than the file. With separate paths, a status change cannot overwrite newer prose, and a text save cannot revert metadata or repoint a timeline chain.

**Cost:** Two save paths must be maintained, and a change affecting both is two operations.

## Editing

### 8. One draft per file, independent of the editor on screen

**Decision:** Drafts live in a shared store keyed by story and entity. Editors only attach to them.

**Why:** Tying text to mounted components caused the most dangerous class of bug: a pending save could read the next tab's content and write it to the wrong file. Separate editors for one file could also overwrite each other.

**Cost:** Scene fields must be projected out of one whole-file draft, and a conflict always applies to the whole file.

### 9. Sweb never resolves a conflict on its own

**Decision:** When a text changes in its file during editing, autosave stops and the user chooses which text to keep. Failed saves and recovered copies are retained in the same way.

**Why:** Losing writing is worse than an extra decision. No automatic merge can know which version of a sentence is right.

**Cost:** Conflict handling needs visible UI, and an unresolved draft stays unsaved until someone looks at it.

## Safety and integration

### 10. Every story gets a private Git history

**Decision:** Sweb keeps a local repository per story, using `gix` and a fixed `Sweb` commit signature. Restoring adds new commits instead of rewriting history.

**Why:** An agent can change many files in one turn, and every change must be reversible. `gix` is pure Rust and needs no system Git. The fixed signature avoids touching the user's Git configuration and makes automatic commits easy to recognize.

**Cost:** Only the stable part of `gix` is used, so Sweb contains its own tree-building and index handling.

### 11. The agent server owns the conversation

**Decision:** Chat uses the session streaming endpoint and sends only the new message.

**Why:** The stateless endpoint used before rebuilt context from text alone, so the agent forgot its tool calls and results after every message.

**Cost:** This endpoint has no dedicated stop command, so stopping is a soft stop.

### 12. The backend is a library with thin shells

**Decision:** Backend logic lives in the `sweb` crate. The Tauri app only adds IPC and windowing, and a browser mock implements the same commands for UI work.

**Why:** Logic can be tested without a window, and the full UI can run in a normal browser.

**Cost:** The mock must be kept in step with the real commands.

## Interface

### 13. One writing desk, with scene versions out of sight

**Decision:** Everyday writing happens on one screen. A scene simply has its text, while version files remain the storage format.

**Why:** Writing used to require a round trip through several views. The Git safety history covers most of what visible versions were needed for.

**Cost:** The older manuscript and chapter views remain as secondary screens until it is clear whether they are still needed.

### 14. The side panel shows one tab at a time

**Decision:** Chat and contextual tools share a single tabbed column with one close button.

**Why:** Stacked sections did not fit on small screens, and several nested collapse states were confusing.

**Cost:** Chat and context cannot be seen at the same time.
