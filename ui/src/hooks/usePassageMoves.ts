/** usePassageMoves — moving passages to the neighbouring scene (lib/passageMove),
 *  from the flow tab or from a beat in the editor. Keeps the notice about the last
 *  move with its undo, and which passages to mark for a moment. */

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { moveToSceneAfter, moveToSceneBefore, type PassageMove } from "../lib/passageMove";
import { hiddenLead } from "../lib/sceneText";
import type { Entity } from "../types";

/** Writes new texts of the scenes `ids` together. `change` gets their saved texts
 *  and returns the new ones, or null to write nothing. Resolves to the texts as they
 *  were, or null when nothing was written. */
export type SceneTextChange = (
  ids: string[],
  change: (texts: Record<string, string>) => Record<string, string> | null,
  checkpoint: string | null,
) => Promise<Record<string, string> | null>;

export interface MoveNotice {
  message: string;
  isError?: boolean;
  undo?: () => void;
  // The scene the passages went to.
  target?: Entity;
}

/** The passages that just arrived in a scene: the last `count` or the first. */
export interface MovedPassages {
  scene: string;
  count: number;
  atEnd: boolean;
}

export interface PassageMoves {
  busy: boolean;
  notice: MoveNotice | null;
  marked: MovedPassages | null;
  // `up`: the passages up to and including `index` go to the end of `to`;
  // otherwise those from `index` on go to its start.
  move: (from: Entity, to: Entity, up: boolean, index: number) => void;
  tell: (message: string) => void;
  dismiss: () => void;
}

// A file read back loses its final newline.
const same = (a: string | undefined, b: string | undefined) => (a ?? "").trimEnd() === (b ?? "").trimEnd();

export function usePassageMoves(characters: Entity[], changeTexts: SceneTextChange): PassageMoves {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<MoveNotice | null>(null);
  const [marked, setMarked] = useState<MovedPassages | null>(null);
  const busyRef = useRef(false);
  useEffect(() => {
    if (!marked) return;
    const timer = setTimeout(() => setMarked(null), 4000);
    return () => clearTimeout(timer);
  }, [marked]);

  const run = useCallback(async (action: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try { await action(); }
    catch (e) { setNotice({ message: e instanceof Error ? e.message : String(e), isError: true }); }
    finally { busyRef.current = false; setBusy(false); }
  }, []);

  const move = useCallback((from: Entity, to: Entity, up: boolean, index: number) => void run(async () => {
    let result: PassageMove | undefined;
    let written: Record<string, string> = {};
    const earlier = await changeTexts([from.id, to.id], (texts) => {
      const side = (scene: Entity) => {
        const body = texts[scene.id] ?? "";
        const lead = hiddenLead(body);
        return { lead, text: body.slice(lead.length).replace(/\r\n?/g, "\n"), focus: scene.focus };
      };
      const source = side(from), target = side(to);
      result = (up ? moveToSceneBefore : moveToSceneAfter)(source, target, index, characters);
      if (!result) return null;
      written = { [from.id]: source.lead + result.source, [to.id]: target.lead + result.target };
      return written;
    }, t("flow.checkpoint", { from: from.title || from.id, to: to.title || to.id }));
    if (!earlier || !result) throw new Error(t("flow.moveChanged"));
    const undo = () => void run(async () => {
      const back = await changeTexts([from.id, to.id],
        (texts) => same(texts[from.id], written[from.id]) && same(texts[to.id], written[to.id]) ? earlier : null, null);
      if (!back) throw new Error(t("flow.undoChanged"));
      setNotice(null);
      setMarked(null);
    });
    setNotice({ message: t("flow.moved", { count: result.count, scene: to.title || to.id }), undo, target: to });
    setMarked({ scene: to.id, count: result.count, atEnd: up });
  }), [changeTexts, characters, run, t]);

  const tell = useCallback((message: string) => setNotice({ message }), []);
  const dismiss = useCallback(() => setNotice(null), []);
  return { busy, notice, marked, move, tell, dismiss };
}
