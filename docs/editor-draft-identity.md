# Editor draft identity (step 1)

Branch: `codex/editor-draft-identity`, based on `codex/persistence-safety`.

The full editor now mounts a separate instance for each `(story path, entity key)` tuple. A scene-version key includes both scene and version ID. Body refs, debounce timers, save status, structured fields and navigation cleanup therefore belong to one target throughout their lifetime. Changing tabs flushes the departing full-editor draft to its original target; its cleanup cannot read the next tab's body. Body refs are updated synchronously on input, and consumed timers are cleared so unmount does not repeat an already-started timer save.

Inline manuscript prose and scene notes also have story/scene/version instance boundaries. The story content subtree remounts on a root change, protecting other local editing state from same-ID entities in different stories. Cursor and scroll bookmarks in the full editor use story-scoped keys.

Save acknowledgements carry the originating story path. App stores story data together with its path and ignores acknowledgements for another loaded story. A newly selected story is never rendered with the previous story's entities. Load requests are scoped to the selected root and request generation so late loads or stale watcher callbacks cannot install old data under a different root.

Ordinary ID lookup excludes scene versions and rejects ambiguity. Scene versions require an exact compound key, preventing bare `v1` or malformed compound identifiers from choosing an arbitrary version.

Validation: `npm test` passes 10 regression tests; TypeScript and the production Vite build pass. Tests execute the actual EditorView source in a controlled keyed-hook/timer harness with mocked IPC, plus the production identity, save-patch and load-scope helpers. They cover the original A → B → leave corruption sequence, pending saves during switches, identical IDs across stories, versions across scenes, late completions and structured beats/prose/notes seeding. They are not a full browser or native-app interaction test.

This step isolates identity. It does not yet provide a shared draft store, recovery after failed saves or restart, serialized writes to one file, or revision/conflict handling. Those remain the next steps; all editing surfaces still use their existing save behavior.
