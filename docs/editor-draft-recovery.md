# Editor draft retention and recovery (step 2)

Branch: `codex/editor-draft-recovery`, based on `codex/editor-draft-identity`.

The full editor now uses a shared draft store keyed by story path and entity key. Its text, pending status, errors and observed external changes outlive the mounted editor. Navigating away attempts to flush the draft, but a failed save retains the latest text and error for reopening and retry. The app header shows unsaved drafts for the selected story and opens a retained draft, prioritizing errors and conflicts. The editor distinguishes pending, saving, saved, failed and conflicted states and offers Save now, Command/Ctrl+S and retry.

Each draft allows only one write at a time. If text changes during a write, the latest text is written afterward; intermediate edits are coalesced. Concurrent flush requests join the same work. A write failure preserves the latest text, including edits made after the failed attempt started, and cancels scheduled retries until another edit or explicit retry/navigation flush.

Unsaved drafts are copied to localStorage on each change, with their saved base and error. Opening an existing story discovers its recovery copies before individual editors are opened. Successful saving removes the copy. A recovery copy whose base differs from the loaded file is retained as a conflict without automatic writes. Observed external changes also pause background draft autosaves; adopting the external text or explicitly keeping the local text resolves the pending choice. Storage failures are displayed in the editor and do not discard the in-memory draft.

## Scope and remaining work

This applies to EditorView, including generic entity bodies and structured scene-version beats/prose/notes. Inline manuscript and notes cards still use their existing save logic; migrating those surfaces is a later step. This change does not implement backend revision guards or make external-change detection race-free. An already-started write cannot be cancelled when an external change is observed, and an external change not yet observed can still be overwritten. Revision checks are the next step.

Recovery depends on available localStorage, its capacity and the app retaining its storage. Copies are local to this app installation and are not a filesystem backup. Recovery discovery after restart currently covers entities still present in the loaded story; deleted or renamed entities do not have a separate recovery browser. In-session entries remain retained. Frontmatter and structural edits are outside this draft store.

## Validation

`npm test`: 23 passing tests. The draft-store tests cover serialized writes, coalescing, edits during failures, reopening, restart recovery, conflicting disk content, storage quota errors, reverting during a write, recovery discovery and background external changes. The editor identity tests execute the actual EditorView source with a controlled hook/timer harness and mocked IPC, including failed-save navigation and retry. These are not native-app or full React DOM interaction tests.

`npx tsc --noEmit` and the production Vite build pass. Vite reports the existing warning about a bundle exceeding 500 kB. No backend changes or real story files were made in this step.
