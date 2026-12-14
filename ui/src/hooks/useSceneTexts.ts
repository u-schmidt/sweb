/** Drafts for what belongs to a scene besides its text: beats and notes, which
 *  have files of their own, and the summary, a field of the scene. They share the
 *  draft store with every other text, so unsaved input survives navigation and
 *  restarts in the same way. */

import { invoke } from "../runtime/tauri";
import { scenePartKey, type SideText } from "../lib/sceneText";
import type { Entity } from "../types";
import { useEntityDraft } from "./useEntityDraft";

interface SideTextArgs {
  storyPath: string;
  // null without an open scene: an idle draft that nothing writes to.
  scene: Entity | null;
  part: SideText;
  bodies: Record<string, string>;
  revisions: Record<string, string>;
  onReload: () => Promise<void>;
  onContentSaved: (storyPath: string, bodyKey: string, body: string, modifiedAt: string, revision: string) => void;
}

export function useSideTextDraft({ storyPath, scene, part, bodies, revisions, onReload, onContentSaved }: SideTextArgs) {
  const key = scene ? scenePartKey(scene.id, part) : "";
  const sceneId = scene?.id;
  return useEntityDraft({
    storyPath,
    entityKey: key,
    entity: scene,
    body: bodies[key] ?? "",
    // "" says that there is no file yet; the first save creates it.
    revision: revisions[key] ?? "",
    onReload,
    save: async (body, expectedRevision) => {
      const receipt = await invoke<{ revision: string; modified_at: string }>("update_entity_body", {
        path: storyPath, entity: { type: `scene-${part}`, scene: sceneId }, body, expectedRevision,
      });
      // A file that came or went changes the story's entries, not only a text.
      if (!expectedRevision || !receipt.revision) void onReload().catch(() => {});
      else onContentSaved(storyPath, key, body, receipt.modified_at, receipt.revision);
      return receipt.revision;
    },
  });
}

/** The revision of a summary is the summary itself: the backend compares fields. */
export function useSummaryDraft({ storyPath, scene, onReload }: { storyPath: string; scene: Entity; onReload: () => Promise<void> }) {
  const stored = scene.summary ?? "";
  return useEntityDraft({
    storyPath,
    entityKey: scenePartKey(scene.id, "summary"),
    entity: scene,
    body: stored,
    revision: stored,
    onReload,
    save: async (body, expectedRevision) => {
      const summary = body.trim() ? body : "";
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...scene, summary: summary || undefined },
        base: { ...scene, summary: expectedRevision || undefined },
      });
      void onReload().catch(() => {});
      return summary;
    },
  });
}
