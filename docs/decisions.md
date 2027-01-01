# Design decisions

Why Sweb is built the way it is. Each entry records a choice, its reason and the price paid for it. Current behavior is described in [architecture.md](architecture.md).

## Data

### 1. Markdown files are the source of truth

**Decision:** A story is a folder of Markdown files with YAML frontmatter. Caches, graphs and indexes are derived and can be rebuilt at any time.

**Why:** Stories stay readable and editable without Sweb, in Obsidian or by an agent working directly on the files.

**Cost:** Sweb must expect files to change underneath it at any moment. Most of the save design follows from this.

### 2. IDs are global, beats and notes belong to their scene

**Decision:** Ordinary entities share one ID namespace. Beats and notes have no ID and are identified by their type and scene. Ambiguous targets are rejected, and existing duplicates are reported rather than renamed.

**Why:** References in frontmatter stay short and unambiguous, and a scene's beats and notes cannot be mistaken for entries of their own. Guessing a target could silently write to the wrong file.

**Cost:** A duplicate created outside Sweb blocks saves to that entity until it is fixed by hand.

### 3. The timeline stays a relative chain, with validation on top

**Decision:** Order is stored as "comes after" references. Forks and broken references are detected and displayed, without migrating any files.

**Why:** The real problem was silent damage to the order. What was missing was validation, not a different representation.

**Cost:** Moving an item must repoint its neighbors, and existing forks still need a deliberate repair.

### 4. Images are linked by content hash

**Decision:** Entities reference images by a shortened content hash. Images can stay in an external pool or be copied into the story's `images/` directory.

**Why:** Links survive renaming and reorganizing the pool. A shared pool lets stories reuse images, and story-local copies let the images travel with the story.

**Cost:** Sweb must index the available images to map hashes to paths. A missing pool leaves references unresolved when there is no local copy.

### 5. The scene file holds only the scene's text

**Decision:** The body of a scene file is its prose, in which a beat may stand as a comment line above its passage (`%% … %%`). The summary is a metadata field, and beats and notes have files beside it. An earlier format kept beats, prose and notes as sections of one version file.

**Why:** Sections had to be found by their headings, so a heading in the prose or a missing one could put text in the wrong place. With one text per file, the scene file reads as a plain manuscript page in any editor, and saving notes cannot touch the prose. A beat that describes one passage has to move with it when the text is rearranged or split, which a separate file cannot do. The comment syntax keeps it out of sight in Obsidian too.

**Cost:** A scene can have three files that must be renamed and deleted together. Existing stories need a one-time conversion, and an agent that still writes version files makes a story need it again.

## Saving

### 6. Write into the existing file instead of replacing it

**Decision:** Saves overwrite the file in place. An earlier design used a temporary file and an atomic rename.

**Why:** Replacing a file on every save dropped Finder tags and comments, reset the creation date, broke hard links and refused symlinked files. Creating new entities also depended on hard links, which exFAT and FAT32 volumes do not support.

**Cost:** A crash during a write can leave one file with mixed content. Private Git checkpoints are the accepted recovery path.

### 7. A revision is a hash of the exact file bytes

**Decision:** Conflict detection compares SHA-256 hashes of the complete file. Timestamps are never used for it.

**Why:** Timestamps can be coarse, can be preserved by other tools and say nothing about content. A byte hash also catches changes that affect only frontmatter or formatting.

**Cost:** Every guarded save reads the whole file, which is negligible at the size of a scene.

### 8. Text and metadata are saved separately

**Decision:** Text saves replace only the body and require a revision. Metadata saves replace only the frontmatter and never accept text from the UI.

**Why:** The UI's cached copy can be older than the file. With separate paths, a status change cannot overwrite newer prose, and a text save cannot revert metadata or repoint a timeline chain.

**Cost:** Two save paths must be maintained, and a change affecting both is two operations.

## Editing

### 9. One draft per file, independent of the editor on screen

**Decision:** Drafts live in a shared store keyed by story and entity. Editors only attach to them.

**Why:** Tying text to mounted components caused the most dangerous class of bug: a pending save could read the next tab's content and write it to the wrong file. Separate editors for one file could also overwrite each other.

**Cost:** A conflict always applies to the whole text of a file. Beats and notes have files of their own, so a conflict there leaves the scene's text alone.

### 10. Sweb never resolves a conflict on its own

**Decision:** When a text changes in its file during editing, autosave stops and the user chooses which text to keep. Failed saves and recovered copies are retained in the same way.

**Why:** Losing writing is worse than an extra decision. No automatic merge can know which version of a sentence is right.

**Cost:** Conflict handling needs visible UI, and an unresolved draft stays unsaved until someone looks at it.

## Safety and integration

### 11. Every story gets a private Git history

**Decision:** Sweb keeps a local repository per story, using `gix` and a fixed `Sweb` commit signature. Restoring adds new commits instead of rewriting history.

**Why:** An agent can change many files in one turn, and every change must be reversible. `gix` is pure Rust and needs no system Git. The fixed signature avoids touching the user's Git configuration and makes automatic commits easy to recognize.

**Cost:** Only the stable part of `gix` is used, so Sweb contains its own tree-building and index handling.

### 12. The agent server owns the conversation

**Decision:** Chat uses the session streaming endpoint and sends only the new message.

**Why:** The stateless endpoint used before rebuilt context from text alone, so the agent forgot its tool calls and results after every message.

**Cost:** This endpoint has no dedicated stop command, so stopping is a soft stop.

### 13. The backend is a library with thin shells

**Decision:** Backend logic lives in the `sweb` crate. The Tauri app only adds IPC and windowing, and a browser mock implements the same commands for UI work.

**Why:** Logic can be tested without a window, and the full UI can run in a normal browser.

**Cost:** The mock must be kept in step with the real commands.

## Interface

### 14. One writing desk, one text per scene

**Decision:** Everyday writing happens on one screen, and a scene has exactly one text. Earlier wording goes to the notes or is found in the history.

**Why:** Writing used to require a round trip through several views. The Git safety history covers most of what several versions per scene were needed for.

**Cost:** The older manuscript view remains as a secondary screen until there is a replacement for it.

### 15. The side panel shows one tab at a time

**Decision:** Chat and contextual tools share a single tabbed column with one close button.

**Why:** Stacked sections did not fit on small screens, and several nested collapse states were confusing.

**Cost:** Chat and context cannot be seen at the same time.

### 16. The tablet reads through the running app

**Decision:** A tablet opens a page that the desktop app serves in the home network. It can read the story, mark passages and correct paragraphs, nothing more.

**Why:** The story stays in one place. An app on the tablet with a synchronized copy would bring conflicting files and a second implementation of everything that touches them.

**Cost:** The computer must be awake with Sweb running, and there is no reading offline.

### 17. Remarks quote their passage instead of marking the text

**Decision:** What is marked while reading stands in a file beside the scene, with the paragraph as a quote. The scene's text holds no sign of it.

**Why:** Signs in the text would have to be kept out of the manuscript, the word count, reading aloud and every other editor, and a remark made on the tablet would conflict with writing on the computer. A quote can be read and ticked off without Sweb.

**Cost:** A passage that is rewritten completely loses its remark's place. The remark is then listed without one.
