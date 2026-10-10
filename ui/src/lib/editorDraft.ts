import type { StoryData } from "../types";

/** JSON tuples avoid collisions between story paths and scene/version keys. */
export function editorDraftKey(storyPath: string, entityId: string): string {
  return JSON.stringify([storyPath, entityId]);
}

export interface StorySnapshot {
  path: string;
  data: StoryData;
}

/** A late save may update its story, never another story with the same body key. */
export function patchDraftSave(
  snapshot: StorySnapshot | null,
  path: string,
  bodyKey: string,
  body: string,
  modifiedAt: string,
  revision: string,
): StorySnapshot | null {
  if (!snapshot || snapshot.path !== path) return snapshot;
  return {
    ...snapshot,
    data: {
      ...snapshot.data,
      bodies: { ...snapshot.data.bodies, [bodyKey]: body },
      revisions: { ...snapshot.data.revisions, [bodyKey]: revision },
      modified_at: { ...snapshot.data.modified_at, [bodyKey]: modifiedAt },
    },
  };
}

/** Bind asynchronous loads to both the selected story and their request order. */
export class StoryLoadScope {
  private path: string | null = null;
  private generation = 0;

  select(path: string): void {
    if (path !== this.path) { this.path = path; this.generation++; }
  }

  begin(path: string): number | null {
    if (path !== this.path) return null;
    return ++this.generation;
  }

  isCurrent(path: string, generation: number): boolean {
    return path === this.path && generation === this.generation;
  }
}
