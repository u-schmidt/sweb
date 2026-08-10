/** RelationRow — eine anklickbare Zeile in einer Beziehungen-Seitenleiste
 *  (z.B. Kind-Ort, Szene, ...). War zuerst in LocationsPage lokal definiert;
 *  jetzt gemeinsam mit CharactersPage genutzt. */

import type { LucideIcon } from "lucide-react";

interface Props {
  icon: LucideIcon;
  iconClassName: string;
  title: string;
  subtitle?: string;
  badge?: string;
  onClick: () => void;
}

export default function RelationRow({ icon: Icon, iconClassName, title, subtitle, badge, onClick }: Props) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-2 text-left px-2 py-1.5 rounded hover:bg-zinc-900 transition-colors"
    >
      <Icon size={13} className={`shrink-0 ${iconClassName}`} />
      <div className="min-w-0 flex-1">
        <div className="text-sm text-zinc-200 truncate">{title}</div>
        {subtitle && <div className="text-xs text-zinc-500 truncate">{subtitle}</div>}
      </div>
      {badge && (
        <span className="text-[9px] uppercase tracking-wide text-amber-400 border border-amber-500/40 rounded px-1.5 py-0.5 shrink-0">
          {badge}
        </span>
      )}
    </button>
  );
}
