/** statusMeta — festes Vokabular für den Fortschritts-Status einer Entität
 *  (Common.status, siehe src/model.rs). Eine kleine, feste Stufenfolge statt
 *  freiem Text (anders als z.B. Event.category) — ein Workflow-Status
 *  profitiert von konsistenter Farbgebung, ein freies Tag-Feld nicht.
 *
 *  Die erste Stufe hat den Wert "" (kein `status:` im Frontmatter nötig) —
 *  eine frisch angelegte Entität ist einfach "Neu", ohne dass jede neue Datei
 *  eine Zeile dafür bräuchte. "draft"/"final" waren vorher schon feste Werte
 *  bei scene-version (siehe ScenesView.createVersion) — hier übernommen,
 *  damit bestehende Daten sich sofort einordnen statt "unbekannt" zu wirken. */

import type { DropdownOption } from "../components/Dropdown";

export interface StatusStage {
  key: string;
  label: string;
  badgeClass: string; // Text + Hintergrund + Rahmen, für die gefüllte Badge
  dotClass: string; // Volltonfarbe, für kompakte Punkt-Indikatoren
}

export const STATUS_STAGES: StatusStage[] = [
  { key: "", label: "Neu", badgeClass: "text-ink-secondary bg-surface-2/60 border-line-strong", dotClass: "bg-ink-muted" },
  { key: "draft", label: "Entwurf", badgeClass: "text-status-draft-text bg-status-draft-bg border-status-draft-border", dotClass: "bg-amber-400" },
  { key: "reviewed", label: "Geprüft", badgeClass: "text-status-reviewed-text bg-status-reviewed-bg border-status-reviewed-border", dotClass: "bg-blue-400" },
  { key: "final", label: "Fertig", badgeClass: "text-status-final-text bg-status-final-bg border-status-final-border", dotClass: "bg-emerald-400" },
];

// Liefert die Stufe zu einem gespeicherten Status-Key. Unbekannte/alte Werte
// (z.B. ein früheres freies "active") fallen auf "Neu" zurück statt auf null
// — es gibt in dieser UI keinen "unbekannten" Zustand, nur die 4 Stufen.
export function statusStage(key: string | undefined | null): StatusStage {
  return STATUS_STAGES.find((s) => s.key === (key ?? "")) ?? STATUS_STAGES[0];
}

// Die 4 Stufen als Optionen für das app-weite Dropdown (siehe Dropdown.tsx),
// mit einem farbigen Punkt statt Icon — dieselbe Optik wie die Status-Punkte
// auf den Versions-Tabs in ScenesView.
export const STATUS_DROPDOWN_OPTIONS: DropdownOption[] = STATUS_STAGES.map((s) => ({
  value: s.key,
  label: s.label,
  icon: <span className={`w-2 h-2 rounded-full shrink-0 ${s.dotClass}`} />,
}));
