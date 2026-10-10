# Editor file revisions and conflicts (step 3)

Branch: `codex/editor-revision-guards`, based on `codex/editor-draft-recovery`.

## Behavior

Every loaded entity includes a SHA-256 revision of the exact file bytes read by the parser. The revision covers body, frontmatter, comments and newline formatting; the display timestamp is not used as a concurrency token. Story loads and cache patches carry this revision together with the parsed entity and body.

The full editor uses a dedicated `update_entity_body` command with a mandatory expected revision. The backend resolves the exact identity, validates it against the file, checks its current revision, stages the new text, and compares the original bytes again immediately before atomic replacement. A changed file is rejected with its current body and revision. A deleted, unparseable, ambiguous or reidentified target fails without recreation or modification. Missing frontend revisions also prevent saving.

Text saves retain the frontmatter prefix byte for byte and replace only the body. Stale entity metadata sent by the UI cannot replace current fields, and text saves cannot repoint scene/chapter chains. A delimiter at EOF receives the newline necessary to separate the new body.

A shared persistence mutex serializes Sweb's staged replacements, creations and batches. Two guarded writes using the same old revision cannot both succeed. This serializes publication, not every structural operation's earlier reads or file deletions.

## Draft workflow

The draft store owns the expected revision and advances it only on a successful save acknowledgement. Queued edits use the acknowledged revision of the preceding write. Recovery copies also store their base revision; metadata-only changes after restart therefore pause autosave. Copies from the previous step without a revision are retained conservatively as conflicts when opened against a revised backend.

Backend conflicts keep the latest local draft and pause automatic writes, including navigation flushes. The editor provides an external-text preview. Adopting the external version replaces the draft; choosing to save the local text uses the supplied current revision and preserves current frontmatter. Another external change before that retry produces a new conflict. Missing/deleted targets retain the draft with a readable save error.

Watcher observations that arrive before a save acknowledgement are matched against the acknowledged hash. This avoids mistaking a normalized body echo for an external change and stops queued edits when the observed hash differs. Metadata-only changes are handled even when the parsed body has not changed.

The browser mock exposes the same command and conflict shape, using an opaque entity/body token in place of native file hashes.

## Limits

These are optimistic checks. External applications do not share Sweb's in-process mutex. Portable filesystem rename has no compare-and-swap condition, so an external writer can still change or delete the target in the narrow interval between the final comparison and rename. This is not a guarantee of race-free coordination with arbitrary external processes. Protecting that interval requires a coordinated external-writing protocol or a different storage design.

This step covers the full EditorView, including its structured scene fields. Inline manuscript/notes editors and structural commands still use their prior APIs. Migrating all text surfaces to this guarded draft workflow is the next step. Recovery storage remains subject to the limits documented in `editor-draft-recovery.md`.

## Validation

- 196 Rust tests pass, including stale body/metadata/formatting revisions, exact frontmatter preservation, guarded retry, deleted/reidentified targets, concurrent guarded writers and a deterministic external change injected after staging.
- 36 UI regression tests pass, covering revision acknowledgement, backend conflicts and repeated retry conflicts, metadata-only changes, restart recovery, watcher/receipt ordering, normalized echoes, queued edits and browser mock behavior.
- TypeScript, Tauri compilation and the production Vite build pass. Existing Rust warnings and Vite's bundle-size warning remain.

Tests use temporary fixtures and mocked editor hooks/IPC; no real story files were changed. The validation does not include a native desktop UI walkthrough.
