import { useTranslation } from "react-i18next";
/** GraphView — Kräfte-Layout-Visualisierung der Entitäts-Beziehungen.
 *  Nutzt Daten, die das Backend längst berechnet (graph.rs::build_graph,
 *  zurückgegeben als `StoryData.edges`) — die UI hat sie bisher nie
 *  gerendert. Bewusst als eigenständige, wiederverwendbare Komponente
 *  gebaut (nur `entities`/`edges`/`onNavigate` als Props): eine spätere
 *  "Mini-Graph für diese Entität"-Ansicht auf einer Detailseite kann
 *  denselben Layout-Motor mit einer gefilterten Teilmenge wiederverwenden,
 *  statt neu zu bauen.
 *
 *  Interaktion: Hintergrund ziehen = schwenken, Mausrad = zoomen (am
 *  Cursor verankert), Knoten ziehen = Position fixieren (bleibt dort liegen,
 *  bis "Layout zurücksetzen"), Knoten klicken (ohne Ziehen) = auswählen +
 *  Nachbarschaft hervorheben + Info-Panel mit Verbindungen. */

import { useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, Network, RotateCcw, X } from "lucide-react";
import type { Entity, Edge } from "../../types";
import { ENTITY_TYPE_META } from "../../lib/entityMeta";
import { tick, ALPHA_DECAY, ALPHA_MIN, ALPHA_ON_INTERACTION, type SimNode, type SimEdge } from "./forceSimulation";

// "story" (Container, keine Kanten) und "scene-version" (Entwurf einer
// Szene, nicht Teil des Beziehungsnetzes) bewusst ausgeschlossen.
const GRAPH_TYPES = new Set(Object.keys(ENTITY_TYPE_META));

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3;

interface Props {
  entities: Entity[];
  edges: Edge[];
  onNavigate: (view: string) => void;
  // Springt direkt zu einer Entität in ihrer Sicht (statt nur die Sicht zu
  // wechseln) — damit "Öffnen" im InfoPanel den passenden Knoten dort auch
  // auswählt, und der Zurück-Button wieder zu diesem Graph-Zustand führt.
  onNavigateToEntity?: (view: string, id: string) => void;
}

export default function GraphView({ entities, edges, onNavigate, onNavigateToEntity }: Props) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const sizeRef = useRef(size);
  const [hiddenTypes, setHiddenTypes] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  const [, setTickCount] = useState(0); // erzwingt Re-Render bei jedem Simulationsschritt

  const nodeCacheRef = useRef<Map<string, SimNode>>(new Map());
  const nodesRef = useRef<SimNode[]>([]);
  const edgesRef = useRef<SimEdge[]>([]);
  const alphaRef = useRef(1);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  useEffect(() => {
    panRef.current = pan;
  }, [pan]);

  // Container-Größe messen (für Zentrierkraft + viewBox). sizeRef getrennt
  // von size-State, damit die laufende Tick-Schleife immer die aktuelle
  // Größe sieht, statt eine beim Start der Schleife eingefrorene.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entriesList) => {
      const entry = entriesList[0];
      if (!entry) return;
      const next = { width: entry.contentRect.width, height: entry.contentRect.height };
      sizeRef.current = next;
      setSize(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Sichtbare Entitäten (nach Typ gefiltert) + zugehörige Kanten.
  const visibleEntities = useMemo(
    () => entities.filter((e) => GRAPH_TYPES.has(e.type) && !hiddenTypes.has(e.type)),
    [entities, hiddenTypes]
  );
  const visibleIds = useMemo(() => new Set(visibleEntities.map((e) => e.id)), [visibleEntities]);
  const visibleEdges = useMemo(
    () => edges.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to)),
    [edges, visibleIds]
  );
  const entityById = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);
  const degreeById = useMemo(() => {
    const d = new Map<string, number>();
    for (const e of visibleEdges) {
      d.set(e.from, (d.get(e.from) ?? 0) + 1);
      d.set(e.to, (d.get(e.to) ?? 0) + 1);
    }
    return d;
  }, [visibleEdges]);

  function wake() {
    if (rafRef.current !== null) return;
    const step = () => {
      if (alphaRef.current > ALPHA_MIN) {
        tick(nodesRef.current, edgesRef.current, sizeRef.current.width, sizeRef.current.height, alphaRef.current);
        alphaRef.current *= 1 - ALPHA_DECAY;
        setTickCount((c) => c + 1);
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };
    rafRef.current = requestAnimationFrame(step);
  }

  // Knoten-Cache mit den sichtbaren Entitäten synchron halten — bestehende
  // Positionen bleiben erhalten (kein Reflow bei jeder Kleinigkeit z.B. nach
  // dem Bearbeiten eines Titels), neue Knoten kommen nahe der Mitte dazu,
  // verschwundene (gelöscht oder rausgefiltert) werden entfernt.
  useEffect(() => {
    const cache = nodeCacheRef.current;
    for (const id of Array.from(cache.keys())) {
      if (!visibleIds.has(id)) cache.delete(id);
    }
    for (const e of visibleEntities) {
      let n = cache.get(e.id);
      if (!n) {
        const angle = Math.random() * Math.PI * 2;
        const r = 40 + Math.random() * 100;
        n = {
          id: e.id,
          type: e.type,
          title: e.title,
          x: sizeRef.current.width / 2 + Math.cos(angle) * r,
          y: sizeRef.current.height / 2 + Math.sin(angle) * r,
          vx: 0,
          vy: 0,
          fx: null,
          fy: null,
          degree: 0,
        };
        cache.set(e.id, n);
      } else {
        n.title = e.title;
        n.type = e.type;
      }
      n.degree = degreeById.get(e.id) ?? 0;
    }
    nodesRef.current = visibleEntities.map((e) => cache.get(e.id)!);
    edgesRef.current = visibleEdges.map((e) => ({
      from: e.from,
      to: e.to,
      kind: e.kind,
      label: e.label,
      reverse_label: e.reverse_label,
    }));
    alphaRef.current = Math.max(alphaRef.current, 0.7);
    wake();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleEntities, visibleEdges, degreeById]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, []);

  // Scroll-to-zoom, am Mauszeiger verankert (der Weltpunkt unter dem Cursor
  // bleibt beim Zoomen unter dem Cursor). Nativer Listener mit
  // { passive: false } — React hängt onWheel standardmäßig passiv ein,
  // preventDefault() darin würde die Seite trotzdem scrollen lassen.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    function onWheel(e: WheelEvent) {
      // Scrollt der Nutzer innerhalb eines Overlays (z.B. der Verbindungs-
      // liste im InfoPanel), soll das normale Scrollen dort greifen statt
      // hier in Zoom umgedeutet zu werden -- sonst lässt sich eine lange
      // Verbindungsliste per Mausrad gar nicht durchscrollen, weil jedes
      // Wheel-Event stattdessen den Graphen zoomt.
      if (e.target instanceof Element && e.target.closest("[data-graph-overlay]")) {
        return;
      }
      e.preventDefault();
      const rect = el!.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const factor = e.deltaY > 0 ? 0.9 : 1.1;
      const oldZoom = zoomRef.current;
      const newZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, oldZoom * factor));
      const oldPan = panRef.current;
      const newPan = {
        x: mouseX - (newZoom / oldZoom) * (mouseX - oldPan.x),
        y: mouseY - (newZoom / oldZoom) * (mouseY - oldPan.y),
      };
      setZoom(newZoom);
      setPan(newPan);
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  function onBackgroundMouseDown(e: React.MouseEvent) {
    if (e.button !== 0) return;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startPan = panRef.current;
    let dragged = false;

    function handleMove(ev: MouseEvent) {
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragged = true;
      setPan({ x: startPan.x + dx, y: startPan.y + dy });
    }
    function handleUp() {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      if (!dragged) setSelectedId(null);
    }
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  }

  // Knoten ziehen. `handleMove`/`handleUp` werden pro Drag frisch erzeugt
  // (nicht als stabile Component-Level-Funktionen) — sonst würde ein
  // Re-Render zwischen mousedown und mouseup dazu führen, dass
  // removeEventListener eine andere Funktionsreferenz sieht als die, die
  // addEventListener registriert hat, und der Listener bliebe hängen
  // (dasselbe Muster wie beim Resize-Griff im ChatPanel).
  function onNodeMouseDown(e: React.MouseEvent, node: SimNode) {
    e.stopPropagation();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startX = node.x;
    const startY = node.y;
    let moved = false;
    node.fx = node.x;
    node.fy = node.y;
    alphaRef.current = Math.max(alphaRef.current, ALPHA_ON_INTERACTION);
    wake();

    function handleMove(ev: MouseEvent) {
      const dx = (ev.clientX - startClientX) / zoomRef.current;
      const dy = (ev.clientY - startClientY) / zoomRef.current;
      if (Math.abs(ev.clientX - startClientX) > 3 || Math.abs(ev.clientY - startClientY) > 3) moved = true;
      node.fx = startX + dx;
      node.fy = startY + dy;
      setTickCount((c) => c + 1);
    }
    function handleUp() {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      if (!moved) {
        node.fx = null;
        node.fy = null;
        setSelectedId((cur) => (cur === node.id ? null : node.id));
        setTickCount((c) => c + 1);
      }
      // War es ein Drag: node.fx/fy bleiben gesetzt — der Knoten bleibt an
      // der abgelegten Position liegen, bis "Layout zurücksetzen" das aufhebt.
    }
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  }

  function resetLayout() {
    nodeCacheRef.current.clear();
    setSelectedId(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    alphaRef.current = 1;
    // Der nächste Effekt-Durchlauf (durch den Cache-Clear angestoßen, weil
    // sich `visibleEntities` inhaltlich nicht ändert, wohl aber der Cache)
    // baut alle Knoten mit frischen Zufallspositionen neu auf.
    const cache = nodeCacheRef.current;
    for (const e of visibleEntities) {
      const angle = Math.random() * Math.PI * 2;
      const r = 40 + Math.random() * 100;
      cache.set(e.id, {
        id: e.id,
        type: e.type,
        title: e.title,
        x: sizeRef.current.width / 2 + Math.cos(angle) * r,
        y: sizeRef.current.height / 2 + Math.sin(angle) * r,
        vx: 0,
        vy: 0,
        fx: null,
        fy: null,
        degree: degreeById.get(e.id) ?? 0,
      });
    }
    nodesRef.current = visibleEntities.map((e) => cache.get(e.id)!);
    wake();
  }

  function toggleType(type: string) {
    setHiddenTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }

  const presentTypes = useMemo(() => {
    const types = new Set(entities.filter((e) => GRAPH_TYPES.has(e.type)).map((e) => e.type));
    return Array.from(types, (type) => ({
      type,
      label: t(type === "event" ? "images.events" : `nav.${ENTITY_TYPE_META[type].view}`),
    })).sort((a, b) => a.label.localeCompare(b.label, locale));
  }, [entities, t, locale]);

  const selectedNode = selectedId ? nodesRef.current.find((n) => n.id === selectedId) ?? null : null;
  const selectedEntity = selectedId ? entityById.get(selectedId) ?? null : null;

  const neighborIds = useMemo(() => {
    if (!selectedId) return null;
    const ids = new Set<string>([selectedId]);
    for (const e of edgesRef.current) {
      if (e.from === selectedId) ids.add(e.to);
      if (e.to === selectedId) ids.add(e.from);
    }
    return ids;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, edgesRef.current.length]);

  const nodeById = new Map(nodesRef.current.map((n) => [n.id, n]));

  return (
    <div className="p-6 flex flex-col h-full min-h-0">
      <div className="flex items-center gap-3 mb-4 shrink-0">
        <h1 className="text-xl font-bold tracking-tight inline-flex items-center gap-2">
          <Network size={18} className="text-teal-400" />
          {t("nav.graph")}
        </h1>
        <div className="flex-1" />
        <button
          onClick={resetLayout}
          className="text-xs border border-line-strong hover:border-ink-muted px-2 py-1 rounded inline-flex items-center gap-1 text-ink-secondary hover:text-ink"
        >
          <RotateCcw size={12} />
          {t("graph.reset")}
        </button>
      </div>

      {presentTypes.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3 shrink-0">
          {presentTypes.map(({ type, label }) => {
            const meta = ENTITY_TYPE_META[type];
            const Icon = meta.icon;
            const hidden = hiddenTypes.has(type);
            const count = entities.filter((e) => e.type === type).length;
            return (
              <button
                key={type}
                onClick={() => toggleType(type)}
                className={`text-xs border rounded-full px-2.5 py-1 inline-flex items-center gap-1.5 transition-colors ${
                  hidden
                    ? "border-line text-ink-faint hover:border-ink-muted"
                    : "border-line-strong text-ink-secondary hover:border-ink-muted"
                }`}
              >
                <Icon size={12} style={{ color: hidden ? undefined : meta.hex }} />
                {label} ({count.toLocaleString(locale)})
              </button>
            );
          })}
        </div>
      )}

      <div
        ref={containerRef}
        className="flex-1 min-h-0 relative border border-line rounded-lg bg-surface-0 overflow-hidden"
      >
        {visibleEntities.length === 0 ? (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-ink-faint">
            {t(entities.length === 0 ? "graph.empty" : "graph.hidden")}
          </div>
        ) : (
          <svg
            width="100%"
            height="100%"
            onMouseDown={onBackgroundMouseDown}
            className="cursor-grab active:cursor-grabbing"
          >
            <g transform={`translate(${pan.x},${pan.y}) scale(${zoom})`}>
              {edgesRef.current.map((e, i) => {
                const a = nodeById.get(e.from);
                const b = nodeById.get(e.to);
                if (!a || !b) return null;
                const dim = neighborIds ? !(neighborIds.has(e.from) && neighborIds.has(e.to)) : false;
                return (
                  <line
                    key={i}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke={dim ? "var(--line)" : "var(--ink-faint)"}
                    strokeWidth={1}
                  />
                );
              })}
              {nodesRef.current.map((n) => {
                const meta = ENTITY_TYPE_META[n.type];
                const radius = Math.min(16, 5 + Math.sqrt(n.degree) * 2.5);
                const dim = neighborIds ? !neighborIds.has(n.id) : false;
                const isSelected = n.id === selectedId;
                return (
                  <g
                    key={n.id}
                    transform={`translate(${n.x},${n.y})`}
                    onMouseDown={(e) => onNodeMouseDown(e, n)}
                    className="cursor-pointer"
                    opacity={dim ? 0.2 : 1}
                  >
                    <circle
                      r={radius}
                      fill={meta?.hex ?? "#a1a1aa"}
                      stroke={isSelected ? "var(--ink)" : "transparent"}
                      strokeWidth={isSelected ? 2 : 0}
                    />
                    <text
                      x={radius + 4}
                      y={4}
                      fontSize={10}
                      fill="var(--ink-secondary)"
                      className="select-none pointer-events-none"
                    >
                      {n.title}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        {selectedNode && selectedEntity && (
          <InfoPanel
            node={selectedNode}
            entity={selectedEntity}
            edges={edgesRef.current}
            entityById={entityById}
            onSelect={setSelectedId}
            onNavigate={onNavigate}
            onNavigateToEntity={onNavigateToEntity}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>
    </div>
  );
}

function InfoPanel({
  node,
  edges,
  entityById,
  onSelect,
  onNavigate,
  onNavigateToEntity,
  onClose,
}: {
  node: SimNode;
  entity: Entity;
  edges: SimEdge[];
  entityById: Map<string, Entity>;
  onSelect: (id: string) => void;
  onNavigate: (view: string) => void;
  onNavigateToEntity?: (view: string, id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const meta = ENTITY_TYPE_META[node.type];
  const Icon = meta?.icon;

  const connections = edges
    .filter((e) => e.from === node.id || e.to === node.id)
    .map((e) => {
      const otherId = e.from === node.id ? e.to : e.from;
      const other = entityById.get(otherId);
      // Aus Sicht von `node`: ist `node` die Quelle (from), gilt `label`;
      // ist `node` das Ziel (to), gilt `reverse_label` (fällt auf `label`
      // zurück, wenn die Beziehung symmetrisch ist, siehe model.rs).
      const label = e.from === node.id ? e.label : e.reverse_label ?? e.label;
      return other ? { other, kind: e.kind, label } : null;
    })
    .filter((x): x is { other: Entity; kind: string; label: string | undefined } => !!x);

  return (
    <div
      data-graph-overlay
      className="absolute top-3 right-3 w-64 max-h-[calc(100%-1.5rem)] overflow-auto bg-surface-1 border border-line-strong rounded-lg shadow-xl p-3 z-20"
    >
      <div className="flex items-start gap-2">
        {Icon && <Icon size={16} style={{ color: meta.hex }} className="shrink-0 mt-0.5" />}
        <div className="min-w-0 flex-1">
          <div className="text-[10px] uppercase tracking-wide text-ink-muted">{t(`entity.${node.type}`, { defaultValue: node.type })}</div>
          <div className="text-sm font-semibold text-ink truncate">{node.title}</div>
        </div>
        <button onClick={onClose} aria-label={t("app.close")} className="text-ink-muted hover:text-ink shrink-0">
          <X size={14} />
        </button>
      </div>

      {meta && (
        <button
          onClick={() => (onNavigateToEntity ? onNavigateToEntity(meta.view, node.id) : onNavigate(meta.view))}
          className="mt-2.5 w-full text-xs border border-line-strong hover:border-ink-muted rounded px-2 py-1.5 inline-flex items-center justify-center gap-1.5 text-ink-secondary hover:text-ink"
        >
          <ExternalLink size={11} />
          {t("app.open")}
        </button>
      )}

      {connections.length > 0 ? (
        <div className="mt-3">
          <div className="text-[10px] uppercase tracking-wide text-ink-muted mb-1.5">
            {t("graph.connections", { count: connections.length })}
          </div>
          <div className="space-y-0.5">
            {connections.map(({ other, kind, label }, i) => {
              const otherMeta = ENTITY_TYPE_META[other.type];
              const OtherIcon = otherMeta?.icon;
              const connectionLabel = label || t(`graphEdge.${kind}`, { defaultValue: kind });
              return (
                <button
                  key={i}
                  onClick={() => onSelect(other.id)}
                  className="w-full flex items-center gap-1.5 text-left text-xs px-1.5 py-1 rounded hover:bg-surface-2"
                >
                  {OtherIcon && <OtherIcon size={11} style={{ color: otherMeta.hex }} className="shrink-0" />}
                  <span className="truncate flex-1 text-ink-secondary">{other.title}</span>
                  <span
                    className="text-[10px] text-ink-faint shrink-0 max-w-[5.5rem] truncate"
                    title={connectionLabel}
                  >
                    {connectionLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="mt-3 text-xs text-ink-faint">{t("graph.noConnections")}</p>
      )}
    </div>
  );
}
