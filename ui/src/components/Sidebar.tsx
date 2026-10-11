/** Sidebar — linke Navigation für Sweb. Icon + Label nebeneinander, nicht
 *  mehr nur Icon mit Tooltip (Icon-only war ein Discoverability-Problem für
 *  Erstnutzer — man musste jeden Eintrag einzeln hovern, um zu wissen, was
 *  er tut). */

import { Home, BookOpen, Map, MapPin, Users, Layers, Lightbulb, Network, NotebookText, Globe, Settings, Pencil, X, Search, LucideIcon } from "lucide-react";
import { isMacTauriWindow } from "../runtime/tauri";

const SEARCH_SHORTCUT_HINT = isMacTauriWindow() ? "⌘K" : "Strg+K";

type NavItem = {
  icon: LucideIcon;
  label: string;
  view: string;
};

const OVERVIEW: NavItem = { icon: Home, label: "Story", view: "story" };
const WRITING_ITEMS: NavItem[] = [
  { icon: NotebookText, label: "Manuskript", view: "manuscript" },
];
const PLANNING_ITEMS: NavItem[] = [
  { icon: Map, label: "Timeline", view: "timeline" },
  { icon: Layers, label: "Kapitel", view: "chapters" },
  { icon: BookOpen, label: "Szenen", view: "scenes" },
  { icon: Network, label: "Graph", view: "graph" },
];
const REFERENCE_ITEMS: NavItem[] = [
  { icon: Users, label: "Charaktere", view: "characters" },
  { icon: MapPin, label: "Orte", view: "locations" },
  { icon: Lightbulb, label: "Konzepte", view: "concepts" },
  { icon: Globe, label: "Glossar", view: "glossary" },
];
const PURPOSE: Record<string, string> = {
  story: "Story-Übersicht", manuscript: "Manuskript lesen und schreiben",
  timeline: "Zeitliche Abfolge planen", chapters: "Kapitel und Lesereihenfolge organisieren",
  scenes: "Szenen, Versionen und Metadaten verwalten", graph: "Verbindungen erkunden",
};

const BOTTOM_ITEMS: NavItem[] = [
  { icon: Settings, label: "Einstellungen", view: "settings" },
];

interface Props {
  currentView: string;
  onNavigate: (view: string) => void;
  // Editor-Tabs, die im Hintergrund offen sind (auch während man gerade eine
  // andere Sicht durchsucht) — löst das Navigations-Problem, dass ein
  // Sidebar-Klick weg vom Editor sonst nur über Szene -> Version -> Bearbeiten
  // wieder rückgängig zu machen war. Mehrere können gleichzeitig offen sein
  // (Einfügereihenfolge); `active`: gerade sichtbar (Highlight wie bei den
  // anderen Einträgen).
  openEntities: { id: string; title: string; active: boolean }[];
  onSelectEntity: (id: string) => void;
  onCloseEntity: (id: string) => void;
  onOpenSearch: () => void;
}

export default function Sidebar({ currentView, onNavigate, openEntities, onSelectEntity, onCloseEntity, onOpenSearch }: Props) {
  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const active = currentView === item.view;
    return (
      <button
        key={item.view}
        onClick={() => onNavigate(item.view)}
        title={PURPOSE[item.view] ?? item.label}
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
        <span className="truncate">{item.label}</span>
      </button>
    );
  };

  return (
    <aside className="w-48 bg-surface-0 border-r border-line flex flex-col shrink-0">
      <div className="flex flex-col">
        <button
          onClick={onOpenSearch}
          title={`Suchen (${SEARCH_SHORTCUT_HINT})`}
          className="w-full flex items-center gap-3 px-4 py-2 text-sm transition-colors cursor-pointer text-ink-muted hover:text-ink-secondary border-l-2 border-transparent hover:bg-surface-1/50"
        >
          <Search size={16} className="shrink-0" />
          <span className="flex-1 text-left truncate">Suchen</span>
          <span className="text-[10px] text-ink-faint shrink-0">{SEARCH_SHORTCUT_HINT}</span>
        </button>
        <div className="border-t border-line my-1" />
      </div>
      <nav aria-label="Story-Navigation" className="flex-1 min-h-0 overflow-y-auto pb-2">
      {renderItem(OVERVIEW)}
      <div className="px-4 pt-4 pb-1 text-xs font-medium text-ink-secondary">Schreiben</div>
      {WRITING_ITEMS.map(renderItem)}
      {openEntities.length > 0 && (
        <div className="flex flex-col">
          <div className="px-4 pt-2 pb-1 text-xs text-ink-muted">Offene Texte</div>
          {openEntities.map((entity) => (
            <div
              key={entity.id}
              className={`group w-full flex items-center gap-2 pl-4 pr-2 py-2.5 text-sm border-l-2 ${
                entity.active
                  ? "text-ink border-ink-secondary bg-surface-1"
                  : "text-ink-muted border-transparent hover:bg-surface-1/50"
              }`}
            >
              <button
                onClick={() => onSelectEntity(entity.id)}
                title={`Weiter schreiben: ${entity.title}`}
                aria-current={entity.active ? "page" : undefined}
                className="flex-1 min-w-0 flex items-center gap-3 cursor-pointer text-left"
              >
                <Pencil size={16} className={`shrink-0 ${entity.active ? "" : "text-ink-muted"}`} />
                <span className="truncate">{entity.title}</span>
              </button>
              <button
                onClick={() => onCloseEntity(entity.id)}
                title={`Text schließen: ${entity.title}`}
                aria-label={`Text schließen: ${entity.title}`}
                className="shrink-0 opacity-50 group-hover:opacity-100 focus-visible:opacity-100 text-ink-faint hover:text-ink-secondary p-0.5 rounded"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="px-4 pt-4 pb-1 text-xs font-medium text-ink-secondary">Planen</div>
      {PLANNING_ITEMS.map(renderItem)}
      <div className="px-4 pt-4 pb-1 text-xs font-medium text-ink-secondary">Nachschlagen</div>
      {REFERENCE_ITEMS.map(renderItem)}
      </nav>
      <div className="flex flex-col">
        <div className="border-t border-line my-1" />
        {BOTTOM_ITEMS.map(renderItem)}
      </div>
    </aside>
  );
}
