import { useTranslation } from "react-i18next";
/** EntityListColumn — linke Spalte der Master-Detail-Sichten: Kopfzeile
 *  (Icon, Label, Anzahl, "Neu"-Button + optional Sort-Icon), Suche + Liste.
 *  War identisch in CharactersPage/LocationsPage/ChaptersPage/ConceptsPage
 *  dupliziert; jetzt eine gemeinsame Komponente (auch ScenesView
 *  nutzt sie). Der Zeilen-Untertitel (Rolle/Parent/Szenenzahl/...) bleibt pro
 *  Seite verschieden -> `renderSubtitle`.
 *
 *  Die Suche filtert lokal nach Titel — ohne sie werden Listen ab einer
 *  Handvoll Einträgen schnell unhandlich (kein Scroll-Ersatz, aber ein Anfang).
 *
 *  Optional zuschaltbar (alle default false → altes Verhalten für ScenesView
 *  & Co.):
 *   - `showSort`              Sortier-Icon in der Kopfzeile (kompaktes
 *                             Popover mit den zwei Optionen, kein Dropdown-
 *                             Container-Block in der Liste)
 *   - `showStatusFilter`      4 Punkte zum Klicken unter der Suche (Punkt
 *                             statt Chip → gleiche Sprache wie der Status-
 *                             Punkt in jeder Zeile; Hover-Tooltip zeigt Label)
 *   - `showStatusDot`         Farbiger Status-Punkt links vom Titel in jeder
 *                             Zeile
 *
 *  Status-Filter- und Punkt-Farben kommen aus `lib/statusMeta` — denselben
 *  Klassen wie die Header-Pills, damit alles konsistent ist. */

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ArrowUpDown, Plus, Search, X } from "lucide-react";
import type { Entity } from "../../types";
import { STATUS_STAGES, statusStage } from "../../lib/statusMeta";

type SortKey = "title" | "created" | "chain";

interface Props {
  icon: ReactNode;
  label: string; // z.B. "Charaktere"
  items: Entity[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate: () => void;
  createTitle: string; // z.B. "Neuer Charakter"
  emptyText: string; // z.B. "Noch keine Charaktere."
  renderSubtitle?: (item: Entity) => ReactNode;
  // Optionaler Slot VOR dem Titel (z.B. Kapitel-Nummer). Default undefined.
  renderPrefix?: (item: Entity) => ReactNode;

  // Phase-A-Features (siehe Kommentar oben). Default off — bestehende Aufrufer
  // (ScenesView, andere Pages) verhalten sich exakt wie vorher.
  showSort?: boolean;
  showStatusFilter?: boolean;
  showStatusDot?: boolean;
  // Start-Sortierkey. Default "title". "chain" heißt: `items` kommt bereits in
  // der gewünschten Reihenfolge an (Aufrufer hat schon sortiert) — hier nur
  // stabil halten, nicht neu sortieren. Was diese Reihenfolge bedeutet,
  // variiert je nach Seite (Kapitel: after:-Kette; Szenen: Timeline-Position)
  // und wird über `chainLabel` benannt.
  defaultSortKey?: SortKey;
  // Anzeigename für die "chain"-Option in Tooltip/Popover. Default
  // "Kapitelreihenfolge" (Kapitel-Seite). Szenen setzen "Chronologisch".
  chainLabel?: string;

  // Optionaler Slot in der Kopfzeile (vor dem "+"-Button) für seiten-spezifische
  // Steuerelemente, die die Liste betreffen (z.B. ScenesView-Filter-Popover).
  // Default undefined → keine Änderung für bestehende Aufrufer.
  headerActions?: ReactNode;
}

export default function EntityListColumn({
  icon,
  label,
  items,
  selectedId,
  onSelect,
  onCreate,
  createTitle,
  emptyText,
  renderSubtitle,
  renderPrefix,
  showSort = false,
  showStatusFilter = false,
  showStatusDot = false,
  defaultSortKey = "title",
  chainLabel: chainLabelProp,
  headerActions,
}: Props) {
  const { t, i18n } = useTranslation();
  const chainLabel = chainLabelProp ?? t("entryList.chain");
  const sortLabels = { title: t("entryList.sortTitle"), created: t("entryList.sortCreated"), chain: chainLabel };
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>(defaultSortKey);
  // Status-Filter: leeres Set = "Alle" (kein Filter aktiv). Multi-Select.
  const [statusFilter, setStatusFilter] = useState<Set<string>>(new Set());

  // Sort-Popover. Eigener Mini-State statt Dropdown-Komponente, weil das Set
  // genau 2 Optionen hat und der Container-Klick-Bereich viel kleiner ist als
  // der volle Dropdown — Popover rechts unten vom Icon, schließt bei Klick
  // außerhalb oder erneuter Wahl.
  const [sortOpen, setSortOpen] = useState(false);
  const sortPopoverRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sortOpen) return;
    function onDocClick(e: MouseEvent) {
      if (sortPopoverRef.current && !sortPopoverRef.current.contains(e.target as Node)) {
        setSortOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [sortOpen]);

  // Suchquery zuerst (Text-Filter), dann Status (nur wenn aktiv), dann Sort.
  // Suchquery bleibt für ALLE Aufrufer erhalten (auch ohne showStatusFilter).
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = items;
    if (q) out = out.filter((item) => (item.title || item.id).toLowerCase().includes(q));
    if (showStatusFilter && statusFilter.size > 0) {
      out = out.filter((item) => statusFilter.has(item.status ?? ""));
    }
    if (showSort) {
      out = [...out].sort((a, b) => {
        if (sortKey === "created") {
          return (b.created ?? "").localeCompare(a.created ?? "");
        }
        if (sortKey === "chain") {
          // Kapitelreihenfolge: Ankunftsreihenfolge beibehalten (das Backend
          // liefert die Kapitel bereits nach after:-Kette sortiert). Kein
          // Umsortieren — nur stabil halten.
          return 0;
        }
        // title
        return (a.title || a.id).localeCompare(b.title || b.id, undefined, { sensitivity: "base" });
      });
    }
    return out;
  }, [items, query, sortKey, statusFilter, showSort, showStatusFilter]);

  // Chip-Toggle: Klick auf aktiven Punkt = raus aus dem Filter, Klick auf
  // anderen = dazu. Reihenfolge ist die aus STATUS_STAGES (== Reihenfolge
  // der Header-Pills: Neu/Entwurf/Geprüft/Fertig).
  function toggleStage(key: string) {
    setStatusFilter((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <div className="w-64 shrink-0 border-r border-line flex flex-col min-h-0">
      <div className="px-4 py-3 border-b border-line flex items-center gap-2 shrink-0">
        {icon}
        <span className="text-sm font-semibold text-ink">{label}</span>
        <span className="text-xs text-ink-faint ml-auto">{items.length.toLocaleString(i18n.resolvedLanguage)}</span>
        {/* Sortierung als Icon-Button in der Kopfzeile (kein eigener Block).
            Spart die ~36px Container-Höhe gegenüber dem vorigen Dropdown. */}
        {showSort && items.length > 0 && (
          <div className="relative" ref={sortPopoverRef}>
            <button
              onClick={() => setSortOpen((o) => !o)}
              title={t("entryList.sortBy", { order: sortLabels[sortKey] })}
              aria-label={t("entryList.sortLabel")}
              className={`p-1 rounded transition-colors ${
                sortOpen
                  ? "text-ink bg-surface-2"
                  : "text-ink-muted hover:text-ink hover:bg-surface-2"
              }`}
            >
              <ArrowUpDown size={13} />
            </button>
            {sortOpen && (
              <div className="absolute right-0 top-full mt-1 z-20 bg-surface-1 border border-line-strong rounded shadow-xl overflow-hidden min-w-[10rem]">
                {defaultSortKey === "chain" && (
                  <button
                    onClick={() => { setSortKey("chain"); setSortOpen(false); }}
                    className={`block w-full text-left px-3 py-1.5 text-xs ${
                      sortKey === "chain"
                        ? "bg-surface-2 text-ink"
                        : "text-ink-secondary hover:bg-surface-2 hover:text-ink"
                    }`}
                  >
                    {chainLabel}
                  </button>
                )}
                <button
                  onClick={() => { setSortKey("title"); setSortOpen(false); }}
                  className={`block w-full text-left px-3 py-1.5 text-xs ${
                    sortKey === "title"
                      ? "bg-surface-2 text-ink"
                      : "text-ink-secondary hover:bg-surface-2 hover:text-ink"
                  }`}
                >
                  {t("entryList.sortTitle")}
                </button>
                <button
                  onClick={() => { setSortKey("created"); setSortOpen(false); }}
                  className={`block w-full text-left px-3 py-1.5 text-xs ${
                    sortKey === "created"
                      ? "bg-surface-2 text-ink"
                      : "text-ink-secondary hover:bg-surface-2 hover:text-ink"
                  }`}
                >
                  {t("entryList.sortCreated")}
                </button>
              </div>
            )}
          </div>
        )}
        {/* Seiten-spezifische Aktionen (z.B. ScenesView-Filter). Bewusst direkt
            vor dem "+"-Button — teilt dessen kompakten Icon-Look in der
            Kopfzeile, bläht die Liste nicht auf. */}
        {headerActions}
        <button
          onClick={onCreate}
          title={createTitle}
          className="text-ink-muted hover:text-ink hover:bg-surface-2 p-1 rounded transition-colors"
        >
          <Plus size={14} />
        </button>
      </div>

      {items.length > 0 && (
        <div className="px-3 py-1.5 border-b border-line/70 shrink-0 relative">
          <Search size={12} className="absolute left-5 top-1/2 -translate-y-1/2 text-ink-faint pointer-events-none" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("picker.search")}
            className="w-full bg-surface-0 border border-line rounded pl-7 pr-6 py-1 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-ink-muted"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              title={t("entryList.clearSearch")}
              className="absolute right-4 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink-secondary"
            >
              <X size={12} />
            </button>
          )}
        </div>
      )}

      {/* Status-Filter als kompakte Punkte-Reihe. Punkt = einzige Anzeige,
          Hover-Tooltip zeigt Label. Aktive Punkte bekommen einen Ring statt
          eine Hintergrundfarbe — selbe Dot-Sprache wie in jeder Zeile,
          vergrößerter Sichtbarkeits-Hint bei Aktivierung. Spart Platz UND
          bleibt konsistent mit dem Status-Punkt in den Zeilen. */}
      {showStatusFilter && items.length > 0 && (
        <div className="px-3 py-1 border-b border-line/70 shrink-0 flex items-center gap-2">
          <span className="text-[10px] uppercase tracking-wide text-ink-faint shrink-0">{t("entryList.filter")}</span>
          {STATUS_STAGES.map((stage) => {
            const active = statusFilter.has(stage.key);
            return (
              <button
                key={stage.key || "_empty"}
                onClick={() => toggleStage(stage.key)}
                title={t("entryList.filterStatusTitle", { status: t(`status.${stage.key || "new"}`) })}
                aria-label={t("entryList.filterStatus", { status: t(`status.${stage.key || "new"}`) })}
                className={`w-2.5 h-2.5 rounded-full shrink-0 transition-all ${stage.dotClass} ${
                  active ? "ring-2 ring-ink-secondary ring-offset-1 ring-offset-surface-0 scale-125" : "opacity-50 hover:opacity-100"
                }`}
              />
            );
          })}
        </div>
      )}

      <div className="flex-1 overflow-auto">
        {items.length === 0 && <p className="p-4 text-sm text-ink-muted">{emptyText}</p>}
        {items.length > 0 && filtered.length === 0 && (
          <p className="p-4 text-sm text-ink-faint">{query.trim() ? t("entryList.noMatches", { query }) : t("search.empty")}</p>
        )}
        {filtered.map((item) => {
          const active = item.id === selectedId;
          const stage = showStatusDot ? statusStage(item.status ?? "") : null;
          return (
            <button
              key={item.id}
              onClick={() => onSelect(item.id)}
              className={`w-full text-left px-4 py-2.5 border-b border-line/50 transition-colors ${
                active
                  ? "bg-surface-1 text-ink"
                  : "text-ink-secondary hover:bg-surface-1/50 hover:text-ink"
              }`}
            >
              <div className="flex items-center gap-2">
                {showStatusDot && stage && (
                  <span
                    title={t("entryList.status", { status: t(`status.${stage.key || "new"}`) })}
                    className={`w-2 h-2 rounded-full shrink-0 ${stage.dotClass}`}
                  />
                )}
                {renderPrefix?.(item)}
                <span className="text-sm font-medium truncate">{item.title}</span>
              </div>
              {renderSubtitle?.(item)}
            </button>
          );
        })}
      </div>
    </div>
  );
}