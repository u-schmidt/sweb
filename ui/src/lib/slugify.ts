// Macht aus einem Titel einen menschenlesbaren Slug (nur [a-z0-9-]). War
// ursprünglich lokal in ChaptersPage (CreateChapterModal), hierher
// ausgelagert, damit ManuscriptView (Kapitel-Split, siehe
// docs/ux-workflow-notes.md) dieselbe Logik für neu erzeugte Kapitel-IDs
// nutzt statt sie ein zweites Mal zu schreiben.
export function slugify(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
