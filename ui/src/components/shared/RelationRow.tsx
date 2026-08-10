/** RelationRow — eine anklickbare Verknüpfungs-"Chip" (Kind-Ort, Szene, ...).
 *  Bewusst als kompaktes Pill statt einer vollen Listenzeile: die Detailseiten
 *  (Locations/Characters) sind zwischen Sidebar, Entitäten-Liste und
 *  Chat-Panel ohnehin knapp an Horizontalplatz, eine feste Beziehungen-Spalte
 *  hätte das weiter verschärft. Der Subtitle (z.B. Ort/Kapitel einer Szene)
 *  läuft deshalb als natives `title`-Tooltip statt als sichtbarer Text. */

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
      title={subtitle}
      className="inline-flex items-center gap-1.5 text-xs bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-600 rounded-full pl-2 pr-3 py-1 transition-colors max-w-full"
    >
      <Icon size={12} className={`shrink-0 ${iconClassName}`} />
      <span className="text-zinc-200 truncate">{title}</span>
      {badge && (
        <span className="text-[9px] uppercase tracking-wide text-amber-400 shrink-0">{badge}</span>
      )}
    </button>
  );
}
