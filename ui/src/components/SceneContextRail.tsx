/** SceneContextRail — docked, persistent Panel neben dem Scene-Editor
 *  (siehe EditorView), das die Entitäten zeigt, die die gerade geöffnete
 *  Scene referenziert (Fokus-Charakter, Ort, weitere Anwesende) — als
 *  kompakte Karten mit Direkt-Bearbeitung (Status/Rolle/Kurzfassung der
 *  Beschreibung), damit ein Charakter/Ort nicht mehr "aus den Augen, aus
 *  dem Sinn" gerät, nur weil ihn zu aktualisieren bisher bedeutete, die
 *  Szene zu verlassen.
 *
 *  Datenquelle: `story.edges` (siehe getSceneContext/graph.rs) statt
 *  händisch gelesener Scene-Felder — funktioniert dadurch typ-generisch statt
 *  Scene-spezifisch, siehe docs/ux-workflow-notes.md (Problem 1).
 *
 *  Resize/Einklappen ist bewusst 1:1 vom ChatPanel übernommen (eigene
 *  localStorage-Keys, sonst identisches Verhalten) — dieselbe Geste, die der
 *  Nutzer für Chat schon kennt, statt eine neue Interaktion einzuführen. Rail
 *  und Chat werden NICHT verzahnt (kein gemeinsamer Tab-Zustand): beide
 *  sollen gleichzeitig offen sein können (Charakter im Chat besprechen UND
 *  seine Karte direkt danebenhaben). */

import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Crosshair,
  ExternalLink,
  Eye,
  Layers,
  MapPin,
  Pencil,
  Route,
} from "lucide-react";
import { invoke } from "../runtime/tauri";
import { getSceneContext } from "../lib/sceneContext";
import { buildCharacterPath, type PathStop } from "../lib/characterPath";
import { useCharacterColors } from "../lib/characterColors";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import { STATUS_STAGES, statusStage } from "../lib/statusMeta";
import { renderMarkdown } from "../lib/markdown";
import CodeMirrorEditor from "./CodeMirrorEditor";
import type { Entity, Edge, TimelineItem } from "../types";

const DEFAULT_WIDTH = 300;
const MIN_WIDTH = 240;
const MAX_WIDTH = 480;
const COLLAPSED_WIDTH = 44;
const WIDTH_STORAGE_KEY = "sweb.contextRailWidth";
const COLLAPSED_STORAGE_KEY = "sweb.contextRailCollapsed";
const AUTOSAVE_DELAY_MS = 800;

function loadStoredWidth(): number {
  const raw = Number(window.localStorage.getItem(WIDTH_STORAGE_KEY));
  return raw >= MIN_WIDTH && raw <= MAX_WIDTH ? raw : DEFAULT_WIDTH;
}

interface Props {
  sceneId: string;
  entities: Entity[];
  edges: Edge[];
  bodies: Record<string, string>;
  storyPath: string;
  onReload: () => Promise<void>;
  onNavigateToEntity?: (view: string, id: string) => void;
  // Sprung in die Pfad-Ansicht (siehe CharacterPathView, Problem 3) für den
  // Charakter der Karte — nur Charaktere haben einen Pfad, EntityQuickCard
  // blendet den Button für Orte selbst aus.
  onShowPath?: (characterId: string) => void;
}

export default function SceneContextRail({ sceneId, entities, edges, bodies, storyPath, onReload, onNavigateToEntity, onShowPath }: Props) {
  const [width, setWidth] = useState<number>(loadStoredWidth);
  const [collapsed, setCollapsed] = useState<boolean>(
    () => window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === "1"
  );
  const [resizing, setResizing] = useState(false);
  // Welche "weiteren Anwesenden" gerade zur vollen Karte aufgeklappt sind
  // (nicht standardmäßig alle offen — sonst bläst eine Szene mit 4-5
  // Anwesenden den Rail sofort auf).
  const [expandedOthers, setExpandedOthers] = useState<Set<string>>(new Set());

  // Tab B (siehe docs/ux-workflow-notes.md Problem 4): derselbe Rail, aber
  // statt der Bezugs-Karten ein vertikaler Pfad für EINEN Charakter. Subjekt
  // ist standardmäßig der Fokus-Charakter der offenen Szene (null = "nimm den
  // aktuellen Fokus"); ein Klick auf einen Begleiter-Chip im Pfad selbst
  // überschreibt es. Setzt beim Szenenwechsel bewusst zurück auf den neuen
  // Fokus, statt ein einmal gewähltes Subjekt über Szenen hinweg
  // mitzuschleppen — das deckt den Alltagsfall ("wer war hier gerade?") ohne
  // zusätzlichen Zustand, den man sonst manuell wieder zurücksetzen müsste.
  const [activeTab, setActiveTab] = useState<"context" | "path">("context");
  const [pathSubjectId, setPathSubjectId] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<TimelineItem[] | null>(null);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const characterColors = useCharacterColors(entities, edges);

  useEffect(() => {
    window.localStorage.setItem(WIDTH_STORAGE_KEY, String(width));
  }, [width]);
  useEffect(() => {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0");
  }, [collapsed]);
  // Aufklapp-Zustand hängt an der Szene, nicht an der App-Lebensdauer.
  useEffect(() => {
    setExpandedOthers(new Set());
    setPathSubjectId(null);
  }, [sceneId]);

  // Dieselbe Quelle wie CharacterPathView (siehe characterPath.ts) — ein
  // einziger full_timeline-Aufruf pro Story statt einer zweiten,
  // selbstgebauten chronologischen Sortierung.
  useEffect(() => {
    let cancelled = false;
    invoke<TimelineItem[]>("full_timeline", { path: storyPath })
      .then((items) => {
        if (!cancelled) setTimeline(items);
      })
      .catch((e) => {
        if (!cancelled) setTimelineError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [storyPath]);

  function toggleOther(id: string) {
    setExpandedOthers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Drag-Resize über den linken Rand — siehe ChatPanel.tsx für dasselbe Muster.
  function onResizeMouseDown(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    setResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    function handleMove(ev: MouseEvent) {
      const delta = startX - ev.clientX; // nach links ziehen = breiter
      setWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + delta)));
    }
    function handleUp() {
      setResizing(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    }
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  }

  if (collapsed) {
    return (
      <aside
        className="shrink-0 border-l border-line bg-surface-0 flex flex-col items-center py-3 gap-3"
        style={{ width: COLLAPSED_WIDTH }}
      >
        <button
          onClick={() => setCollapsed(false)}
          title="Kontext einblenden"
          className="text-ink-muted hover:text-ink p-1.5 rounded hover:bg-surface-1"
        >
          <ChevronLeft size={16} />
        </button>
        <Layers size={15} className="text-ink-faint" />
      </aside>
    );
  }

  const context = getSceneContext(sceneId, entities, edges);
  const isEmpty = !context.focus && !context.location && context.others.length === 0;
  // Default-Subjekt für Tab B: der Fokus-Charakter, sonst der erste
  // Anwesende (nicht jede Szene hat einen Fokus) — überschreibbar per Klick
  // auf einen Begleiter-Chip im Pfad selbst (siehe pathSubjectId oben).
  const pathSubjectIdEffective = pathSubjectId ?? context.focus?.id ?? context.others[0]?.id ?? null;

  return (
    <aside
      className="relative shrink-0 border-l border-line flex flex-col min-h-0 bg-surface-0"
      style={{ width }}
    >
      <div
        onMouseDown={onResizeMouseDown}
        onDoubleClick={() => setWidth(DEFAULT_WIDTH)}
        title="Breite ziehen (Doppelklick: zurücksetzen)"
        className="absolute -left-1 top-0 bottom-0 w-2 cursor-col-resize z-10 group"
      >
        <div
          className={`w-px h-full mx-auto transition-colors ${
            resizing ? "bg-ink-secondary" : "bg-transparent group-hover:bg-ink-faint"
          }`}
        />
      </div>

      <div className="px-2 py-2 border-b border-line flex items-center gap-1 shrink-0">
        <TabButton
          icon={<Layers size={12} />}
          label="Kontext"
          active={activeTab === "context"}
          onClick={() => setActiveTab("context")}
        />
        <TabButton
          icon={<Route size={12} />}
          label="Pfad"
          active={activeTab === "path"}
          onClick={() => setActiveTab("path")}
        />
        <div className="flex-1" />
        <button
          onClick={() => setCollapsed(true)}
          title="Kontext einklappen"
          className="text-ink-muted hover:text-ink p-1 rounded hover:bg-surface-1 shrink-0"
        >
          <ChevronRight size={15} />
        </button>
      </div>

      {activeTab === "context" ? (
        <div className="flex-1 min-h-0 overflow-auto p-3 space-y-3">
          {isEmpty && (
            <p className="text-xs text-ink-faint">
              Diese Szene hat noch keine verknüpften Charaktere oder Orte.
            </p>
          )}

          {context.focus && (
            <EntityQuickCard
              entity={context.focus}
              badge="Fokus"
              body={bodies[context.focus.id] ?? ""}
              storyPath={storyPath}
              onReload={onReload}
              onNavigateToEntity={onNavigateToEntity}
              onShowPath={onShowPath}
            />
          )}

          {context.location && (
            <EntityQuickCard
              entity={context.location}
              body={bodies[context.location.id] ?? ""}
              storyPath={storyPath}
              onReload={onReload}
              onNavigateToEntity={onNavigateToEntity}
              onShowPath={onShowPath}
            />
          )}

          {context.others.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-[11px] text-ink-muted uppercase tracking-wide px-0.5">
                Weitere Anwesende
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {context.others.map((other) => (
                  <button
                    key={other.id}
                    onClick={() => toggleOther(other.id)}
                    className={`text-xs px-2 py-1 rounded-full border transition-colors ${
                      expandedOthers.has(other.id)
                        ? "border-ink-muted bg-surface-2 text-ink"
                        : "border-line bg-surface-1 text-ink-secondary hover:border-ink-muted"
                    }`}
                  >
                    {other.title}
                  </button>
                ))}
              </div>
              {context.others
                .filter((other) => expandedOthers.has(other.id))
                .map((other) => (
                  <EntityQuickCard
                    key={other.id}
                    entity={other}
                    body={bodies[other.id] ?? ""}
                    storyPath={storyPath}
                    onReload={onReload}
                    onNavigateToEntity={onNavigateToEntity}
                    onShowPath={onShowPath}
                  />
                ))}
            </div>
          )}
        </div>
      ) : (
        <PathTab
          subjectId={pathSubjectIdEffective}
          sceneId={sceneId}
          timeline={timeline}
          timelineError={timelineError}
          entities={entities}
          edges={edges}
          colorMap={characterColors}
          onSelectSubject={setPathSubjectId}
          onNavigateToEntity={onNavigateToEntity}
        />
      )}
    </aside>
  );
}

// ───────────────────────── EntityQuickCard

interface CardProps {
  entity: Entity;
  badge?: string;
  body: string;
  storyPath: string;
  onReload: () => Promise<void>;
  onNavigateToEntity?: (view: string, id: string) => void;
  onShowPath?: (characterId: string) => void;
}

// Kompakte Karte für einen Charakter/Ort. Zweiter Anlauf nach Nutzer-Feedback
// zur ersten Version: die war zwar konsistent mit den Asset-Seiten (Karte +
// Innenabstand, Beschreibungs-Box + eigener Rahmen, volle Dropdown-Zeile für
// Status), aber im schmalen Rail kostet jede dieser Ebenen Platz, den die
// eigentlich wichtige Information nicht hat — und die Beschreibung IST die
// wichtige Information (siehe Problem-1-Spec: Location/Concept haben kaum
// strukturierte Felder, der eigentliche Hebel gegen's Wegdriften ist der
// Body-Text, nicht Status/Rolle). Deshalb hier bewusst WENIGER konsistent,
// aber dichter:
//  - Status: nur ein kleiner Punkt neben dem Titel (Popover bei Klick), statt
//    einer eigenen vollbreiten Dropdown-Zeile für ein Feld, das man selten anfasst.
//  - Rolle (nur Charakter): stiller Text, wird erst bei Klick zum Input —
//    kein permanentes Formularfeld.
//  - Beschreibung: IMMER voll sichtbar (kein eingeklappter Ausschnitt mehr,
//    der nur einen zusätzlichen schwer lesbaren Rohtext-Zwischenzustand
//    hinzufügte, siehe docs/ux-workflow-notes.md). Standardmäßig als
//    gerendertes Markdown (Überschriften/Listen/Bold — Charakternotizen sind
//    oft strukturiert, z.B. "Alter: 28, Wohnort: USA, ..."), ein Stift-Icon
//    schaltet auf den rohen CodeMirrorEditor im `compact`-Modus um (keine
//    Zeilennummern-Spalte — für 2-3 Sätze Fließtext bringt die nichts, kostet
//    aber horizontalen Platz). Kein eigener Rahmen um die Box (nur eine dünne
//    Trennlinie zum Rest der Karte) — ein verschachtelter
//    Rahmen-in-Rahmen-in-Rahmen war der Hauptgrund, warum trotz "editierbar"
//    kaum Platz zum Lesen blieb.
// Speichert jedes Feld für sich selbst über das bestehende, typ-unabhängige
// `update_entity` — kein expliziter Edit-Modus wie auf den Asset-Seiten:
// jede Änderung speichert selbst (debounced bei Text, sofort bei der
// Status-Auswahl).
function EntityQuickCard({ entity, badge, body, storyPath, onReload, onNavigateToEntity, onShowPath }: CardProps) {
  const meta = ENTITY_TYPE_META[entity.type];
  const Icon = meta?.icon;
  const isCharacter = entity.type === "character";

  const [role, setRole] = useState(entity.role ?? "");
  const [roleEditing, setRoleEditing] = useState(false);
  const [bodyDraft, setBodyDraft] = useState(body);
  // Gerenderte Markdown-Ansicht (Default) vs. roher CodeMirror-Editor —
  // dasselbe Edit/Vorschau-Muster wie EditorView, nur kompakt. Strukturierte
  // Notizen (Bullet-Listen wie "Alter: 28, Wohnort: USA, ...") sind als
  // Rohtext kaum lesbar; siehe Komponenten-Kommentar unten. Kein zusätzlicher
  // eingeklappter Zustand mehr (früher: 3-zeiliger Rohtext-Ausschnitt) — der
  // hat nur einen dritten, schlechter lesbaren Anblick hinzugefügt, ohne
  // gegenüber der gerenderten Ansicht Platz zu sparen, der wirklich zählt.
  const [bodyEditing, setBodyEditing] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusRef = useRef<HTMLDivElement>(null);

  // Nur bei Entitätswechsel reseeden (nicht bei jedem Tastendruck/Reload) —
  // dasselbe Muster wie EditorView/SceneVersionFields.
  useEffect(() => {
    setRole(entity.role ?? "");
    setRoleEditing(false);
    setBodyDraft(body);
    setBodyEditing(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity.id]);

  useEffect(() => {
    if (!statusOpen) return;
    function onDocClick(e: MouseEvent) {
      if (statusRef.current && !statusRef.current.contains(e.target as Node)) setStatusOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [statusOpen]);

  async function save(patch: Partial<Entity>, patchedBody?: string) {
    setSaving(true);
    setError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...entity, ...patch },
        body: patchedBody ?? body,
      });
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  function handleRoleChange(value: string) {
    setRole(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => save({ role: value }), AUTOSAVE_DELAY_MS);
  }

  function handleBodyChange(value: string) {
    setBodyDraft(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => save({}, value), AUTOSAVE_DELAY_MS);
  }

  const stage = statusStage(entity.status);

  return (
    <div className="border border-line rounded-md p-2.5 space-y-1.5">
      <div className="flex items-center gap-1.5">
        {Icon && <Icon size={13} className={`shrink-0 ${meta.color}`} />}
        <span className="text-sm font-medium text-ink truncate flex-1">{entity.title}</span>
        {badge && <span className="text-[9px] uppercase tracking-wide text-amber-400 shrink-0">{badge}</span>}

        <div ref={statusRef} className="relative shrink-0">
          <button onClick={() => setStatusOpen((o) => !o)} title={stage.label} className="block p-0.5">
            <span className={`block w-2 h-2 rounded-full ${stage.dotClass}`} />
          </button>
          {statusOpen && (
            <div className="absolute right-0 top-full mt-1 z-20 border border-line-strong bg-surface-1 rounded shadow-xl overflow-hidden">
              {STATUS_STAGES.map((s) => (
                <button
                  key={s.key}
                  onClick={() => {
                    setStatusOpen(false);
                    save({ status: s.key });
                  }}
                  className={`w-full flex items-center gap-1.5 px-2 py-1 text-xs text-left whitespace-nowrap hover:bg-surface-2 ${
                    s.key === (entity.status ?? "") ? "text-ink" : "text-ink-secondary"
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${s.dotClass}`} />
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {isCharacter && (
          <button
            onClick={() => onShowPath?.(entity.id)}
            title="Pfad anzeigen"
            className="text-ink-faint hover:text-ink-secondary shrink-0"
          >
            <Route size={12} />
          </button>
        )}

        <button
          onClick={() => onNavigateToEntity?.(meta?.view ?? entity.type, entity.id)}
          title="Vollständige Seite öffnen"
          className="text-ink-faint hover:text-ink-secondary shrink-0"
        >
          <ExternalLink size={12} />
        </button>
      </div>

      {isCharacter && (
        roleEditing ? (
          <input
            autoFocus
            value={role}
            onChange={(e) => handleRoleChange(e.target.value)}
            onBlur={() => setRoleEditing(false)}
            onKeyDown={(e) => e.key === "Enter" && setRoleEditing(false)}
            placeholder="Rolle…"
            className="w-full bg-surface-0 border border-line-strong rounded px-1.5 py-0.5 text-xs text-ink outline-none focus:border-ink-muted"
          />
        ) : (
          <button
            onClick={() => setRoleEditing(true)}
            className="block w-full text-left text-xs text-ink-muted hover:text-ink-secondary truncate"
          >
            {role || "Rolle hinzufügen…"}
          </button>
        )
      )}

      <div className="-mx-2.5 -mb-2.5 border-t border-line">
        <div className="flex items-center justify-between px-2.5 pt-1.5">
          <span className="text-[10px] text-ink-faint">Beschreibung</span>
          <button
            onClick={() => setBodyEditing((e) => !e)}
            title={bodyEditing ? "Vorschau" : "Bearbeiten"}
            className="text-ink-faint hover:text-ink-muted p-0.5"
          >
            {bodyEditing ? <Eye size={11} /> : <Pencil size={11} />}
          </button>
        </div>
        {bodyEditing ? (
          <CodeMirrorEditor
            compact
            value={bodyDraft}
            onChange={handleBodyChange}
            autoFocus
            className="h-56 w-full text-xs"
          />
        ) : (
          <div className="max-h-56 overflow-auto px-2.5 pb-2 pt-0.5 text-xs text-ink-secondary leading-relaxed">
            {bodyDraft.trim() ? renderMarkdown(bodyDraft) : (
              <p className="text-ink-faint">Keine Beschreibung.</p>
            )}
          </div>
        )}
      </div>

      {saving && <p className="text-[10px] text-ink-faint">Speichert…</p>}
      {error && <p className="text-[10px] text-red-400">{error}</p>}
    </div>
  );
}

// ───────────────────────── Tab-Leiste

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

// ───────────────────────── PathTab (Tab B)

// Tab B — derselbe Rail, aber statt Bezugs-Karten ein vertikaler Pfad für
// EINEN Charakter (siehe docs/ux-workflow-notes.md, Problem 4). Ersetzt NICHT
// die volle CharacterPathView (horizontale "U-Bahn-Linie", eigene Seite) —
// die bleibt für den bewussten Ausflug "zeig mir den ganzen Bogen" erhalten
// (Entscheidung: wie bei Storylines erst mal nebeneinander stehen lassen).
// Dieser Tab deckt den häufigeren Alltagsfall: "wo war die Person davor, wo
// geht's danach hin?" OHNE den Editor zu verlassen — deshalb vertikal (passt
// in die schmale, hohe Spalte) und beim Öffnen auf die aktuelle Szene
// gescrollt statt horizontal von links nach rechts gelesen zu werden.
function PathTab({
  subjectId,
  sceneId,
  timeline,
  timelineError,
  entities,
  edges,
  colorMap,
  onSelectSubject,
  onNavigateToEntity,
}: {
  subjectId: string | null;
  sceneId: string;
  timeline: TimelineItem[] | null;
  timelineError: string | null;
  entities: Entity[];
  edges: Edge[];
  colorMap: Map<string, string>;
  onSelectSubject: (id: string) => void;
  onNavigateToEntity?: (view: string, id: string) => void;
}) {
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
  const nowIndex = stops.findIndex((s) => s.scene.id === sceneId);

  // Beim Öffnen/Subjektwechsel auf die aktuelle Szene scrollen, statt am
  // Anfang des Pfads zu starten — siehe Komponentenkommentar oben.
  useEffect(() => {
    if (nowIndex < 0) return;
    const el = stopRefs.current.get(stops[nowIndex].scene.id);
    el?.scrollIntoView({ block: "start" });
    setTopVisibleIndex(nowIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject?.id, sceneId]);

  if (timelineError) {
    return <div className="p-3 text-xs text-red-400">Fehler: {timelineError}</div>;
  }
  if (!timeline) {
    return <div className="p-3 text-xs text-ink-muted">Lädt…</div>;
  }
  if (!subject) {
    return <div className="p-3 text-xs text-ink-faint">Diese Szene hat noch keine Charaktere.</div>;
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
  // ist (siehe Orientierungsleiste unten).
  const delta = nowIndex >= 0 ? topVisibleIndex - nowIndex : 0;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 py-2 border-b border-line shrink-0 flex items-center gap-1.5">
        <span className="text-xs font-medium text-ink truncate flex-1">{subject.title}</span>
        <span className="text-[10px] text-ink-faint shrink-0">
          {stops.length} Szene{stops.length === 1 ? "" : "n"}
        </span>
      </div>

      {nowIndex >= 0 && delta !== 0 && (
        <button
          onClick={scrollToNow}
          title="Zurück zur aktuellen Szene"
          className="w-full flex items-center gap-1.5 px-3 py-1.5 border-b border-line bg-surface-1 text-[11px] text-ink-secondary hover:text-ink shrink-0"
        >
          {delta < 0 ? <ChevronUp size={12} className="shrink-0" /> : <ChevronDown size={12} className="shrink-0" />}
          <span className="flex-1 text-left truncate">
            {Math.abs(delta)} {delta < 0 ? "vor" : "nach"} „{stops[nowIndex].scene.title}"
          </span>
          <Crosshair size={12} className="shrink-0" />
        </button>
      )}

      {stops.length === 0 ? (
        <p className="p-3 text-xs text-ink-faint">{subject.title} kommt (noch) in keiner Szene vor.</p>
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
// docs/ux-workflow-notes.md Problem 4) statt einer gemeinsamen Farbe: der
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
  const stage = statusStage(stop.scene.status);
  return (
    <div ref={refCb} className="flex gap-2 py-1">
      <div className="flex flex-col items-center pt-2 shrink-0">
        <span
          className={`block w-2.5 h-2.5 rounded-full ${stage.dotClass} ${
            isNow ? "ring-2 ring-offset-1 ring-offset-surface-0 ring-sky-400" : ""
          }`}
          title={stage.label}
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
                title={`Pfad von ${c.title} ansehen`}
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
