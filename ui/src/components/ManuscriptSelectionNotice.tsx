import type { Entity } from "../types";
import { manuscriptSelection } from "../lib/manuscriptSelection";

export default function ManuscriptSelectionNotice({ scene, versions, openVersionId, onChoose }: {
  scene: Entity; versions: Entity[]; openVersionId: string; onChoose?: () => void;
}) {
  const selection = manuscriptSelection(scene, versions);
  const alternative = !selection.issue && selection.versionId !== openVersionId;
  return (
    <div className={`text-xs flex flex-wrap items-center gap-x-3 gap-y-1 ${selection.issue || alternative ? "text-amber-400" : "text-ink-muted"}`}>
      <span>{selection.label}{alternative ? " · Andere Version geöffnet" : ""}</span>
      {onChoose && <button onClick={onChoose} className="underline underline-offset-2 hover:text-ink">Versionen verwalten</button>}
    </div>
  );
}
