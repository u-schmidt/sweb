import { useTranslation } from "react-i18next";
/** EntityDiffView — "Was hat sich geändert"-Zusammenfassung für einen
 *  Chat-Turn. Bekommt das Ergebnis von git_diff_turn (siehe src/diff.rs)
 *  und zeigt es in Begriffen der Entitäten statt als rohen Datei-Diff:
 *  eine eingeklappte "N Entitäten geändert"-Zeile, die pro Entität Feld-
 *  Änderungen aufklappt (Skalar: durchgestrichen-alt → neu, Liste: kleine
 *  Hinzugefügt/Entfernt-Chips). Referenzierte IDs (z.B. Szenen-Charaktere)
 *  werden bewusst NICHT auf Titel aufgelöst — siehe Plan, explizit v1-Scope. */

import { createContext, useCallback, useContext, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  GitCompare,
  BookOpen,
  User,
  MapPin,
  Layers,
  CalendarClock,
  Lightbulb,
  GitCommit,
  ListOrdered,
  StickyNote,
  Home,
  FileText,
  LucideIcon,
  Highlighter,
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
  // Datei des Eintrags (fehlt in älteren, im Chat gespeicherten Diffs).
  path?: string;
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
  concept: Lightbulb,
  "scene-beats": ListOrdered,
  "scene-notes": StickyNote,
  "scene-remarks": Highlighter,
  "scene-version": GitCommit,
  story: Home,
  document: FileText,
};

// Older and current diff payloads use German field labels. Keep saved diffs readable in either UI language.
const DIFF_FIELD_KEYS: Record<string, string> = {
  "Typ": "type",
  "Titel": "title",
  "Status": "status",
  "Fokus": "focus",
  "Charaktere": "characters",
  "Ort": "location",
  "Kapitel": "chapter",
  "Zeitlicher Vorgänger": "timelinePredecessor",
  "Event": "event",
  "Datum": "date",
  "Gewählte Version": "selectedVersion",
  "Rolle": "role",
  "Art": "kind",
  "Aliase": "aliases",
  "Beziehungen": "relationships",
  "Übergeordneter Ort": "parentLocation",
  "Szene": "scene",
  "Zusammenfassung": "summary",
  "Label": "label",
  "Genre": "genre",
  "Welt-Lore": "worldLore",
  "Guidelines": "guidelines",
  "Aussprache": "pronunciation",
  "Reihenfolge": "order",
  "Vorgänger-Kapitel": "previousChapter",
  "Beschreibung": "description",
  "Wichtigkeit": "importance",
  "Kategorie": "category",
  "Bilder": "images",
  "Glossar": "glossary"
};

// Auch von der Verlauf-Seite genutzt (HistoryPage.tsx); `actions` erscheint
// rechts in der Kopfzeile des Eintrags.
// Titel der Szenen nach ID: eine geänderte Beats- oder Notizendatei nennt nur
// die ID ihrer Szene.
export const SceneTitlesContext = createContext<ReadonlyMap<string, string>>(new Map());

export function useChangeTitle(): (change: EntityDiff) => string {
  const titles = useContext(SceneTitlesContext);
  return useCallback((change) => change.title || titles.get(change.entity_id) || change.entity_id, [titles]);
}

export function EntityCard({
  change,
  onShowDiff,
  actions,
}: {
  change: EntityDiff;
  onShowDiff: (change: EntityDiff) => void;
  actions?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const Icon = TYPE_ICONS[change.entity_type] ?? FileText;
  const label = t(change.entity_type === "story" ? "nav.story" : `entity.${change.entity_type}`, { defaultValue: change.entity_type });
  const title = useChangeTitle()(change);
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
            {t(change.kind === "added" ? "diff.added" : "diff.removed")}
          </span>
        )}
        {hasBody && (
          <button
            onClick={() => onShowDiff(change)}
            title={t("diff.showText")}
            className="text-[10px] text-ink-faint hover:text-ink-secondary shrink-0 ml-auto inline-flex items-center gap-1"
          >
            <GitCompare size={11} />
            {t("diff.diff")}
          </button>
        )}
        {actions && <div className={`shrink-0 flex items-center gap-1 ${hasBody ? "" : "ml-auto"}`}>{actions}</div>}
      </div>
      {change.kind === "modified" && (
        <div>
          {change.fields.map((f, i) => (
            <FieldRow key={i} field={f} />
          ))}
          {change.body_changed && (
            <div className="flex justify-between items-baseline gap-3 py-0.5 text-[12px]">
              <span className="text-ink-secondary">{t("diff.text")}</span>
              <span className="text-ink-faint">{t("diff.changed")}</span>
            </div>
          )}
          {!change.body_changed && change.fields.length === 0 && (
            <div className="py-0.5 text-[12px] text-ink-faint">{t("diff.otherDetails")}</div>
          )}
        </div>
      )}
    </div>
  );
}

function FieldRow({ field }: { field: FieldDiff }) {
  const { t } = useTranslation();
  const fieldKey = DIFF_FIELD_KEYS[field.field];
  const label = fieldKey ? t(`diffFields.${fieldKey}`) : field.field;
  if (field.kind === "scalar") {
    return (
      <div className="flex justify-between items-baseline gap-3 py-0.5 text-[12px]">
        <span className="text-ink-secondary shrink-0">{label}</span>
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
      <span className="text-ink-secondary shrink-0">{label}</span>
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
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [diffTarget, setDiffTarget] = useState<EntityDiff | null>(null);
  const changeTitle = useChangeTitle();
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
        {t("diff.summary", { count: changes.length })}
        {open ? <ChevronDown size={12} className="ml-auto" /> : <ChevronRight size={12} className="ml-auto" />}
      </button>
      {open && (
        <div className="mt-1">
          {changes.map((c) => (
            <EntityCard key={c.path ?? c.entity_id} change={c} onShowDiff={setDiffTarget} />
          ))}
        </div>
      )}
      {diffTarget && (
        <BodyDiffModal
          title={changeTitle(diffTarget)}
          before={diffTarget.body_before}
          after={diffTarget.body_after}
          onClose={() => setDiffTarget(null)}
        />
      )}
    </div>
  );
}
