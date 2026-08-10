/** Sidebar — linke Navigation für Sweb. Icon + Label nebeneinander, nicht
 *  mehr nur Icon mit Tooltip (Icon-only war ein Discoverability-Problem für
 *  Erstnutzer — man musste jeden Eintrag einzeln hovern, um zu wissen, was
 *  er tut). */

import { Home, BookOpen, Map, MapPin, Users, Layers, Lightbulb, GitBranch, Network, Settings, LucideIcon } from "lucide-react";

type NavItem = {
  icon: LucideIcon;
  label: string;
  view: string;
};

const NAV_ITEMS: NavItem[] = [
  { icon: Home, label: "Story", view: "story" },
  { icon: BookOpen, label: "Szenen", view: "scenes" },
  { icon: Map, label: "Timeline", view: "timeline" },
  { icon: Network, label: "Graph", view: "graph" },
  { icon: Layers, label: "Kapitel", view: "chapters" },
  { icon: MapPin, label: "Orte", view: "locations" },
  { icon: Users, label: "Charaktere", view: "characters" },
  { icon: Lightbulb, label: "Konzepte", view: "concepts" },
  { icon: GitBranch, label: "Storylines", view: "storylines" },
];

const BOTTOM_ITEMS: NavItem[] = [
  { icon: Settings, label: "Einstellungen", view: "settings" },
];

interface Props {
  currentView: string;
  onNavigate: (view: string) => void;
}

export default function Sidebar({ currentView, onNavigate }: Props) {
  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const active = currentView === item.view;
    return (
      <button
        key={item.view}
        onClick={() => onNavigate(item.view)}
        title={item.label}
        className={`
          w-full flex items-center gap-3
          px-4 py-2.5 text-sm transition-colors cursor-pointer
          ${active
            ? "text-zinc-100 border-l-2 border-zinc-400 bg-zinc-900"
            : "text-zinc-500 hover:text-zinc-300 border-l-2 border-transparent hover:bg-zinc-900/50"
          }
        `}
      >
        <Icon size={16} className="shrink-0" />
        <span className="truncate">{item.label}</span>
      </button>
    );
  };

  return (
    <aside className="w-48 bg-zinc-950 border-r border-zinc-800 flex flex-col shrink-0">
      <div className="flex flex-col">{NAV_ITEMS.map(renderItem)}</div>
      <div className="flex-1" />
      <div className="flex flex-col">
        <div className="border-t border-zinc-800 my-1" />
        {BOTTOM_ITEMS.map(renderItem)}
      </div>
    </aside>
  );
}
