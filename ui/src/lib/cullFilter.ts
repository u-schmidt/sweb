/** cullFilter — the optional cull filters on the Bilder page (project,
 *  collection, minimum stars, minimum AI grade) and the sort orders that use
 *  cull's ratings. Pure functions, tested in tests/cull-filter.test.cjs. */

import type { PoolImage } from "../types";

// What cull knows about one image (see src/cull.rs).
export interface CullImage {
  hash: string;
  cull_id: number;
  archived?: boolean;
  project: string | null;
  rating: number | null; // 1–5 stars, set by the author
  grade: number | null; // 1–10, cull's AI grade
  collections: string[];
  prompt: string | null;
  model: string | null;
  // cull's AI evaluation behind `grade`: critique text and scores per aspect.
  critique: string | null;
  grade_prompt: number | null;
  grade_quality: number | null;
  grade_coherence: number | null;
  grade_guidance: number | null; // only for images made from an edit hint
}

export interface CullData {
  images: CullImage[];
  projects: string[];
  collections: string[];
}

export interface CullFilter {
  projects: string[]; // empty = all; several combine with "or"
  collections: string[]; // empty = all; several combine with "or"
  minStars: number; // 0 = all; otherwise only rated images with at least this many
  minGrade: number; // 0 = all
}

export const NO_CULL_FILTER: CullFilter = { projects: [], collections: [], minStars: 0, minGrade: 0 };

export function cullFilterActive(filter: CullFilter): boolean {
  return filter.projects.length > 0 || filter.collections.length > 0 || filter.minStars > 0 || filter.minGrade > 0;
}

// Partition the browsing candidates without dropping unknown images or changing
// the full image list used to resolve story attachments.
export function splitCullArchive(images: PoolImage[], cull: Map<string, CullImage>): { active: PoolImage[]; archived: PoolImage[] } {
  if (!cull.size) return { active: images, archived: [] };
  const active: PoolImage[] = [];
  const archived: PoolImage[] = [];
  for (const image of images) {
    (cull.get(image.hash)?.archived ? archived : active).push(image);
  }
  return { active: archived.length ? active : images, archived };
}

// While any cull filter is active, images cull doesn't know drop out.
export function applyCullFilter(images: PoolImage[], cull: Map<string, CullImage>, filter: CullFilter): PoolImage[] {
  if (!cullFilterActive(filter)) return images;
  return images.filter((img) => {
    const info = cull.get(img.hash);
    if (!info) return false;
    if (filter.projects.length > 0 && !(info.project && filter.projects.includes(info.project))) return false;
    if (filter.collections.length > 0 && !info.collections.some((c) => filter.collections.includes(c))) return false;
    if (filter.minStars > 0 && !(info.rating !== null && info.rating >= filter.minStars)) return false;
    if (filter.minGrade > 0 && !(info.grade !== null && info.grade >= filter.minGrade)) return false;
    return true;
  });
}

// "Best first": the author's stars overrule the AI grade, so stars decide and
// the grade only orders images with the same number of stars. Unknown values
// go last; the newest image wins a tie.
export function sortByCull(images: PoolImage[], cull: Map<string, CullImage>, sort: "best" | "grade"): PoolImage[] {
  const stars = (img: PoolImage) => cull.get(img.hash)?.rating ?? -1;
  const grade = (img: PoolImage) => cull.get(img.hash)?.grade ?? -1;
  return [...images].sort((a, b) =>
    (sort === "best" ? stars(b) - stars(a) : 0) || grade(b) - grade(a) || b.created_at - a.created_at,
  );
}

// How many images of `images` fall into each project / collection (for the
// counts in the dropdowns).
export function countCull(images: PoolImage[], cull: Map<string, CullImage>): { projects: Map<string, number>; collections: Map<string, number> } {
  const projects = new Map<string, number>();
  const collections = new Map<string, number>();
  for (const img of images) {
    const info = cull.get(img.hash);
    if (!info) continue;
    if (info.project) projects.set(info.project, (projects.get(info.project) ?? 0) + 1);
    for (const c of info.collections) collections.set(c, (collections.get(c) ?? 0) + 1);
  }
  return { projects, collections };
}
