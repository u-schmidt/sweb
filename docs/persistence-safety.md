# Persistence safety foundations

Branch: `codex/persistence-safety`.

## File writes

All Markdown writes in `writer.rs` go through `persistence.rs` and write into the existing file. The file itself is kept: its extended attributes (Finder tags and comments), creation date, permissions, hard links and symlinks survive a save, and sync clients see an ordinary modification. Nothing is renamed over the target and no temporary or recovery files are created in the story folder. New files use exclusive creation, so a concurrently appearing file is never overwritten. Only plain file I/O is required; exFAT and FAT32 volumes are supported.

A write overwrites from the start of the file and trims it afterwards, so the file is never empty in between. A write that fails, for example on a full volume, restores the original content from memory and reports the error. Read-only files are refused unchanged. Filesystems that do not implement fsync are tolerated.

Batch saves carry, for every file, the bytes its replacement was prepared from. Before the first write every file must still have exactly those bytes, otherwise nothing is written. Each file is compared once more immediately before its own write; a change found there stops the batch and restores the files it already wrote. A file that was changed again after the batch wrote it is kept and reported. The instant between the last comparison and the write cannot be closed on a plain filesystem; this applies to single saves too.

Limits: this is not atomic replacement. A crash or power loss in the middle of a write can leave that one file with mixed old and new content, and an interrupted batch can be partially applied. Unsaved editor text is retained separately by the draft store. Git checkpoints are the recovery path for everything else.

## Identity

Ordinary entities share one global ID namespace. Scene versions use `(scene, id)` and may reuse `v1` in different scenes. Save and delete operations reject ambiguous targets. Saves also reject a mismatched entity type; direct writes reject changes to an existing file's identity. New ordinary entities check IDs across type folders and arbitrary recursive paths. New versions check their compound identity, independent of filename. Batch version saves use the parsed file path rather than guessing a root filename.

`Entity::entity_type()` derives the type from the enum variant, including entities deserialized from IPC where the skipped Common field is empty. IDs used to build new paths cannot contain path separators, control characters, or dot traversal components.

Existing duplicate IDs are reported, not automatically renamed. External writers remain able to introduce duplicates. These checks do not provide cross-process transactions against another editor changing files between lookup and publication.

## Watching

A burst accumulates all relevant paths, deduplicated. Both ends of renames are included; an atomic rename from a temporary file (as other editors perform) also includes its Markdown destination. The Tauri callback patches the complete batch while holding the cache lock, then emits one notification. Directory changes, uncertain notifications, overflow/rescan flags and watcher errors request a full cache rescan. Continuous events flush within one second rather than postponing delivery indefinitely; pending paths are delivered on shutdown.

Native canonical paths are normalized to the selected root spelling so path aliases do not create duplicate/stale cache entries. Ordinary atomic-save renames retain precise per-file patching instead of forcing a full story scan. Native watcher tests complement deterministic event/cache tests; native event aggregation varies by operating system.

## Metadata

Entity saves merge schema-owned fields into the existing YAML mapping. Unknown custom keys and their nested values survive. Clearing optional schema fields removes them instead of reviving old values. Extra fields inside character relationships survive when their target matches uniquely. Dedicated event updates preserve untouched fields such as images and creation date. Frontmatter setters modify only the delimited YAML mapping, preserving similarly named body or nested custom keys.

YAML comments, formatting and scalar presentation may be normalized by serialization. Known model fields remain owned by the schema. These changes do not yet add revision/conflict checks for stale known-field updates or repair the React draft/navigation problems from the review.

## Metadata saves and text

`update_entity` without a body and `update_entities_batch` are metadata saves: they keep everything after the closing frontmatter delimiter byte for byte and never take text from the UI, whose cached copy may be older than the file. A single save is refused if the file changes between reading and replacing it. Text changes go through the revision-checked `update_entity_body`; only the initialization of a newly promoted glossary entity passes a body to `update_entity`. Files without a closing `---` are refused by text and metadata saves alike. A failed batch rollback keeps, and reports, a file that was changed again in the meantime.

## Validation

- 201 Rust tests and 55 UI tests pass; Tauri `cargo check --locked --offline` passes.
- APFS probe: after a text and a metadata save the file kept its inode, creation date, extended attributes and hard link; a symlinked file was saved through its link.
- exFAT and FAT32 disk images: text save, metadata save, batch, and creation of a character and a scene all succeeded with no stray files.
- Completely full exFAT and FAT32 volumes: an oversized save returned "No space left on device" and the original content was intact; a shorter save then succeeded.
- Not tested: network shares, Nextcloud/Google Drive synced folders, Windows, power loss, and the desktop app itself.
- `git diff --check` passed.

Existing compiler warnings in graph/images and the unused `find_chain_beginning` helper predate this branch.
