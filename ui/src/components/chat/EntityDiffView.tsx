/** EntityDiffView — "Was hat sich geändert"-Zusammenfassung für einen
 *  Chat-Turn. Bekommt das Ergebnis von git_diff_turn (siehe src/diff.rs)
 *  und zeigt es in Begriffen der Entitäten statt als rohen Datei-Diff:
 *  eine eingeklappte "N Entitäten geändert"-Zeile, die pro Entität Feld-
 *  Änderungen aufklappt (Skalar: durchgestrichen-alt → neu, Liste: kleine
 *  Hinzugefügt/Entfernt-Chips). Referenzierte IDs (z.B. Szenen-Charaktere)
 *  werden bewusst NICHT auf Titel aufgelöst — siehe Plan, explizit v1-Scope. */

import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  GitCompare,
  BookOpen,
  User,
  MapPin,
  Layers,
  CalendarClock,
  GitBranch,
  Lightbulb,
  GitCommit,
  Home,
  FileText,
  LucideIcon,
} from "lucide-react";
import BodyDiffModal from "./BodyDiffModal";

export type DiffKind = "added" | "removed" | "modified";

export type FieldDiff =
  | { kind: "scalar"; field: string; before: string | null; after: string | null }
  | { kind: "list"; field: string; added: string[]; removed: string[] };

export interface EntityDiff {
  entity_id: string;
  entity_type: string;
  title: string;
  kind: DiffKind;
  fields: FieldDiff[];
  body_changed: boolean;
  // Nur befüllt, wenn body_changed (bzw. bei added/removed immer der jeweils
  // einzige vorhandene Stand) — siehe Kommentar an EntityDiff in src/diff.rs.
  body_before: string | null;
  body_after: string | null;
}

const TYPE_ICONS: Record<string, LucideIcon> = {
  scene: BookOpen,
  character: User,
  location: MapPin,
  chapter: Layers,
  event: CalendarClock,
  storyline: GitBranch,
  concept: Lightbulb,
  "scene-version": GitCommit,
  story: Home,
  document: FileText,
};

const TYPE_LABELS: Record<string, string> = {
  scene: "Szene",
  character: "Charakter",
  location: "Ort",
  chapter: "Kapitel",
  event: "Event",
  storyline: "Storyline",
  concept: "Konzept",
  "scene-version": "Szenen-Version",
  story: "Story",
  document: "Dokument",
};

function EntityCard({ change, onShowDiff }: { change: EntityDiff; onShowDiff: (change: EntityDiff) => void }) {
  const Icon = TYPE_ICONS[change.entity_type] ?? FileText;
  const label = TYPE_LABELS[change.entity_type] ?? change.entity_type;
  const title = change.title || change.entity_id;
  // Bei added/removed ist genau einer der beiden Stände vorhanden (siehe
  // EntityDiff.body_before/body_after in src/diff.rs) — der Diff-Button zeigt
  // dann den kompletten Text als reine Hinzufügung/Entfernung. Explizit auf
  // "ist ein String" statt nur "!== null" geprüft: ein VOR dieser Erweiterung
  // persistiertes entity_changes hat diese Felder gar nicht (undefined statt
  // null) — sonst würde der Button für so eine Nachricht erscheinen, aber
  // "Keine Änderungen" anzeigen (siehe maybeComputeDiff/isStaleDiff in
  // ChatPanel.tsx, das genau solche Fälle im Hintergrund neu berechnet).
  const hasBody = typeof change.body_before === "string" || typeof change.body_after === "string";

  return (
    <div className="border-t border-line pt-2.5 mt-2.5 first:border-t-0 first:pt-0 first:mt-0">
      <div className="flex items-center gap-1.5 mb-1">
        <Icon size={13} className="text-ink-faint shrink-0" />
        <span className="text-[13px] font-medium text-ink truncate">{title}</span>
        <span className="text-[11px] text-ink-faint shrink-0">{label}</span>
        {change.kind !== "modified" && (
          <span
            className={`text-[10px] px-1.5 py-0.5 rounded-full shrink-0 ${
              change.kind === "added"
                ? "bg-positive-bg text-positive-text"
                : "bg-negative-bg text-negative-text"
            }`}
          >
            {change.kind === "added" ? "Neu" : "Gelöscht"}
          </span>
        )}
        {hasBody && (
          <button
            onClick={() => onShowDiff(change)}
            title="Diff des Textinhalts anzeigen"
            className="text-[10px] text-ink-faint hover:text-ink-secondary shrink-0 ml-auto inline-flex items-center gap-1"
          >
            <GitCompare size={11} />
            Diff
          </button>
        )}
      </div>
      {change.kind === "modified" && (
        <div>
          {change.fields.map((f, i) => (
            <FieldRow key={i} field={f} />
          ))}
          {change.body_changed && (
            <div className="flex justify-between items-baseline gap-3 py-0.5 text-[12px]">
              <span className="text-ink-secondary">Text</span>
              <span className="text-ink-faint">geändert</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function FieldRow({ field }: { field: FieldDiff }) {
  if (field.kind === "scalar") {
    return (
      <div className="flex justify-between items-baseline gap-3 py-0.5 text-[12px]">
        <span className="text-ink-secondary shrink-0">{field.field}</span>
        <span className="text-right truncate">
          {field.before && <span className="text-ink-faint line-through">{field.before}</span>}
          {field.before && field.after && <span className="text-ink-faint mx-1">→</span>}
          {field.after && <span className="text-ink">{field.after}</span>}
        </span>
      </div>
    );
  }
  return (
    <div className="flex justify-between items-baseline gap-3 py-0.5 text-[12px]">
      <span className="text-ink-secondary shrink-0">{field.field}</span>
      <span className="text-right">
        {field.added.map((v, i) => (
          <span key={`a${i}`} className="inline-block bg-positive-bg text-positive-text rounded-full px-2 py-0.5 text-[11px] ml-1 mb-0.5">
            + {v}
          </span>
        ))}
        {field.removed.map((v, i) => (
          <span key={`r${i}`} className="inline-block bg-negative-bg text-negative-text rounded-full px-2 py-0.5 text-[11px] ml-1 mb-0.5">
            − {v}
          </span>
        ))}
      </span>
    </div>
  );
}

export default function EntityDiffView({
  changes,
  onOpen,
}: {
  changes: EntityDiff[];
  // Wird beim erstmaligen Aufklappen aufgerufen (nicht beim Zuklappen) — der
  // Aufrufer nutzt das, um bei Bedarf einen veralteten Diff verzögert und
  // gezielt für NUR diese Nachricht neu zu berechnen, siehe ChatPanel.tsx.
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [diffTarget, setDiffTarget] = useState<EntityDiff | null>(null);
  if (changes.length === 0) return null;

  return (
    <div className="mt-1.5 bg-surface-1 border border-line rounded-lg px-2.5 py-1.5">
      <button
        onClick={() =>
          setOpen((o) => {
            if (!o) onOpen?.();
            return !o;
          })
        }
        className="flex items-center gap-1.5 text-[12px] text-ink-secondary hover:text-ink w-full"
      >
        <GitCompare size={12} className="shrink-0" />
        {changes.length} {changes.length === 1 ? "Entität" : "Entitäten"} geändert
        {open ? <ChevronDown size={12} className="ml-auto" /> : <ChevronRight size={12} className="ml-auto" />}
      </button>
      {open && (
        <div className="mt-1">
          {changes.map((c) => (
            <EntityCard key={c.entity_id} change={c} onShowDiff={setDiffTarget} />
          ))}
        </div>
      )}
      {diffTarget && (
        <BodyDiffModal
          title={diffTarget.title || diffTarget.entity_id}
          before={diffTarget.body_before}
          after={diffTarget.body_after}
          onClose={() => setDiffTarget(null)}
        />
      )}
    </div>
  );
}
