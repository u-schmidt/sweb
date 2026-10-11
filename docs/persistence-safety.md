# Persistence safety foundations

Branch: `codex/persistence-safety`.

## File writes

All Markdown writes in `writer.rs` stage their complete contents beside the destination, preserve its permission bits, sync the staged file, and publish it atomically. Existing read-only files, directories and symlinks are rejected rather than silently replaced. New files use no-clobber hard-link publication, so a concurrently appearing destination is not overwritten. The filesystem must support hard links for creation. Unix parent directories are synced after publication.

A write or sync error before publication leaves the original file intact. A directory-sync error after publication is reported even though the new contents may already be visible; callers must invalidate their cached state and retain the draft.

Batch saves resolve every target, reject duplicate targets, render every replacement and create synced recovery copies before changing live files. Runtime commit failures attempt rollback, including the failing target. Rollback errors name affected files and retained recovery copies instead of claiming success. Interrupted batches may leave `.sweb-recovery-*` files beside the originals; these contain original contents for manual recovery. Inspect their frontmatter identity before restoring them. They are not Markdown entities and are not loaded into the story.

This is atomic replacement per file, not a multi-file filesystem transaction or automatic crash recovery. Existing structural create/delete/repoint workflows still consist of multiple operations; consolidating these into recoverable structural actions belongs to the agreed saving-workflow work.

## Identity

Ordinary entities share one global ID namespace. Scene versions use `(scene, id)` and may reuse `v1` in different scenes. Save and delete operations reject ambiguous targets. Saves also reject a mismatched entity type; direct writes reject changes to an existing file's identity. New ordinary entities check IDs across type folders and arbitrary recursive paths. New versions check their compound identity, independent of filename. Batch version saves use the parsed file path rather than guessing a root filename.

`Entity::entity_type()` derives the type from the enum variant, including entities deserialized from IPC where the skipped Common field is empty. IDs used to build new paths cannot contain path separators, control characters, or dot traversal components.

Existing duplicate IDs are reported, not automatically renamed. External writers remain able to introduce duplicates. These checks do not provide cross-process transactions against another editor changing files between lookup and publication.

## Watching

A burst accumulates all relevant paths, deduplicated. Both ends of renames are included; an atomic rename from a temporary file also includes its Markdown destination. The Tauri callback patches the complete batch while holding the cache lock, then emits one notification. Directory changes, uncertain notifications, overflow/rescan flags and watcher errors request a full cache rescan. Continuous events flush within one second rather than postponing delivery indefinitely; pending paths are delivered on shutdown.

Native canonical paths are normalized to the selected root spelling so path aliases do not create duplicate/stale cache entries. Ordinary atomic-save renames retain precise per-file patching instead of forcing a full story scan. Native watcher tests complement deterministic event/cache tests; native event aggregation varies by operating system.

## Metadata

Entity saves merge schema-owned fields into the existing YAML mapping. Unknown custom keys and their nested values survive. Clearing optional schema fields removes them instead of reviving old values. Extra fields inside character relationships survive when their target matches uniquely. Dedicated event updates preserve untouched fields such as images and creation date. Frontmatter setters modify only the delimited YAML mapping, preserving similarly named body or nested custom keys.

YAML comments, formatting and scalar presentation may be normalized by serialization. Known model fields remain owned by the schema. These changes do not yet add revision/conflict checks for stale known-field updates or repair the React draft/navigation problems from the review.

## Metadata saves and text

`update_entity` without a body and `update_entities_batch` are metadata saves: they keep everything after the closing frontmatter delimiter byte for byte and never take text from the UI, whose cached copy may be older than the file. A single save is refused if the file changes between reading and replacing it. Text changes go through the revision-checked `update_entity_body`; only the initialization of a newly promoted glossary entity passes a body to `update_entity`. Files without a closing `---` are refused by text and metadata saves alike. A failed batch rollback keeps, and reports, a file that was changed again in the meantime.

## Validation

- 189 Rust tests passed, including 20 new regression tests.
- Tauri `cargo check --locked --offline` passed.
- OS-enforced 200-byte file-size limit: saving 10,000 characters returned an error and kept the original file intact; no temporary file remained.
- Native macOS watcher probe: disposable burst-created and renamed files were covered through notifications/full-rescan fallback.
- `git diff --check` passed.

Existing compiler warnings in graph/images and the unused `find_chain_beginning` helper predate this branch.
