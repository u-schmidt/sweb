import { useTranslation } from "react-i18next";
/** AssignSearch — "Zuordnen zu …" auf der Bilder-Seite: Suchfeld plus Trefferliste
 *  aller Einträge, die Bilder tragen können. Enter oder Klick hängt das Bild an
 *  den markierten Eintrag. Die Suche bleibt danach offen (leer), damit ein Bild
 *  in einem Zug an mehrere Einträge kann — etwa an Figur, Ort und Szene. Bereits
 *  verknüpfte Einträge sind abgehakt und nicht wählbar.
 *
 *  Tastatur: ↑/↓ wählen, Enter zuordnen, Escape leert die Suche bzw. schließt
 *  sie, wenn sie leer ist. Das × im Feld leert die Suche (wie üblich);
 *  geschlossen wird über den Zuordnen-Knopf selbst (Umschalter). */

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Home, X } from "lucide-react";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import { assignCandidates } from "../lib/imageAssign";
import type { Entity } from "../types";

const MAX_RESULTS = 50;

interface Props {
  entities: Entity[];
  // "type:id" der Einträge, an denen das Bild schon hängt.
  linked: Set<string>;
  busy: boolean;
  onAssign: (entity: Entity) => void;
  onClose: () => void;
}

export const linkKey = (type: string, id: string) => `${type}:${id}`;

export default function AssignSearch({ entities, linked, busy, onAssign, onClose }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const results = useMemo(() => assignCandidates(entities, query).slice(0, MAX_RESULTS), [entities, query]);
  const isLinked = (e: Entity) => linked.has(linkKey(e.type, e.id));

  // Markierung auf den ersten wählbaren Treffer setzen, wenn sich die Liste ändert.
  useEffect(() => {
    const first = results.findIndex((e) => !isLinked(e));
    setActive(first === -1 ? 0 : first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function move(step: number) {
    if (results.length === 0) return;
    let next = active;
    for (let i = 0; i < results.length; i++) {
      next = (next + step + results.length) % results.length;
      if (!isLinked(results[next])) break;
    }
    setActive(next);
  }

  function choose(entity: Entity | undefined) {
    if (!entity || isLinked(entity) || busy) return;
    onAssign(entity);
    setQuery("");
  }

  return (
    // Füllt die Höhe, die der Aufrufer vorgibt; nur die Trefferliste scrollt.
    <div className="flex-1 min-h-0 flex flex-col rounded-md border border-line-strong bg-surface-0">
      <div className="shrink-0 flex items-center border-b border-line">
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            move(1);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            move(-1);
          } else if (e.key === "Enter") {
            e.preventDefault();
            choose(results[active]);
          } else if (e.key === "Escape") {
            // Erst die Suche leeren, beim zweiten Escape schließen.
            e.preventDefault();
            if (query) setQuery("");
            else onClose();
          }
        }}
        placeholder={t("imageAssign.placeholder")}
        aria-label={t("imageAssign.search")}
        className="flex-1 min-w-0 text-xs bg-transparent px-2.5 py-2 text-ink placeholder:text-ink-faint outline-none"
      />
      {query && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setQuery("")}
          title={t("entryList.clearSearch")}
          aria-label={t("entryList.clearSearch")}
          className="shrink-0 mr-1.5 p-1 rounded text-ink-faint hover:text-ink hover:bg-surface-2"
        >
          <X size={13} />
        </button>
      )}
      </div>
      {results.length === 0 ? (
        <div className="flex-1 px-2.5 py-2 text-xs text-ink-muted">{t("imageAssign.noResults")}</div>
      ) : (
        <ul ref={listRef} className="flex-1 min-h-0 overflow-auto py-1">
          {results.map((entity, index) => {
            const meta = ENTITY_TYPE_META[entity.type];
            const Icon = meta?.icon ?? Home;
            const done = isLinked(entity);
            return (
              <li key={linkKey(entity.type, entity.id)} data-index={index}>
                <button
                  type="button"
                  disabled={done}
                  // mousedown statt click verhindern, damit das Eingabefeld den Fokus behält.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => !done && setActive(index)}
                  onClick={() => choose(entity)}
                  className={`w-full flex items-center gap-2 px-2.5 py-1 text-left text-sm ${
                    done ? "text-ink-faint cursor-default" : index === active ? "bg-surface-2 text-ink" : "text-ink"
                  }`}
                >
                  <Icon size={13} className={`shrink-0 ${meta?.color ?? "text-ink-secondary"}`} />
                  <span className="truncate">{entity.title || entity.id}</span>
                  <span className="shrink-0 text-xs text-ink-faint">{t(entity.type === "story" ? "nav.story" : `entity.${entity.type}`, { defaultValue: entity.type })}</span>
                  {done && <Check size={13} className="ml-auto shrink-0 text-ink-muted" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
