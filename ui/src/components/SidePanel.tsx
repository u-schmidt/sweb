import { useTranslation } from "react-i18next";
/** SidePanel — globale, ein-/ausblendbare Seitenleiste zwischen Hauptbereich
 *  und Hauptfläche. Eine einzige Spalte, die immer nur EINEN Tab-Inhalt
 *  zeigt (Chat oder einer der Tabs, die die aktive Sicht über
 *  usePublishSidePanelTabs beisteuert, siehe lib/sidePanel.ts) — bewusst
 *  nicht mehr zwei übereinandergestapelte, gleichzeitig sichtbare Sektionen
 *  in der früheren Version. Auf
 *  einem kleinen Bildschirm war dafür schlicht zu wenig Höhe da. Chat ist
 *  dabei kein Sonderfall mehr, sondern einfach ein zusätzlicher, immer
 *  vorhandener Tab (`chatTab` unten) neben den von der Sicht beigesteuerten.
 *
 *  Genau EIN Sichtbarkeits-Zustand (App.tsx: sidePanelOpen) und genau EIN
 *  "×" an fester Stelle (Ende der Tab-Leiste) — keine zusätzliche
 *  Breiten-Kollaps-Ebene mehr, nachdem die vorige Version mit mehreren
 *  verschachtelten Ein-/Ausklapp-Zuständen als verwirrend zurückgemeldet
 *  wurde.
 *
 *  Erster Rail-Tenant: der bisherige SceneContextRail (Kontext-Karten +
 *  Pfad), jetzt als zwei beigesteuerte Tabs statt einer eigenen, fest
 *  verdrahteten Editor-Komponente. */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { X, Bot } from "lucide-react";
import { useSidePanelTabRequest, useSidePanelTabs, type SidePanelTab } from "../lib/sidePanel";
import ChatPanel from "./ChatPanel";

const DEFAULT_WIDTH = 320;
const MIN_WIDTH = 260;
const MAX_WIDTH = 640;
const WIDTH_STORAGE_KEY = "sweb.sidePanelWidth";

function loadStoredWidth(): number {
  const raw = Number(window.localStorage.getItem(WIDTH_STORAGE_KEY));
  return raw >= MIN_WIDTH && raw <= MAX_WIDTH ? raw : DEFAULT_WIDTH;
}

interface Props {
  onClose: () => void;
  // Öffnet die Leiste, wenn eine Sicht einen Tab anfordert (requestSidePanelTab).
  onOpen: () => void;
  open: boolean;
  viewId: string;
  chatContextSummary: string[];
  chatContextDetails: string;
  chatContext: string;
  chatStoryPath: string;
  // Why no message can be sent right now, or null.
  chatBlocked: string | null;
}

export default function SidePanel({ onClose, onOpen, open, viewId, chatContextSummary, chatContextDetails, chatContext, chatStoryPath, chatBlocked }: Props) {
  const { t } = useTranslation();
  const publishedTabs = useSidePanelTabs();
  const [width, setWidth] = useState<number>(loadStoredWidth);
  const [resizing, setResizing] = useState(false);
  const [tabsByView, setTabsByView] = useState<Record<string, string>>({});
  const [chatInput, setChatInput] = useState("");

  // Chat ist immer da, egal was die aktive Sicht beisteuert — hinten
  // angehängt, damit eine Sicht mit eigenen Tabs (Kontext/Pfad/…) die per
  // Default zeigt, statt vom Chat überdeckt zu werden; Chat bleibt trotzdem
  // genau einen Klick entfernt.
  const chatTab: SidePanelTab = {
    id: "chat",
    label: "Chat",
    icon: Bot,
    render: () => <ChatPanel context={chatContext} contextSummary={chatContextSummary} contextDetails={chatContextDetails} storyPath={chatStoryPath} blocked={chatBlocked} input={chatInput} onInputChange={setChatInput} />,
  };
  const tabs = [...publishedTabs, chatTab];
  const activeTab = tabs.find((t) => t.id === tabsByView[viewId]) ?? tabs[0];

  // Nur Bitten, die nach dem Mount kommen; eine ältere aus einer anderen
  // Sicht soll beim Wiederöffnen nicht erneut den Tab umschalten.
  const tabRequest = useSidePanelTabRequest();
  const handledRequest = useRef(tabRequest?.seq ?? 0);
  useEffect(() => {
    if (!tabRequest || tabRequest.seq === handledRequest.current) return;
    handledRequest.current = tabRequest.seq;
    setTabsByView(prev => ({ ...prev, [viewId]: tabRequest.tabId }));
    if (!open) onOpen();
  }, [tabRequest, viewId, open, onOpen]);

  // Passen nicht alle Beschriftungen in die Breite, zeigen die Tabs nur ihr
  // Icon (Name als Tooltip); der aktive behält seinen Namen. So bleiben alle
  // Tabs und das × sichtbar, ohne Überlauf-Menü. Gemessen wird an einer
  // unsichtbaren Kopie der Leiste mit allen Beschriftungen.
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [compactTabs, setCompactTabs] = useState(false);
  const labelKey = tabs.map((t) => t.label).join("|");
  useLayoutEffect(() => {
    const row = rowRef.current, measure = measureRef.current;
    if (!row || !measure) return;
    const check = () => setCompactTabs(measure.scrollWidth > row.clientWidth);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(row);
    return () => observer.disconnect();
  }, [labelKey, open]);

  function persistWidth(next: number) {
    setWidth(next);
    window.localStorage.setItem(WIDTH_STORAGE_KEY, String(next));
  }

  // Drag-Resize über den linken Rand.
  function onResizeMouseDown(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = e.currentTarget.parentElement?.getBoundingClientRect().width ?? width;
    setResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    function handleMove(ev: MouseEvent) {
      const delta = startX - ev.clientX; // nach links ziehen = breiter
      const max = Math.min(MAX_WIDTH, window.innerWidth < 932
        ? window.innerWidth - 192
        : window.innerWidth - 192 - 480);
      persistWidth(Math.min(max, Math.max(MIN_WIDTH, startWidth + delta)));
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

  return (
    <aside
      className="sweb-side-panel relative shrink-0 border-l border-line flex flex-col min-h-0 bg-surface-0"
      style={{ width, display: open ? undefined : "none" }}
    >
      <div
        onMouseDown={onResizeMouseDown}
        onDoubleClick={() => persistWidth(DEFAULT_WIDTH)}
        title={t("sidePanel.resize")}
        className="absolute -left-1 top-0 bottom-0 w-2 cursor-col-resize z-10 group"
      >
        <div
          className={`w-px h-full mx-auto transition-colors ${
            resizing ? "bg-ink-secondary" : "bg-transparent group-hover:bg-ink-faint"
          }`}
        />
      </div>

      <div className="px-2 py-2 border-b border-line flex items-center gap-1 shrink-0">
        {tabs.length > 1 ? (
          <div ref={rowRef} className="relative flex-1 min-w-0 flex items-center gap-1 overflow-hidden">
            {tabs.map((tab) => (
              <TabButton
                key={tab.id}
                icon={tab.icon ? <tab.icon size={12} /> : null}
                label={tab.label}
                active={tab.id === activeTab.id}
                showLabel={!compactTabs || tab.id === activeTab.id || !tab.icon}
                onClick={() => setTabsByView(prev => ({ ...prev, [viewId]: tab.id }))}
              />
            ))}
            <div ref={measureRef} aria-hidden="true" className="absolute left-0 top-0 w-max flex items-center gap-1 invisible pointer-events-none">
              {tabs.map((tab) => (
                <TabButton key={tab.id} icon={tab.icon ? <tab.icon size={12} /> : null} label={tab.label} active={false} showLabel onClick={() => {}} />
              ))}
            </div>
          </div>
        ) : (
          (() => {
            const SoleIcon = tabs[0].icon;
            return (
              <span className="text-xs font-medium text-ink-secondary px-1 inline-flex items-center gap-1.5">
                {SoleIcon && <SoleIcon size={12} />}
                {tabs[0].label}
              </span>
            );
          })()
        )}
        {tabs.length <= 1 && <div className="flex-1" />}
        <button
          onClick={onClose}
          title={t("sidePanel.close")}
          aria-label={t("sidePanel.close")}
          className="text-ink-faint hover:text-ink-secondary p-1 rounded hover:bg-surface-1 shrink-0"
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex-1 min-h-0 flex flex-col">{open && activeTab.render()}</div>
    </aside>
  );
}

function TabButton({ icon, label, active, showLabel, onClick }: { icon: React.ReactNode; label: string; active: boolean; showLabel: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      title={label}
      aria-label={label}
      className={`shrink-0 flex items-center gap-1.5 ${showLabel ? "px-2.5" : "px-1.5"} py-1.5 rounded text-xs font-medium whitespace-nowrap transition-colors ${
        active ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary hover:bg-surface-1"
      }`}
    >
      {icon}
      {showLabel && label}
    </button>
  );
}
