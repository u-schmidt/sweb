/** Sidebar — linke Navigation für Sweb. Icon + Label nebeneinander, nicht
 *  mehr nur Icon mit Tooltip (Icon-only war ein Discoverability-Problem für
 *  Erstnutzer — man musste jeden Eintrag einzeln hovern, um zu wissen, was
 *  er tut). */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Home, BookOpen, Map, MapPin, Users, Lightbulb, Globe, Images, Layers, NotebookText, Settings, Pencil, FileText, X, Search, ChevronDown, ChevronRight, LucideIcon } from "lucide-react";
import { isMacTauriWindow } from "../runtime/tauri";
import HistoryNavItem from "./HistoryNavItem";

type NavItem = {
  icon: LucideIcon;
  description?: string;
  view: string;
};

// Schreiben ist der eine Schreibtisch (Gliederung + Editor, siehe
// WritingDesk.tsx). Die vier Nachschlage-Sichten bleiben direkt erreichbar —
// eine gebündelte "Welt"-Sicht mit Tabs kostete nur einen Klick mehr, ohne
// dass die Leiste dafür zu voll gewesen wäre. Die früheren Einzelsichten fürs
// Manuskript bleiben unter "Weitere Ansichten", bis sich zeigt, ob sie noch
// jemand braucht.
const MAIN_ITEMS: NavItem[] = [
  { icon: Home, view: "story", description: "storyTip" },
  { icon: Pencil, view: "editor", description: "editorTip" },
  { icon: Map, view: "timeline", description: "timelineTip" },
];
const REFERENCE_ITEMS: NavItem[] = [
  { icon: Users, view: "characters" },
  { icon: MapPin, view: "locations" },
  { icon: Lightbulb, view: "concepts" },
  { icon: Globe, view: "glossary" },
  { icon: Images, view: "images" },
];
const LEGACY_ITEMS: NavItem[] = [
  { icon: NotebookText, view: "manuscript", description: "manuscriptTip" },
  { icon: Layers, view: "chapters", description: "chaptersTip" },
  { icon: BookOpen, view: "scenes", description: "scenesTip" },
];
const LEGACY_STORAGE_KEY = "sweb.legacyNavOpen";
const BOTTOM_ITEMS: NavItem[] = [
  { icon: Settings, view: "settings" },
];

interface Props {
  currentView: string;
  onNavigate: (view: string) => void;
  // Offene Texte, die nicht in der Gliederung des Schreibtischs stehen
  // (Charakter-, Orts-, Konzepttexte …) — Szenen erreicht man dort direkt.
  // `active`: gerade sichtbar.
  openEntities: { id: string; title: string; active: boolean }[];
  onSelectEntity: (id: string) => void;
  onCloseEntity: (id: string) => void;
  onOpenSearch: () => void;
  storyPath: string | null;
  // Wechselt bei jedem Neuladen der Story (für den Verlauf-Punkt).
  storyRefreshKey: unknown;
}

export default function Sidebar({ currentView, onNavigate, openEntities, onSelectEntity, onCloseEntity, onOpenSearch, storyPath, storyRefreshKey }: Props) {
  const { t } = useTranslation();
  const shortcut = isMacTauriWindow() ? "⌘K" : t("nav.searchShortcut");
  const [legacyOpen, setLegacyOpen] = useState(() => window.localStorage.getItem(LEGACY_STORAGE_KEY) === "1");
  const legacyActive = LEGACY_ITEMS.some((item) => item.view === currentView);
  const isActive = (view: string) =>
    view === "editor" ? currentView === "editor" && !openEntities.some((e) => e.active)
      : currentView === view;
  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const label = t(`nav.${item.view}`);
    const active = isActive(item.view);
    return (
      <button
        key={item.view}
        onClick={() => onNavigate(item.view)}
        title={item.description ? t(`nav.${item.description}`) : label}
        aria-current={active ? "page" : undefined}
        className={`
          w-full flex items-center gap-3
          px-4 py-2 text-sm transition-colors cursor-pointer
          ${active
            ? "text-ink border-l-2 border-ink-secondary bg-surface-1"
            : "text-ink-muted hover:text-ink-secondary border-l-2 border-transparent hover:bg-surface-1/50"
          }
        `}
      >
        <Icon size={16} className="shrink-0" />
        <span className="truncate">{label}</span>
      </button>
    );
  };

  return (
    <aside className="w-48 bg-surface-0 border-r border-line flex flex-col shrink-0">
      <div className="flex flex-col">
        <button
          onClick={onOpenSearch}
          title={t("nav.searchTip", { shortcut })}
          className="w-full flex items-center gap-3 px-4 py-2 text-sm transition-colors cursor-pointer text-ink-muted hover:text-ink-secondary border-l-2 border-transparent hover:bg-surface-1/50"
        >
          <Search size={16} className="shrink-0" />
          <span className="flex-1 text-left truncate">{t("nav.search")}</span>
          <span className="text-[10px] text-ink-faint shrink-0">{shortcut}</span>
        </button>
        <div className="border-t border-line my-1" />
      </div>
      <nav aria-label={t("nav.storyNav")} className="flex-1 min-h-0 overflow-y-auto pb-2">
      {MAIN_ITEMS.slice(0, 2).map(renderItem)}
      {openEntities.length > 0 && (
        <div className="flex flex-col">
          {openEntities.map((entity) => (
            <div
              key={entity.id}
              className={`group w-full flex items-center gap-2 pl-4 pr-2 py-1.5 text-sm border-l-2 ${
                entity.active
                  ? "text-ink border-ink-secondary bg-surface-1"
                  : "text-ink-muted border-transparent hover:bg-surface-1/50"
              }`}
            >
              <button
                onClick={() => onSelectEntity(entity.id)}
                title={t("nav.resume", { title: entity.title })}
                aria-current={entity.active ? "page" : undefined}
                className="flex-1 min-w-0 flex items-center gap-3 cursor-pointer text-left"
              >
                <FileText size={14} className="shrink-0 ml-4" />
                <span className="truncate">{entity.title}</span>
              </button>
              <button
                onClick={() => onCloseEntity(entity.id)}
                title={t("nav.closeText", { title: entity.title })}
                aria-label={t("nav.closeText", { title: entity.title })}
                className="shrink-0 opacity-50 group-hover:opacity-100 focus-visible:opacity-100 text-ink-faint hover:text-ink-secondary p-0.5 rounded"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      {MAIN_ITEMS.slice(2).map(renderItem)}
      <div className="border-t border-line my-1" />
      {REFERENCE_ITEMS.map(renderItem)}
      </nav>
      <div className="flex flex-col">
        <div className="border-t border-line my-1" />
        <button
          onClick={() => setLegacyOpen((prev) => { window.localStorage.setItem(LEGACY_STORAGE_KEY, prev ? "0" : "1"); return !prev; })}
          aria-expanded={legacyOpen || legacyActive}
          className="w-full flex items-center gap-3 px-4 py-2 text-xs text-ink-muted hover:text-ink-secondary cursor-pointer"
        >
          {legacyOpen || legacyActive ? <ChevronDown size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />}
          {t("nav.moreViews")}
        </button>
        {(legacyOpen || legacyActive) && LEGACY_ITEMS.map(renderItem)}
        <HistoryNavItem
          active={currentView === "history"}
          onOpen={() => onNavigate("history")}
          storyPath={storyPath}
          refreshKey={storyRefreshKey}
        />
        {BOTTOM_ITEMS.map(renderItem)}
      </div>
    </aside>
  );
}
