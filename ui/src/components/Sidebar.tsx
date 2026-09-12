/** Sidebar — linke Navigation für Sweb. Icon + Label nebeneinander, nicht
 *  mehr nur Icon mit Tooltip (Icon-only war ein Discoverability-Problem für
 *  Erstnutzer — man musste jeden Eintrag einzeln hovern, um zu wissen, was
 *  er tut). */

import { Home, BookOpen, Map, MapPin, Users, Layers, Lightbulb, Network, NotebookText, Settings, Pencil, X, LucideIcon } from "lucide-react";

type NavItem = {
  icon: LucideIcon;
  label: string;
  view: string;
};

const NAV_ITEMS: NavItem[] = [
  { icon: Home, label: "Story", view: "story" },
  { icon: Layers, label: "Kapitel", view: "chapters" },
  { icon: BookOpen, label: "Szenen", view: "scenes" },
  { icon: NotebookText, label: "Manuskript", view: "manuscript" },
  { icon: Map, label: "Timeline", view: "timeline" },
  { icon: Network, label: "Graph", view: "graph" },
  { icon: Users, label: "Charaktere", view: "characters" },
  { icon: MapPin, label: "Orte", view: "locations" },
  { icon: Lightbulb, label: "Konzepte", view: "concepts" },
];

const BOTTOM_ITEMS: NavItem[] = [
  { icon: Settings, label: "Einstellungen", view: "settings" },
];

interface Props {
  currentView: string;
  onNavigate: (view: string) => void;
  // Editor-Sitzung, die im Hintergrund offen ist (auch während man gerade
  // eine andere Sicht durchsucht) — löst das Navigations-Problem, dass ein
  // Sidebar-Klick weg vom Editor sonst nur über Szene -> Version -> Bearbeiten
  // wieder rückgängig zu machen war. `active`: gerade sichtbar (Highlight wie
  // bei den anderen Einträgen).
  editingEntity: { title: string; active: boolean } | null;
  onResumeEditor: () => void;
  onDismissEditor: () => void;
}

export default function Sidebar({ currentView, onNavigate, editingEntity, onResumeEditor, onDismissEditor }: Props) {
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
      <div className="flex flex-col">{NAV_ITEMS.map(renderItem)}</div>
      {editingEntity && (
        <div className="flex flex-col">
          <div className="border-t border-line my-1" />
          <div
            className={`group w-full flex items-center gap-2 pl-4 pr-2 py-2.5 text-sm border-l-2 ${
              editingEntity.active
                ? "text-ink border-ink-secondary bg-surface-1"
                : "text-ink-muted border-transparent hover:bg-surface-1/50"
            }`}
          >
            <button
              onClick={onResumeEditor}
              title={`Zurück zum Editor: ${editingEntity.title}`}
              className="flex-1 min-w-0 flex items-center gap-3 cursor-pointer text-left"
            >
              <Pencil size={16} className={`shrink-0 ${editingEntity.active ? "" : "text-ink-muted"}`} />
              <span className="truncate">{editingEntity.title}</span>
            </button>
            <button
              onClick={onDismissEditor}
              title="Editor-Sitzung schließen"
              aria-label="Editor-Sitzung schließen"
              className="shrink-0 opacity-0 group-hover:opacity-100 text-ink-faint hover:text-ink-secondary p-0.5 rounded"
            >
              <X size={12} />
            </button>
          </div>
        </div>
      )}
      <div className="flex-1" />
      <div className="flex flex-col">
        <div className="border-t border-line my-1" />
        {BOTTOM_ITEMS.map(renderItem)}
      </div>
    </aside>
  );
}
