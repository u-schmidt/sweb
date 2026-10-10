# Shared text editors (step 4)

Branch: `codex/shared-text-editors`, based on `codex/editor-revision-guards`.

## Changes

Existing-file text editing now uses the same story/entity draft identity and guarded `update_entity_body` command across the full editor, inline manuscript prose in both chapter and manuscript views, scene-version sidebar notes, chapter notes, context-card descriptions, World-Lore/Guidelines Markdown modals, and the glossary's raw editor and entry edits.

`useEntityDraft` connects each mounted surface to the shared draft store, configures a revision-aware writer, observes loaded body/revision pairs, and flushes the departing identity on unmount. A failed save retains text and its error after switching views or closing a modal. Successful disk saves remain acknowledged even if the subsequent refresh fails. The old unused `useEntityCrud.saveBody` path has been removed.

Inline feedback distinguishes pending, saving, saved, failed and conflicted drafts and offers save/retry and external-text inspection. Feedback remains visible in preview mode and collapsed manuscript cards. Conflict choices apply to the whole body file, even when the surface edits one section; the UI states that explicitly. Recovery failures remain visible without discarding the in-session draft.

Command/Ctrl+S now requests saving all configured drafts of the selected story. Unopened recovery copies without a writer wait until opened; conflict guards continue to prevent automatic overwrites. The header's retained-draft list includes drafts originating in the migrated surfaces.

## Scene sections

Prose, notes and the full structured scene fields project one whole-version draft. Input events replace only their own field in the latest snapshot, rather than joining stale sibling fields captured at render time. This protects simultaneous prose/notes edits and shared changes received before a component rerenders.

The editable-section helpers strip only known separator padding, preserving typed spaces and newlines. Replacing a field leaves the other sections of the current draft unchanged, including their formatting. Missing notes sections are appended only when content is entered. Bodies outside the recognized convention remain read-only inline and can be edited in the full editor. The structured editor uses line offsets from the actual current body rather than assuming all separators were normalized.

## Remaining scope

Structural and metadata commands retain their prior APIs; they are the next step. Context-card metadata saves first flush their shared text draft and use that current body, so role/status saves no longer cancel the text debounce or send an older body prop. This does not make metadata changes revision-guarded or transactional.

Promoting glossary entries and creating/deleting entities can involve multiple structural operations; promotion's new-entity initialization remains on the existing creation workflow. This step does not make those operations atomic or recoverable. Read-only views outside the migrated editors can continue to show the last loaded file body until a successful save refreshes them.

Recovery storage and optimistic revision-check limitations remain as documented in `editor-draft-recovery.md` and `editor-revision-guards.md`. Arbitrary external processes still do not participate in Sweb's in-process write lock.

## Validation

- 47 UI regression tests pass (11 added here). Tests execute the production hook, draft controller and editor components with controlled hooks/timers and mocked IPC. They cover simultaneous prose/notes edits, failed saves through collapse/navigation/reopen, story/version switching, metadata conflicts, modal-close failure recovery, refresh failures, whitespace and separator preservation, actual line offsets, story-scoped saving, and full-editor events using the latest inline draft before rerender.
- TypeScript and the production Vite build pass. The existing bundle-size warning remains.
- A browser walkthrough against the fixture-only mock verified manuscript prose appearing in the full editor, full-editor notes appearing in the scene sidebar, and sidebar note edits returning to the full editor with prose and beats intact. A trailing prose space survived. No browser console errors were reported. Screenshot: `shared-editors-preview.png` in this chat's Sweb review artifacts.

No backend code or real story files were changed. Browser validation used the in-memory fixture, not the native desktop filesystem IPC.
