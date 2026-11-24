/** glossaryPromote — turning a glossary entry into a real character, place or
 *  concept. Shared by the Glossar page and the pickers in the Kontext card,
 *  so both promote the same way: create the entity with the entry's
 *  description as its text, then remove the entry from the glossary. */

import { invoke } from "../runtime/tauri";
import { categoryOfHeading, parseGlossary, serializeGlossary, type GlossaryCategory, type ParsedGlossary } from "./glossary";
import type { Entity } from "../types";

// Target type per promotion, with the id prefix the entity pages use and the
// view to jump to afterwards.
export const PROMOTE_TARGETS = {
  character: { prefix: "char", view: "characters" },
  location: { prefix: "loc", view: "locations" },
  concept: { prefix: "concept", view: "concepts" },
} as const;
export type PromoteType = keyof typeof PROMOTE_TARGETS;

// What an entry of each fixed category becomes (see glossary.ts).
export const CATEGORY_PROMOTE_TYPE: Record<GlossaryCategory, PromoteType> = {
  people: "character",
  terms: "concept",
  places: "location",
};

// The type an entry under this heading becomes: fixed by its category, and
// only guessed for an own category (any other heading).
export function promoteTypeForSection(heading: string): PromoteType {
  const category = categoryOfHeading(heading);
  return category ? CATEGORY_PROMOTE_TYPE[category] : promoteTypeForHeading(heading);
}

// For own categories only a guess, from the heading's wording: German compounds
// ("Nebenpersonen", "Handlungsorte") count, English words that merely contain
// the letters ("Sports", "Personal") don't.
export function promoteTypeForHeading(heading: string): PromoteType {
  const h = heading.toLowerCase();
  if (/personen|(^|[^\p{L}])(person|people|characters?)(?!\p{L})/u.test(h)) return "character";
  if (/orte(?!\p{L})|(^|[^\p{L}])(ort(e|s\p{L}*|schaft\p{L}*)?|places?|locations?)(?!\p{L})/u.test(h)) return "location";
  return "concept";
}

// The story's glossary document, if it has one.
export function glossaryDocument(entities: Entity[]): Entity | undefined {
  const story = entities.find((e) => e.type === "story");
  return story?.glossary
    ?.map((id) => entities.find((e) => e.type === "document" && e.id === id))
    .find((doc): doc is Entity => !!doc);
}

export interface GlossaryCandidate {
  sectionIndex: number;
  itemIndex: number;
  name: string;
  description: string;
}

// Entries from the sections that hold this type ("Personen" for characters).
export function glossaryCandidates(parsed: ParsedGlossary, type: PromoteType): GlossaryCandidate[] {
  const out: GlossaryCandidate[] = [];
  parsed.sections.forEach((section, sectionIndex) => {
    if (promoteTypeForSection(section.heading) !== type) return;
    section.items.forEach((item, itemIndex) => {
      if (item.kind === "entry" && item.name.trim()) out.push({ sectionIndex, itemIndex, name: item.name.trim(), description: item.description.trim() });
    });
  });
  return out;
}

// The glossary text without one entry.
export function glossaryWithout(body: string, sectionIndex: number, itemIndex: number): string {
  const parsed = parseGlossary(body);
  const sections = parsed.sections.map((s, i) =>
    i === sectionIndex ? { ...s, items: s.items.filter((_, j) => j !== itemIndex) } : s,
  );
  return serializeGlossary(parsed.preamble, sections);
}

// Creates the entity with the entry's description as its text. Removing the
// entry from the glossary is the caller's step, through its glossary draft.
export async function createFromGlossary(args: {
  storyPath: string;
  storySlug: string;
  type: PromoteType;
  id: string;
  title: string;
  description: string;
}): Promise<void> {
  const { storyPath, storySlug, type, id, title, description } = args;
  await invoke("create_entity", { path: storyPath, entityType: type, id, story: storySlug, title });
  await invoke("update_entity", {
    path: storyPath,
    entity: { type, id, story: storySlug, title, images: [] },
    body: description ? `\n# ${title}\n\n${description}\n` : `\n# ${title}\n`,
  });
}
