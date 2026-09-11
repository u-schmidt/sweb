/** sidePanel — Registrierungs-Mechanismus für die globale Seitenleiste
 *  (siehe SidePanel.tsx). Jede Sicht kann eigene Tabs beisteuern, die sie
 *  nicht in ihrer Hauptfläche zeigen will (siehe docs/ux-workflow-notes.md,
 *  Problem 1 "Ship narrow first, design generic" — dies ist die spätere
 *  Generalisierung, die dort schon vorgesehen war). Erster Tenant: der
 *  Editor-Kontext (siehe useSceneContextRailTabs in SceneContextRail.tsx),
 *  perspektivisch z.B. auch ein "Notizen"-Tab von ChaptersPage.
 *
 *  Bewusst ein externer Store statt React-Context-State: Context-State lebt
 *  in App.tsx (ein Vorfahre jeder Sicht), jede Änderung würde also die ganze
 *  aktive Sicht neu rendern — bei einem unmemoisierten `tabs`-Array (neue
 *  Objekt-Referenz jedes Render) entstünde eine Render-Schleife (Sicht
 *  rendert -> publiziert neue Tabs -> Context ändert sich -> Sicht rendert
 *  erneut -> ...). Ein externer Store (useSyncExternalStore) entkoppelt das:
 *  nur SidePanel selbst abonniert Änderungen und rendert neu, die
 *  publizierende Sicht nicht. */

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export interface SidePanelTab {
  id: string;
  label: string;
  icon?: LucideIcon;
  render: () => ReactNode;
}

type Listener = () => void;

const listeners = new Set<Listener>();
const tabsByOwner = new Map<string, SidePanelTab[]>();
let snapshot: SidePanelTab[] = [];

function recomputeSnapshot() {
  snapshot = Array.from(tabsByOwner.values()).flat();
}

function notify() {
  listeners.forEach((l) => l());
}

function setSidePanelTabs(ownerId: string, tabs: SidePanelTab[]) {
  if (tabs.length === 0) {
    if (!tabsByOwner.has(ownerId)) return;
    tabsByOwner.delete(ownerId);
  } else {
    tabsByOwner.set(ownerId, tabs);
  }
  recomputeSnapshot();
  notify();
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return snapshot;
}

// Für SidePanel.tsx: liest die aktuell zusammengeführten Tabs aller Sichten
// (in der Praxis immer nur einer, da App.tsx stets nur eine Sicht mountet).
export function useSidePanelTabs(): SidePanelTab[] {
  return useSyncExternalStore(subscribe, getSnapshot);
}

// Für Sichten, die Tabs beisteuern wollen: publiziert `tabs` unter `ownerId`,
// räumt beim Unmount (oder Sicht-Wechsel) automatisch wieder ab. `ownerId`
// sollte pro Sicht stabil und eindeutig sein (z.B. "editor-scene-context").
// `tabs` idealerweise per useMemo stabil halten (vermeidet unnötige Publish-
// Aufrufe bei jedem Render) — zwingend nötig ist das aber nicht: der externe
// Store macht ein unmemoisiertes Array nur ineffizient, nicht falsch.
export function usePublishSidePanelTabs(ownerId: string, tabs: SidePanelTab[]) {
  useEffect(() => {
    setSidePanelTabs(ownerId, tabs);
    return () => setSidePanelTabs(ownerId, []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId, tabs]);
}
