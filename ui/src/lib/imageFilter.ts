/** imageFilter — Filter und Sortierung für die Bilder-Seite. Rein funktional,
 *  damit es ohne UI testbar bleibt (tests/image-filter.test.cjs). */

import type { PoolImage } from "../types";
import type { ImageUse } from "./imageUsage";

// "story": nur Bilder, die irgendwo in der Story hängen. "unused": nur Bilder
// aus dem Pool, die noch nirgends hängen (Material für neue Zuordnungen).
// "pool": alles.
export type ImageScope = "story" | "unused" | "pool";
export type ImageSort = "newest" | "oldest" | "name" | "uses";

export interface ImageFilter {
  scope: ImageScope;
  // Entitätstypen ("character", "location" …). Leer = alle. Ein Bild passt,
  // wenn es an mindestens einem Eintrag eines dieser Typen hängt.
  types: string[];
  // Freitext: passt auf den Dateinamen oder den Titel eines Eintrags, an dem
  // das Bild hängt ("Ben" findet alle Bilder, die bei Ben hängen).
  query: string;
}

function normalize(text: string): string {
  return text.toLocaleLowerCase("de").normalize("NFD").replace(/[̀-ͯ]/g, "");
}

type ExtraText = (img: PoolImage) => string | null | undefined;

function searchTextOf(img: PoolImage, usage: Map<string, ImageUse[]>, extraText?: ExtraText): string {
  return normalize([img.filename, ...(usage.get(img.hash) ?? []).map((use) => use.title), extraText?.(img) ?? ""].join(" "));
}

// The searchable text of every image, prepared once (file name, titles of the
// entries it hangs on, and `extraText` such as cull's prompt).
export function buildSearchText(images: PoolImage[], usage: Map<string, ImageUse[]>, extraText?: ExtraText): Map<string, string> {
  return new Map(images.map((img) => [img.hash, searchTextOf(img, usage, extraText)]));
}

// `extraText` adds searchable text per image, e.g. cull's prompt while cull is
// on. `searchText` (from buildSearchText) saves preparing it on every call.
export function filterImages(
  images: PoolImage[],
  usage: Map<string, ImageUse[]>,
  filter: ImageFilter,
  extraText?: ExtraText,
  searchText?: Map<string, string>,
): PoolImage[] {
  const words = normalize(filter.query).split(/\s+/).filter(Boolean);
  return images.filter((img) => {
    const uses = usage.get(img.hash) ?? [];
    if (filter.scope === "story" && uses.length === 0) return false;
    if (filter.scope === "unused" && uses.length > 0) return false;
    if (filter.types.length > 0 && !uses.some((use) => filter.types.includes(use.type))) return false;
    if (words.length === 0) return true;
    const haystack = searchText?.get(img.hash) ?? searchTextOf(img, usage, extraText);
    return words.every((word) => haystack.includes(word));
  });
}

function stem(filename: string): string {
  return filename.replace(/\.[^.]+$/, "");
}

export function sortImages(images: PoolImage[], usage: Map<string, ImageUse[]>, sort: ImageSort): PoolImage[] {
  const uses = (img: PoolImage) => usage.get(img.hash)?.length ?? 0;
  const sorted = [...images];
  switch (sort) {
    case "newest":
      return sorted.sort((a, b) => b.created_at - a.created_at);
    case "oldest":
      return sorted.sort((a, b) => a.created_at - b.created_at);
    case "name":
      // Ohne Endung vergleichen: sonst landet "bild-2.png" vor "bild.png",
      // weil "-" und "." unterschiedlich gewichtet werden.
      return sorted.sort((a, b) => stem(a.filename).localeCompare(stem(b.filename), "de", { numeric: true }) || a.filename.localeCompare(b.filename, "de"));
    case "uses":
      return sorted.sort((a, b) => uses(b) - uses(a) || b.created_at - a.created_at);
  }
}

// Wie viele Bilder hängen an Einträgen je Typ (für die Typ-Schalter).
export function countByType(images: PoolImage[], usage: Map<string, ImageUse[]>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const img of images) {
    const types = new Set((usage.get(img.hash) ?? []).map((use) => use.type));
    for (const type of types) counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return counts;
}
