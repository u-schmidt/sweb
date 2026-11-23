# Ideas and open points

Ideas that are not built yet, with enough context to pick them up later. Decisions that were made live in [decisions.md](decisions.md); current behavior in [architecture.md](architecture.md).

## From the October 2026 save-safety branch

In October 2026 a branch explored a much stricter save model (four commits, about 3,500 lines). It never reached `main`, and `main` has since moved a different way: in-place writes, whole-file hash conflicts and Git checkpoints as the recovery path (decisions 5, 6 and 10). The code would no longer apply. The ideas below are what was worth keeping.

### Field-wise metadata apply

Metadata forms (character, location, concept, chapter) would use explicit **Anwenden** / **Abbrechen** instead of autosave. Apply sends the form's opening state and the proposed state; the backend compares only the changed fields with the file on disk.

- A newer body or an edit to an unrelated field survives. Only a concurrent change to the *same* field is a conflict.
- On a conflict the form shows the current value beside the draft, with "take current state, keep my edits": edited fields stay, untouched fields refresh.
- Lists such as images and relationships count as one field.

Today any change to the file makes the whole file a conflict (decision 8). Field-wise comparison would remove most of those conflicts for metadata, at the cost of a second conflict model next to the text drafts.

### Minimal frontmatter edits

Rewrite only the lines of the changed fields, so untouched values keep their exact spelling (`1.10`, `0x1F`), comments and line endings; append new fields. Verify that the edited frontmatter parses to exactly the intended mapping, and fall back to full serialization when it does not (for example a multi-line value). This one is independent of the rest and would be useful on its own: today serialization can normalize formatting and drops YAML comments that someone wrote in Obsidian.

### Undo for the last change

A header action "Metadaten rückgängig" / "Strukturänderung rückgängig" for the most recent change only. Before each change, a recovery record with the exact before/after contents of every touched file is written to a hidden folder in the story. Undo is offered only while the files still equal the recorded after-state, so a later edit is never silently overwritten.

Today the recovery path is restoring a whole Git checkpoint. A single-step undo would be much lighter for "oops, I just deleted the wrong scene". Open questions from the branch: the records were never cleaned up, and they must stay out of checkpoints and the entity scan.

### Review before structural changes

Structural operations (create/delete, chapter split, moving scenes, reordering, event assignment, glossary promotion) go through prepare → review → apply. Preparing runs the change on a private copy and lists the affected files and fields; Cancel leaves the story untouched and keeps the form.

Useful rules from that planner, regardless of whether a review screen comes back:

- Reject changes that would create a new cycle in an `after` chain, a duplicate chapter owner or an invalid `order` entry, but don't silently repair existing problems.
- Moving a scene reconciles chapter ownership and order in one step; deleting a chapter reconnects its successor.
- An existing duplicate ID should only block operations on that entity, not every unrelated change.
- Non-UTF-8 Markdown files are never entities or write targets, and symlinked Markdown is refused.

### Smaller point from review

If undo comes back: when the newest record's file was deleted, offer nothing instead of showing an error. (The other review finding, refusing saves to a file with no closing `---`, is already handled on `main` in `writer.rs`.)
