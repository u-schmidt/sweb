import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Entity } from "../types";
import { invoke } from "../runtime/tauri";
import { resolveChapterScenes } from "../lib/manuscriptChapter";
import { planSceneMove, planSceneUnassignment } from "../lib/outlineMove";
import { withBases } from "../lib/metadataSave";

// Undo plans a fresh move against current metadata, so later title/order edits
// are preserved instead of restoring stale entity snapshots.
export function useSceneUnassignment(entities: Entity[], storyPath: string, onReload: () => Promise<void>) {
  const { t } = useTranslation();
  const [undo, setUndo] = useState<{ path: string; sceneId: string; title: string; chapterId: string; beforeId: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const scenes = entities.filter((e) => e.type === "scene");
  const chapters = entities.filter((e) => e.type === "chapter").map((chapter) => ({
    chapter, sceneIds: resolveChapterScenes(chapter, scenes).map((s) => s.id),
  }));
  const pendingUndo = undo?.path === storyPath ? undo : null;

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try { await action(); }
    catch (e) { setError(String(e)); }
    finally { lock.current = false; setBusy(false); }
  }

  function removeScene(sceneId: string, chapterId: string) {
    return run(async () => {
      const source = chapters.find((c) => c.chapter.id === chapterId);
      const scene = scenes.find((s) => s.id === sceneId);
      const at = source?.sceneIds.indexOf(sceneId) ?? -1;
      const updates = planSceneUnassignment(chapters, scenes, sceneId);
      if (!source || !scene || at < 0 || !updates) return;
      await invoke("update_entities_batch", { path: storyPath, updates: withBases(updates, entities) });
      setUndo({ path: storyPath, sceneId, title: scene.title, chapterId, beforeId: source.sceneIds[at + 1] ?? null });
      await onReload();
    });
  }

  function undoRemoval() {
    return run(async () => {
      if (!pendingUndo) return;
      const { sceneId, chapterId, beforeId } = pendingUndo;
      const scene = scenes.find((s) => s.id === sceneId);
      if (!scene || !chapters.some((c) => c.chapter.id === chapterId)) {
        throw new Error(t("writing.undoMissing"));
      }
      if (scene.chapter || chapters.some((c) => c.sceneIds.includes(sceneId))) {
        throw new Error(t("writing.undoReassigned"));
      }
      const updates = planSceneMove(chapters, scenes, sceneId, chapterId, beforeId);
      if (!updates) return;
      await invoke("update_entities_batch", { path: storyPath, updates: withBases(updates, entities) });
      setUndo(null);
      await onReload();
    });
  }

  // The undo offer ends when closed or when the view does something else.
  function dismiss() { setUndo(null); }

  return { removeScene, undoRemoval, dismiss, pendingUndo, busy, error };
}
