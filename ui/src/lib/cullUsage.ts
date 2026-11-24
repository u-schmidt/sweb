/** cullUsage — the list of images a story uses, as cull's usage list wants
 *  it (PUT /api/usage/sweb via sync_cull_usage): one entry per image and use,
 *  labelled the way Sweb names it ("Charakter Ada (Cover)"). Sorted, so an
 *  unchanged story gives an identical list and no new sync is needed. */

import type { ImageUse } from "./imageUsage";

export interface ImageUseEntry {
  hash: string;
  label: string;
}

export function usageEntries(usage: Map<string, ImageUse[]>, typeLabel: (type: string) => string): ImageUseEntry[] {
  const entries: ImageUseEntry[] = [];
  for (const [hash, uses] of usage) {
    for (const use of uses) {
      entries.push({ hash, label: `${typeLabel(use.type)} ${use.title}${use.cover ? " (Cover)" : ""}` });
    }
  }
  return entries.sort((a, b) => a.hash.localeCompare(b.hash) || a.label.localeCompare(b.label));
}
