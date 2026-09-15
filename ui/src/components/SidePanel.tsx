/** SidePanel — globale, ein-/ausblendbare Seitenleiste zwischen Hauptbereich
 *  und Hauptfläche. Vereint zwei früher getrennte Panels (siehe
 *  docs/ux-workflow-notes.md, Problem C #8): den Context-Rail (Tabs, die
 *  Sichten über usePublishSidePanelTabs beisteuern, siehe lib/sidePanel.ts)
 *  oben und den Chat (ChatPanel.tsx) unten, in EINEM Panel mit EINER
 *  Breite statt zwei unabhängigen.
 *
 *  Bewusst NUR EINE Sichtbarkeits-Ebene pro Sektion (railVisible/
 *  chatVisible aus App.tsx), kein zusätzlicher Breiten-Kollaps mehr — eine
 *  frühere Version hatte drei verschachtelte Zustände (ganz aus / auf 44px
 *  eingeklappt / pro Sektion eingeklappt), was in der Praxis verwirrend war
 *  (Kopfzeilen-Buttons konnten das Panel nie wirklich schließen, nur
 *  Sektionen umschalten; nicht anklickbare Icons im 44px-Streifen; Ein-/
 *  Ausklapp-Chevrons an wechselnden Positionen). Jetzt: jede Sektion ist
 *  entweder sichtbar oder nicht (gemountet oder nicht, wie die zwei Panels
 *  vor dem Merge), gesteuert über genau EIN "×" pro Sektion, immer an
 *  derselben Stelle (oben rechts in der jeweiligen Kopfzeile) — dieselbe
 *  Stelle, an der auch die App.tsx-Kopfzeilen-Buttons wirken. Ist keine
 *  Sektion sichtbar, rendert dieses Bauteil `null` (Breite komplett
 *  zurückgewonnen, kein separater "Panel schließen"-Schritt nötig).
 *
 *  Beide Sektions-Kopfzeilen bewusst mit identischem Innenabstand/Höhe und
 *  demselben `bg-surface-1/60`-Ton (siehe ChatPanel.tsx) — macht die Grenze
 *  zwischen Rail und Chat eindeutig, auch ohne auf den Zieh-Griff zu achten.
 *
 *  Erster Rail-Tenant: der bisherige SceneContextRail (Kontext-Karten +
 *  Pfad), jetzt als zwei beigesteuerte Tabs statt einer eigenen, fest
 *  verdrahteten Editor-Komponente. */

import { useState } from "react";
import { X, PanelRight } from "lucide-react";
import { useSidePanelTabs } from "../lib/sidePanel";
import ChatPanel from "./ChatPanel";

const DEFAULT_WIDTH = 320;
const MIN_WIDTH = 260;
const MAX_WIDTH = 640;
const WIDTH_STORAGE_KEY = "sweb.sidePanelWidth";

const DEFAULT_RAIL_HEIGHT = 260;
const MIN_RAIL_HEIGHT = 120;
const MIN_CHAT_HEIGHT = 200;
const RAIL_HEIGHT_STORAGE_KEY = "sweb.sidePanelRailHeight";

function loadStoredWidth(): number {
  const raw = Number(window.localStorage.getItem(WIDTH_STORAGE_KEY));
  return raw >= MIN_WIDTH && raw <= MAX_WIDTH ? raw : DEFAULT_WIDTH;
}

function loadStoredRailHeight(): number {
  const raw = Number(window.localStorage.getItem(RAIL_HEIGHT_STORAGE_KEY));
  return raw >= MIN_RAIL_HEIGHT ? raw : DEFAULT_RAIL_HEIGHT;
}

interface Props {
  railVisible: boolean;
  onToggleRail: () => void;
  chatVisible: boolean;
  onToggleChat: () => void;
  chatContext: string;
  chatStoryPath: string;
}

export default function SidePanel({
  railVisible,
  onToggleRail,
  chatVisible,
  onToggleChat,
  chatContext,
  chatStoryPath,
}: Props) {
  const tabs = useSidePanelTabs();
  const [width, setWidth] = useState<number>(loadStoredWidth);
  const [widthResizing, setWidthResizing] = useState(false);
  const [railHeight, setRailHeight] = useState<number>(loadStoredRailHeight);
  const [heightResizing, setHeightResizing] = useState(false);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);

  if (!railVisible && !chatVisible) return null;

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null;
  const bothVisible = railVisible && chatVisible;

  function persistWidth(next: number) {
    setWidth(next);
    window.localStorage.setItem(WIDTH_STORAGE_KEY, String(next));
  }
  function persistRailHeight(next: number) {
    setRailHeight(next);
    window.localStorage.setItem(RAIL_HEIGHT_STORAGE_KEY, String(next));
  }

  // Drag-Resize über den linken Rand (Breite) — dasselbe Muster, das beide
  // Vorgänger-Panels schon je für sich hatten.
  function onWidthResizeMouseDown(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    setWidthResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    function handleMove(ev: MouseEvent) {
      const delta = startX - ev.clientX; // nach links ziehen = breiter
      const max = Math.min(MAX_WIDTH, window.innerWidth - 240);
      persistWidth(Math.min(max, Math.max(MIN_WIDTH, startWidth + delta)));
    }
    function handleUp() {
      setWidthResizing(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    }
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  }

  // Dieselbe Geste, um 90° gedreht: zieht die Höhen-Aufteilung zwischen Rail
  // und Chat, nur sichtbar/aktiv, wenn beide Sektionen offen sind.
  function onHeightResizeMouseDown(e: React.MouseEvent, containerHeight: number) {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = railHeight;
    setHeightResizing(true);
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";

    function handleMove(ev: MouseEvent) {
      const delta = ev.clientY - startY;
      const max = Math.max(MIN_RAIL_HEIGHT, containerHeight - MIN_CHAT_HEIGHT);
      persistRailHeight(Math.min(max, Math.max(MIN_RAIL_HEIGHT, startHeight + delta)));
    }
    function handleUp() {
      setHeightResizing(false);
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
      className="relative shrink-0 border-l border-line flex flex-col min-h-0 bg-surface-0"
      style={{ width }}
    >
      <div
        onMouseDown={onWidthResizeMouseDown}
        onDoubleClick={() => persistWidth(DEFAULT_WIDTH)}
        title="Breite ziehen (Doppelklick: zurücksetzen)"
        className="absolute -left-1 top-0 bottom-0 w-2 cursor-col-resize z-10 group"
      >
        <div
          className={`w-px h-full mx-auto transition-colors ${
            widthResizing ? "bg-ink-secondary" : "bg-transparent group-hover:bg-ink-faint"
          }`}
        />
      </div>

      {/* Rail-Sektion */}
      {railVisible && (
        <div
          className="flex flex-col min-h-0 shrink-0"
          style={bothVisible ? { height: railHeight } : { flex: 1, minHeight: 0 }}
        >
          <div className="px-3 py-2 border-b border-line bg-surface-1/60 flex items-center gap-1.5 shrink-0">
            <PanelRight size={13} className="text-ink-faint shrink-0" />
            {tabs.length > 1 ? (
              tabs.map((tab) => (
                <TabButton
                  key={tab.id}
                  icon={tab.icon ? <tab.icon size={12} /> : null}
                  label={tab.label}
                  active={tab.id === activeTab?.id}
                  onClick={() => setActiveTabId(tab.id)}
                />
              ))
            ) : tabs.length === 1 ? (
              (() => {
                const SoleIcon = tabs[0].icon;
                return (
                  <span className="text-xs font-medium text-ink-secondary px-1 inline-flex items-center gap-1.5">
                    {SoleIcon && <SoleIcon size={12} />}
                    {tabs[0].label}
                  </span>
                );
              })()
            ) : (
              <span className="text-xs text-ink-faint px-1">Rail</span>
            )}
            <div className="flex-1" />
            <button
              onClick={onToggleRail}
              title="Rail ausblenden"
              className="text-ink-faint hover:text-ink-secondary p-1 rounded hover:bg-surface-1 shrink-0"
            >
              <X size={14} />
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
        </div>
      )}

      {/* Zieh-Griff zwischen den Sektionen — nur wenn beide sichtbar sind.
          Bewusst schon im Ruhezustand leicht sichtbar (nicht erst bei
          Hover), damit die Grenze zwischen Rail und Chat erkennbar bleibt. */}
      {bothVisible && (
        <div
          onMouseDown={(e) => {
            const container = e.currentTarget.parentElement;
            onHeightResizeMouseDown(e, container?.clientHeight ?? 600);
          }}
          onDoubleClick={() => persistRailHeight(DEFAULT_RAIL_HEIGHT)}
          title="Höhe ziehen (Doppelklick: zurücksetzen)"
          className="relative shrink-0 h-2 -my-1 cursor-row-resize z-10 group"
        >
          <div
            className={`h-px w-full my-auto transition-colors ${
              heightResizing ? "bg-ink-secondary" : "bg-line group-hover:bg-ink-faint"
            }`}
          />
        </div>
      )}

      {/* Chat-Sektion */}
      {chatVisible && <ChatPanel onHide={onToggleChat} context={chatContext} storyPath={chatStoryPath} />}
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
