import { useTranslation } from "react-i18next";
/** CharacterPathTab — vertikaler Charakter-Pfad als SidePanel-Tab (siehe
 *  docs/devlog.md, Problem 4). Ursprünglich Tab B des
 *  scene-gebundenen SceneContextRail ("wo war die Person davor, wo geht's
 *  danach hin?", ohne den Editor zu verlassen); inzwischen zweiter Tenant:
 *  CharactersPage nutzt denselben Tab, um den Pfad des gerade gewählten
 *  Charakters neben Beschreibung/Szenen/Beziehungen zu zeigen, statt dafür
 *  eine dritte eigene Darstellung zu bauen.
 *
 *  `currentSceneId` ist optional, weil nur der Editor-Tenant eine "das ist
 *  die Szene, an der ich gerade schreibe"-Referenz hat (Ring um den Punkt,
 *  "zurück zu jetzt"-Leiste) — CharactersPage hat keine aktuelle Szene,
 *  zeigt also einfach den ganzen Pfad ohne Jetzt-Markierung.
 *
 *  Ehemals gab es daneben noch CharacterPathView (horizontale "U-Bahn-
 *  Linie", eigene Seite) — inzwischen entfernt: mit zwei Tenants, die diesen
 *  Tab jederzeit erreichbar machen, trug die separate Seite ihr Gewicht
 *  nicht mehr (siehe docs/devlog.md). */

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Crosshair, MapPin } from "lucide-react";
import { buildCharacterPath, type PathStop } from "../lib/characterPath";
import { statusStage } from "../lib/statusMeta";
import type { Entity, Edge, TimelineItem } from "../types";

export function CharacterPathTab({
  subjectId,
  currentSceneId = null,
  timeline,
  timelineError,
  entities,
  edges,
  colorMap,
  onSelectSubject,
  onNavigateToEntity,
}: {
  subjectId: string | null;
  currentSceneId?: string | null;
  timeline: TimelineItem[] | null;
  timelineError: string | null;
  entities: Entity[];
  edges: Edge[];
  colorMap: Map<string, string>;
  onSelectSubject: (id: string) => void;
  onNavigateToEntity?: (view: string, id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  // ACHTUNG: alle Hooks müssen vor jedem bedingten Return stehen (Rules of
  // Hooks) — `timeline`/`subject` sind erst nach dem ersten full_timeline-
  // Roundtrip vorhanden, deshalb werden `subject`/`stops`/`nowIndex` unten
  // als einfache, defensiv auf "noch nicht da" fallende Werte berechnet
  // (leeres Array statt früherem Return), NICHT die Hook-Aufrufe selbst
  // übersprungen.
  const containerRef = useRef<HTMLDivElement>(null);
  const stopRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [topVisibleIndex, setTopVisibleIndex] = useState(0);

  const subject = subjectId ? entities.find((e) => e.id === subjectId) ?? null : null;
  const stops = timeline && subject ? buildCharacterPath(subject.id, timeline, entities, edges) : [];
  const nowIndex = currentSceneId ? stops.findIndex((s) => s.scene.id === currentSceneId) : -1;

  // Beim Öffnen/Subjektwechsel auf die aktuelle Szene scrollen, statt am
  // Anfang des Pfads zu starten — nur relevant, wenn es überhaupt eine
  // Jetzt-Szene gibt (siehe Komponentenkommentar oben).
  useEffect(() => {
    if (nowIndex < 0) return;
    const el = stopRefs.current.get(stops[nowIndex].scene.id);
    el?.scrollIntoView({ block: "start" });
    setTopVisibleIndex(nowIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject?.id, currentSceneId]);

  if (timelineError) {
    return <div className="p-3 text-xs text-red-400">{t("app.error", { detail: timelineError })}</div>;
  }
  if (!timeline) {
    return <div className="p-3 text-xs text-ink-muted">{t("characterPath.loading")}</div>;
  }
  if (!subject) {
    return <div className="p-3 text-xs text-ink-faint">{t("characterPath.noCharacter")}</div>;
  }

  function handleScroll() {
    const top = containerRef.current?.scrollTop ?? 0;
    let closest = 0;
    let closestDist = Infinity;
    stops.forEach((stop, i) => {
      const el = stopRefs.current.get(stop.scene.id);
      if (!el) return;
      const dist = Math.abs(el.offsetTop - top);
      if (dist < closestDist) {
        closestDist = dist;
        closest = i;
      }
    });
    setTopVisibleIndex(closest);
  }

  function scrollToNow() {
    if (nowIndex < 0) return;
    stopRefs.current.get(stops[nowIndex].scene.id)?.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  // Abstand zwischen der aktuell oben im Scroll-Bereich sichtbaren Station
  // und "jetzt" — unabhängig davon, ob die Jetzt-Karte selbst noch sichtbar
  // ist (siehe Orientierungsleiste unten). Ohne Jetzt-Szene (nowIndex < 0)
  // bleibt delta 0, die Leiste wird dadurch nie angezeigt.
  const delta = nowIndex >= 0 ? topVisibleIndex - nowIndex : 0;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 py-2 border-b border-line shrink-0 flex items-center gap-1.5">
        <span className="text-xs font-medium text-ink truncate flex-1">{subject.title}</span>
        <span className="text-[10px] text-ink-faint shrink-0">
          {t("writing.sceneCount", { count: stops.length, formatted: stops.length.toLocaleString(i18n.resolvedLanguage) })}
        </span>
      </div>

      {nowIndex >= 0 && delta !== 0 && (
        <button
          onClick={scrollToNow}
          title={t("characterPath.backToScene")}
          className="w-full flex items-center gap-1.5 px-3 py-1.5 border-b border-line bg-surface-1 text-[11px] text-ink-secondary hover:text-ink shrink-0"
        >
          {delta < 0 ? <ChevronUp size={12} className="shrink-0" /> : <ChevronDown size={12} className="shrink-0" />}
          <span className="flex-1 text-left truncate">
            {t(delta < 0 ? "characterPath.before" : "characterPath.after", { distance: Math.abs(delta).toLocaleString(i18n.resolvedLanguage), title: stops[nowIndex].scene.title })}
          </span>
          <Crosshair size={12} className="shrink-0" />
        </button>
      )}

      {stops.length === 0 ? (
        <p className="p-3 text-xs text-ink-faint">{t("characterPath.noScenes", { title: subject.title })}</p>
      ) : (
        <div ref={containerRef} onScroll={handleScroll} className="flex-1 min-h-0 overflow-y-auto p-2.5">
          {stops.map((stop, i) => (
            <div key={stop.scene.id}>
              <PathStopRow
                stop={stop}
                isNow={i === nowIndex}
                colorMap={colorMap}
                onNavigateToEntity={onNavigateToEntity}
                onSelectSubject={onSelectSubject}
                refCb={(el) => {
                  if (el) stopRefs.current.set(stop.scene.id, el);
                  else stopRefs.current.delete(stop.scene.id);
                }}
              />
              {i < stops.length - 1 && (
                <div className="flex justify-start pl-[10px]">
                  <div className="w-px h-2.5 bg-line" />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Eine Station im vertikalen Pfad. Zwei getrennte Kanäle (siehe
// docs/devlog.md Problem 4) statt einer gemeinsamen Farbe: der
// Punkt ist nach Szenen-STATUS gefärbt (gray/amber/blue/emerald, dieselbe
// Palette wie überall sonst, siehe statusMeta.tsx), "das ist die Szene, an
// der ich gerade schreibe" ist ein Ring um den Punkt plus Kartenhighlight —
// sonst würde eine fertige ("final", grün) Szene die Jetzt-Markierung
// verschlucken.
function PathStopRow({
  stop,
  isNow,
  colorMap,
  onNavigateToEntity,
  onSelectSubject,
  refCb,
}: {
  stop: PathStop;
  isNow: boolean;
  colorMap: Map<string, string>;
  onNavigateToEntity?: (view: string, id: string) => void;
  onSelectSubject: (id: string) => void;
  refCb: (el: HTMLDivElement | null) => void;
}) {
  const { t } = useTranslation();
  const stage = statusStage(stop.scene.status);
  return (
    <div ref={refCb} className="flex gap-2 py-1">
      <div className="flex flex-col items-center pt-2 shrink-0">
        <span
          className={`block w-2.5 h-2.5 rounded-full ${stage.dotClass} ${
            isNow ? "ring-2 ring-offset-1 ring-offset-surface-0 ring-sky-400" : ""
          }`}
          title={t(`status.${stage.key || "new"}`)}
        />
      </div>
      <div
        className={`flex-1 min-w-0 rounded-md border px-2 py-1.5 space-y-1 ${
          isNow ? "border-sky-500/50 bg-sky-500/5" : "border-line bg-surface-1"
        }`}
      >
        <button
          onClick={() => onNavigateToEntity?.("scenes", stop.scene.id)}
          className="block w-full text-left text-xs font-medium text-ink hover:underline truncate"
          title={stop.scene.title}
        >
          {stop.scene.title}
        </button>

        {stop.location && (
          <button
            onClick={() => onNavigateToEntity?.("locations", stop.location!.id)}
            className="inline-flex items-center gap-1 text-[11px] text-ink-muted hover:text-ink-secondary min-w-0 max-w-full"
          >
            <MapPin size={10} className="shrink-0" />
            <span className="truncate">{stop.location.title}</span>
          </button>
        )}

        {stop.companions.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5">
            {stop.companions.map((c) => (
              <button
                key={c.id}
                onClick={() => onSelectSubject(c.id)}
                title={t("characterPath.showPath", { title: c.title })}
                className={`text-[10px] px-1.5 py-0.5 rounded-full hover:brightness-110 transition-[filter] ${
                  colorMap.get(c.id) ?? "bg-surface-2 text-ink-secondary"
                }`}
              >
                {c.title}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
