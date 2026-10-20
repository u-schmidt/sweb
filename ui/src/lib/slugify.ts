// Macht aus einem Titel einen menschenlesbaren Slug (nur [a-z0-9-]). War
// ursprünglich lokal in ChaptersPage (CreateChapterModal), hierher
// ausgelagert, damit ManuscriptView (Kapitel-Split, siehe
// docs/ux-workflow-notes.md) dieselbe Logik für neu erzeugte Kapitel-IDs
// nutzt statt sie ein zweites Mal zu schreiben.
// Umlaute werden umschrieben statt verschluckt ("größer" -> "groesser", nicht
// "gr-er"), sonstige Akzente fallen weg ("Café" -> "cafe").
export function slugify(s: string): string {
  return s
    .normalize("NFC")
    .toLowerCase()
    .trim()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
