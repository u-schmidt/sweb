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
import { ChevronLeft, ChevronRight, ExternalLink, Eye, Layers, Pencil, Route } from "lucide-react";
import { invoke } from "../runtime/tauri";
import { getSceneContext } from "../lib/sceneContext";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import { STATUS_STAGES, statusStage } from "../lib/statusMeta";
import { renderMarkdown } from "../lib/markdown";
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
