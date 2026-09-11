/** SidePanel — globale, ein-/ausblendbare Seitenleiste zwischen Hauptbereich
 *  und Chat-Panel (siehe docs/ux-workflow-notes.md, Problem 1 "Ship narrow
 *  first, design generic"). Zeigt nichts selbst an — jede Sicht steuert über
 *  usePublishSidePanelTabs (siehe lib/sidePanel.ts) eigene Tabs bei, die sie
 *  nicht in ihrer Hauptfläche zeigen will. Mehrere Tabs werden als Tab-Leiste
 *  angezeigt, ein einzelner Tab ohne Leiste (siehe renderBody unten).
 *
 *  Erster Tenant: der bisherige SceneContextRail (Kontext-Karten + Pfad),
 *  jetzt als zwei beigesteuerte Tabs statt einer eigenen, fest verdrahteten
 *  Editor-Komponente.
 *
 *  Resize/Einklappen 1:1 vom ChatPanel übernommen (gleiche Geste, die der
 *  Nutzer für Chat schon kennt). Anders als Chat zusätzlich global per
 *  Kopfzeilen-Button sichtbar/unsichtbar schaltbar (siehe App.tsx) — das
 *  Offen/Zu bleibt über Sitzungen hinweg gespeichert (localStorage), weil
 *  dieses Panel als dauerhaft im Blickfeld gedacht ist (nicht wie Chat etwas,
 *  das man bewusst pro Sitzung öffnet). */

import { useState } from "react";
import { ChevronLeft, ChevronRight, PanelRight } from "lucide-react";
import { useSidePanelTabs } from "../lib/sidePanel";

const DEFAULT_WIDTH = 300;
const MIN_WIDTH = 240;
const MAX_WIDTH = 480;
const COLLAPSED_WIDTH = 44;
// Dieselben Keys wie der frühere, editor-gebundene SceneContextRail — wer
// die Breite schon angepasst/eingeklappt hatte, behält das nahtlos.
const WIDTH_STORAGE_KEY = "sweb.contextRailWidth";
const COLLAPSED_STORAGE_KEY = "sweb.contextRailCollapsed";

function loadStoredWidth(): number {
  const raw = Number(window.localStorage.getItem(WIDTH_STORAGE_KEY));
  return raw >= MIN_WIDTH && raw <= MAX_WIDTH ? raw : DEFAULT_WIDTH;
}

interface Props {
  onClose: () => void;
}

export default function SidePanel({ onClose }: Props) {
  const tabs = useSidePanelTabs();
  const [width, setWidth] = useState<number>(loadStoredWidth);
  const [collapsed, setCollapsed] = useState<boolean>(
    () => window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === "1"
  );
  const [resizing, setResizing] = useState(false);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null;

  function persistWidth(next: number) {
    setWidth(next);
    window.localStorage.setItem(WIDTH_STORAGE_KEY, String(next));
  }
  function persistCollapsed(next: boolean) {
    setCollapsed(next);
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, next ? "1" : "0");
  }

  // Drag-Resize über den linken Rand — siehe ChatPanel.tsx für dasselbe Muster.
  function onResizeMouseDown(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    setResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    function handleMove(ev: MouseEvent) {
      const delta = startX - ev.clientX; // nach links ziehen = breiter
      persistWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + delta)));
    }
    function handleUp() {
      setResizing(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    }
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  }

  if (collapsed) {
    return (
      <aside
        className="shrink-0 border-l border-line bg-surface-0 flex flex-col items-center py-3 gap-3"
        style={{ width: COLLAPSED_WIDTH }}
      >
        <button
          onClick={() => persistCollapsed(false)}
          title="Seitenleiste einblenden"
          className="text-ink-muted hover:text-ink p-1.5 rounded hover:bg-surface-1"
        >
          <ChevronLeft size={16} />
        </button>
        <PanelRight size={15} className="text-ink-faint" />
      </aside>
    );
  }

  return (
    <aside
      className="relative shrink-0 border-l border-line flex flex-col min-h-0 bg-surface-0"
      style={{ width }}
    >
      <div
        onMouseDown={onResizeMouseDown}
        onDoubleClick={() => persistWidth(DEFAULT_WIDTH)}
        title="Breite ziehen (Doppelklick: zurücksetzen)"
        className="absolute -left-1 top-0 bottom-0 w-2 cursor-col-resize z-10 group"
      >
        <div
          className={`w-px h-full mx-auto transition-colors ${
            resizing ? "bg-ink-secondary" : "bg-transparent group-hover:bg-ink-faint"
          }`}
        />
      </div>

      <div className="px-2 py-2 border-b border-line flex items-center gap-1 shrink-0">
        {tabs.length > 1 &&
          tabs.map((tab) => (
            <TabButton
              key={tab.id}
              icon={tab.icon ? <tab.icon size={12} /> : null}
              label={tab.label}
              active={tab.id === activeTab?.id}
              onClick={() => setActiveTabId(tab.id)}
            />
          ))}
        {tabs.length === 1 && (() => {
          const SoleIcon = tabs[0].icon;
          return (
            <span className="text-xs font-medium text-ink-secondary px-1 inline-flex items-center gap-1.5">
              {SoleIcon && <SoleIcon size={12} />}
              {tabs[0].label}
            </span>
          );
        })()}
        {tabs.length === 0 && <span className="text-xs text-ink-faint px-1">Seitenleiste</span>}
        <div className="flex-1" />
        <button
          onClick={() => persistCollapsed(true)}
          title="Seitenleiste einklappen"
          className="text-ink-muted hover:text-ink p-1 rounded hover:bg-surface-1 shrink-0"
        >
          <ChevronRight size={15} />
        </button>
        <button
          onClick={onClose}
          title="Seitenleiste schließen"
          className="text-ink-faint hover:text-ink-secondary p-1 rounded hover:bg-surface-1 shrink-0"
        >
          <PanelRight size={14} />
        </button>
      </div>

      <div className="flex-1 min-h-0 flex flex-col">
        {activeTab ? (
          activeTab.render()
        ) : (
          <p className="p-3 text-xs text-ink-faint">
            Für diese Sicht gibt es hier nichts anzuzeigen.
          </p>
        )}
      </div>
    </aside>
  );
}

function TabButton({ icon, label, active, onClick }: { icon: React.ReactNode; label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium transition-colors ${
        active ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary hover:bg-surface-1"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}
