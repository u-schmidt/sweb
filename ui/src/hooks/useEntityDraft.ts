import { useEffect, useMemo, useState } from "react";
import { invoke } from "../runtime/tauri";
import { editorDraftStore } from "../lib/draftStore";
import { replaceSceneVersionField, type SceneVersionField } from "../lib/sceneVersion";
import type { Entity } from "../types";

interface Args {
  storyPath: string;
  entityKey: string;
  entity: Entity | null;
  body: string;
  revision: string | null;
  onReload: () => Promise<void>;
}

/** Every text surface for an identity uses the same whole-file draft and revision. */
export function useEntityDraft({ storyPath, entityKey, entity, body, revision, onReload }: Args) {
  const draft = useMemo(() => editorDraftStore.open(storyPath, entityKey, body, revision), [storyPath, entityKey]);
  const [observed, setObserved] = useState(() => ({ draft, snapshot: draft.snapshot() }));
  const snapshot = observed.draft === draft ? observed.snapshot : draft.snapshot();

  useEffect(() => {
    const update = () => setObserved({ draft, snapshot: draft.snapshot() });
    const unsubscribe = draft.subscribe(update);
    update();
    return unsubscribe;
  }, [draft]);
  useEffect(() => {
    if (!entity) return;
    draft.configure(async (currentBody, expectedRevision) => {
      if (!expectedRevision) throw new Error("Dateirevision fehlt — bitte Story neu laden");
      const receipt = await invoke<{ revision: string; modified_at: string }>("update_entity_body", {
        path: storyPath, entity, body: currentBody, expectedRevision,
      });
      // A failed refresh must not turn an acknowledged disk save into a save failure.
      void Promise.resolve().then(onReload).catch(() => {});
      return receipt.revision;
    });
  }, [draft, entity, storyPath, onReload]);
  useEffect(() => { draft.observe(body, revision); }, [draft, body, revision]);
  useEffect(() => () => { void draft.flush(); }, [draft]);

  function editField(field: SceneVersionField, value: string): void {
    // Read at the event boundary: another surface may have edited since this render.
    const next = replaceSceneVersionField(draft.snapshot().body, field, value);
    if (next !== null) draft.edit(next);
  }
  return { draft, snapshot, editField };
}
