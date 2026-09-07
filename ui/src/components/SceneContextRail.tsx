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
import { ChevronLeft, ChevronRight, ChevronDown, ChevronUp, ExternalLink, Layers } from "lucide-react";
import { invoke } from "../runtime/tauri";
import { getSceneContext } from "../lib/sceneContext";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import { STATUS_DROPDOWN_OPTIONS } from "../lib/statusMeta";
import Dropdown from "./Dropdown";
import CodeMirrorEditor from "./CodeMirrorEditor";
import type { Entity, Edge } from "../types";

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
}

export default function SceneContextRail({ sceneId, entities, edges, bodies, storyPath, onReload, onNavigateToEntity }: Props) {
  const [width, setWidth] = useState<number>(loadStoredWidth);
  const [collapsed, setCollapsed] = useState<boolean>(
    () => window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === "1"
  );
  const [resizing, setResizing] = useState(false);
  // Welche "weiteren Anwesenden" gerade zur vollen Karte aufgeklappt sind
  // (nicht standardmäßig alle offen — sonst bläst eine Szene mit 4-5
  // Anwesenden den Rail sofort auf).
  const [expandedOthers, setExpandedOthers] = useState<Set<string>>(new Set());

  useEffect(() => {
    window.localStorage.setItem(WIDTH_STORAGE_KEY, String(width));
  }, [width]);
  useEffect(() => {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0");
  }, [collapsed]);
  // Aufklapp-Zustand hängt an der Szene, nicht an der App-Lebensdauer.
  useEffect(() => {
    setExpandedOthers(new Set());
  }, [sceneId]);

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

      <div className="px-3 py-3 border-b border-line flex items-center gap-2 shrink-0">
        <Layers size={14} className="text-ink-secondary shrink-0" />
        <h3 className="text-sm font-semibold text-ink flex-1">Kontext</h3>
        <button
          onClick={() => setCollapsed(true)}
          title="Kontext einklappen"
          className="text-ink-muted hover:text-ink p-1 rounded hover:bg-surface-1 shrink-0"
        >
          <ChevronRight size={15} />
        </button>
      </div>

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
          />
        )}

        {context.location && (
          <EntityQuickCard
            entity={context.location}
            body={bodies[context.location.id] ?? ""}
            storyPath={storyPath}
            onReload={onReload}
            onNavigateToEntity={onNavigateToEntity}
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
                />
              ))}
          </div>
        )}
      </div>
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
}

// Kompakte Karte für einen Charakter/Ort: Status + (nur Charakter) Rolle
// immer sichtbar, Beschreibung eingeklappt (Kurzfassung) mit Direkt-
// Bearbeitung beim Aufklappen. Speichert jedes Feld für sich selbst über das
// bestehende, typ-unabhängige `update_entity` — dieselbe Stelle, die auch
// die Asset-Seiten benutzen, hier nur ohne deren expliziten Edit-Modus:
// jede Änderung speichert selbst (debounced bei Text, sofort bei der
// Status-Auswahl), passend zum "kurz reinschauen, kurz anpassen"-Zweck
// dieser Karte.
function EntityQuickCard({ entity, badge, body, storyPath, onReload, onNavigateToEntity }: CardProps) {
  const meta = ENTITY_TYPE_META[entity.type];
  const Icon = meta?.icon;
  const isCharacter = entity.type === "character";

  const [role, setRole] = useState(entity.role ?? "");
  const [bodyDraft, setBodyDraft] = useState(body);
  const [bodyOpen, setBodyOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Nur bei Entitätswechsel reseeden (nicht bei jedem Tastendruck/Reload) —
  // dasselbe Muster wie EditorView/SceneVersionFields.
  useEffect(() => {
    setRole(entity.role ?? "");
    setBodyDraft(body);
    setBodyOpen(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity.id]);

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

  const excerpt = body.trim() ? body.trim().split("\n").find((l) => l.trim()) ?? "" : "";

  return (
    <div className="border border-line rounded-md p-2.5 space-y-2">
      <div className="flex items-center gap-1.5">
        {Icon && <Icon size={13} className={`shrink-0 ${meta.color}`} />}
        <span className="text-sm font-medium text-ink truncate flex-1">{entity.title}</span>
        {badge && <span className="text-[9px] uppercase tracking-wide text-amber-400 shrink-0">{badge}</span>}
        <button
          onClick={() => onNavigateToEntity?.(meta?.view ?? entity.type, entity.id)}
          title="Vollständige Seite öffnen"
          className="text-ink-faint hover:text-ink-secondary shrink-0"
        >
          <ExternalLink size={12} />
        </button>
      </div>

      <Dropdown
        value={entity.status ?? ""}
        options={STATUS_DROPDOWN_OPTIONS}
        onChange={(v) => save({ status: v })}
        showEmptyOption={false}
        className="text-xs"
      />

      {isCharacter && (
        <input
          value={role}
          onChange={(e) => handleRoleChange(e.target.value)}
          placeholder="Rolle…"
          className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1 text-xs text-ink placeholder:text-ink-faint outline-none focus:border-ink-muted"
        />
      )}

      <div>
        <button
          onClick={() => setBodyOpen((o) => !o)}
          className="w-full flex items-center justify-between text-[11px] text-ink-muted hover:text-ink-secondary"
        >
          <span className="truncate text-left">{bodyOpen ? "Beschreibung" : excerpt || "Keine Beschreibung."}</span>
          {bodyOpen ? <ChevronUp size={12} className="shrink-0" /> : <ChevronDown size={12} className="shrink-0" />}
        </button>
        {bodyOpen && (
          <div className="mt-1.5 h-32 border border-line rounded overflow-hidden">
            <CodeMirrorEditor
              value={bodyDraft}
              onChange={handleBodyChange}
              className="h-full w-full font-mono text-xs"
            />
          </div>
        )}
      </div>

      {saving && <p className="text-[10px] text-ink-faint">Speichert…</p>}
      {error && <p className="text-[10px] text-red-400">{error}</p>}
    </div>
  );
}
