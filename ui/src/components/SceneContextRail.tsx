import { useTranslation } from "react-i18next";
/** SceneContextRail — liefert die Tab-Inhalte für den globalen SidePanel
 *  (siehe SidePanel.tsx, lib/sidePanel.ts), solange EditorView eine
 *  Scene-Version bearbeitet: "Kontext" zeigt die Entitäten, die die Szene
 *  referenziert (Fokus-Charakter, Ort, weitere Anwesende) als kompakte
 *  Karten mit Direkt-Bearbeitung (Status/Rolle/Kurzfassung der
 *  Beschreibung), damit ein Charakter/Ort nicht mehr "aus den Augen, aus
 *  dem Sinn" gerät, nur weil ihn zu aktualisieren bisher bedeutete, die
 *  Szene zu verlassen. "Pfad" (siehe CharacterPathTab.tsx) zeigt den
 *  vertikalen Charakter-Pfad für den aktuellen Fokus-Charakter.
 *
 *  Ganz oben im "Kontext"-Tab steht die Szene selbst (SceneCard): ihre
 *  Kurzfassung, Fokus/Ort/Event/Anwesende und Tags, direkt editierbar — die
 *  Angaben stehen damit neben dem Text, den sie beschreiben, statt nur auf
 *  der Szenen-Seite.
 *
 *  War früher eine eigene, fest in EditorView verdrahtete Panel-Komponente
 *  mit eigenem Resize/Einklappen — das ist jetzt Aufgabe des generischen
 *  SidePanel; dieses Modul liefert nur noch die beiden Tab-Beschreibungen
 *  (useSceneContextRailTabs), die EditorView per usePublishSidePanelTabs
 *  einreicht.
 *
 *  Datenquelle: `story.edges` (siehe getSceneContext/graph.rs) statt
 *  händisch gelesener Scene-Felder — funktioniert dadurch typ-generisch statt
 *  Scene-spezifisch, siehe docs/devlog.md (Problem 1). */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Eye, Layers, Pencil, Plus, Route, SquareArrowOutUpLeft, Undo2, X } from "lucide-react";
import { invoke } from "../runtime/tauri";
import { getSceneContext } from "../lib/sceneContext";
import { derivedLinkGroups, entityLinkGroups, type LinkItem } from "../lib/entityLinks";
import { flattenTimeline } from "../lib/characterPath";
import { useCharacterColors } from "../lib/characterColors";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import { STATUS_STAGES, statusStage } from "../lib/statusMeta";
import { renderMarkdown } from "../lib/markdown";
import type { SidePanelTab } from "../lib/sidePanel";
import CodeMirrorEditor from "./CodeMirrorEditor";
import ImagesSection from "./ImagesSection";
import { useImagePoolSettings } from "../hooks/imagePoolContext";
import { CharacterPathTab } from "./CharacterPathTab";
import type { Entity, Edge, TimelineItem } from "../types";

import { useEntityDraft } from "../hooks/useEntityDraft";
import DraftFeedback from "./shared/DraftFeedback";
import EntityPickerField from "./shared/EntityPickerField";
import MultiEntityPickerField from "./shared/MultiEntityPickerField";
import TagField from "./shared/TagField";
import { tagsInUse } from "../lib/tags";
import { slugify } from "../lib/slugify";
import { uniqueId } from "../lib/outlineMove";
import { parseGlossary } from "../lib/glossary";
import { createFromGlossary, glossaryCandidates, glossaryDocument, glossaryWithout } from "../lib/glossaryPromote";


// What the Kontext panel shows (its own history) and which entity is the
// panel's root meanwhile (the open scene, the selected character …).
interface PanelNavState {
  items: string[];
  pos: number;
  openScene: string | null;
}
const panelNavMemory = new Map<string, PanelNavState>();

// Without a jump the panel follows its root; after a jump it stays put.
function followRoot(n: PanelNavState | undefined, rootId: string | null): PanelNavState {
  if (!rootId) return n ?? { items: [], pos: 0, openScene: null };
  if (!n || n.items.length === 0 || n.items[n.pos] === n.openScene) return { items: [rootId], pos: 0, openScene: rootId };
  return n.openScene === rootId ? n : { ...n, openScene: rootId };
}

interface KontextArgs {
  // What the panel starts from and follows: the open scene, the selected
  // character or place. null = no tab.
  rootId: string | null;
  // Separate history per page ("editor", "characters", "locations").
  owner: string;
  // full_timeline of the story, for timeline order (loaded by the page).
  timeline: TimelineItem[] | null;
  // The page shows the root entity itself already; skip its card at the root.
  hideRootCard?: boolean;
  entities: Entity[];
  edges: Edge[];
  bodies: Record<string, string>;
  revisions: Record<string, string>;
  storyPath: string;
  onReload: () => Promise<void>;
  onNavigateToEntity?: (view: string, id: string) => void;
}

// The "Kontext" side panel tab: the root entity with its links, and a click
// on any link shows that entry here, with the panel's own back/forward.
export function useKontextTab({
  rootId,
  owner,
  timeline,
  hideRootCard = false,
  entities,
  edges,
  bodies,
  revisions,
  storyPath,
  onReload,
  onNavigateToEntity,
}: KontextArgs): SidePanelTab | null {
  const { t } = useTranslation();

  // Kept per story and page outside this hook: Schreiben remounts the editor
  // (and with it this hook) on every scene switch, which must not lose the trail.
  const memoryKey = `${owner}\u0000${storyPath}`;
  const [nav, setNavState] = useState<PanelNavState>(() => followRoot(panelNavMemory.get(memoryKey), rootId));
  const setNav = (update: (n: PanelNavState) => PanelNavState) =>
    setNavState((n) => {
      const next = update(n);
      panelNavMemory.set(memoryKey, next);
      return next;
    });
  useEffect(() => {
    setNavState((n) => {
      const next = followRoot(n, rootId);
      panelNavMemory.set(memoryKey, next);
      return next;
    });
  }, [rootId, memoryKey]);
  const viewId = nav.items[nav.pos] ?? rootId;
  const hop = (id: string) =>
    setNav((n) => (n.items[n.pos] === id ? n : { ...n, items: [...n.items.slice(0, n.pos + 1), id], pos: n.pos + 1 }));
  const goTo = (pos: number) => setNav((n) => ({ ...n, pos: Math.max(0, Math.min(n.items.length - 1, pos)) }));
  const backToRoot = () => { if (rootId) setNav(() => ({ items: [rootId], pos: 0, openScene: rootId })); };


  const rootEntity = rootId ? entities.find((e) => e.id === rootId) : undefined;
  const viewMatches = viewId ? entities.filter((e) => e.id === viewId) : [];
  const viewEntity = viewMatches.length === 1 ? viewMatches[0] : null;
  const viewIsScene = !!viewId && (viewEntity ? viewEntity.type === "scene" : rootEntity?.type === "scene" && viewId === rootId);
  const context = viewId && viewIsScene ? getSceneContext(viewId, entities, edges) : null;
  const sceneMatches = viewId && viewIsScene ? entities.filter((e) => e.type === "scene" && e.id === viewId) : [];
  // Ambiguous or missing identity: show the context read-only rather than edit the wrong file.
  const scene = sceneMatches.length === 1 ? sceneMatches[0] : null;
  const isEmpty = !context || (!context.focus && !context.location && context.others.length === 0);
  const characterColors = useCharacterColors(entities, edges);
  const showViewCard = !(hideRootCard && viewId === rootId);

  // Direct links of what the panel shows, scenes in timeline order. A scene
  // shows focus, place and the people present as cards already.
  const sceneOrder = useMemo(() => (timeline ? flattenTimeline(timeline) : []), [timeline]);
  const linkGroups = useMemo(
    () => (viewId ? entityLinkGroups(viewId, entities, edges, sceneOrder, viewIsScene ? ["focus", "present", "location", "event"] : []) : []),
    [viewId, entities, edges, sceneOrder, viewIsScene],
  );
  const derivedGroups = useMemo(
    () => (viewId && !viewIsScene ? derivedLinkGroups(viewId, entities, edges) : []),
    [viewId, viewIsScene, entities, edges],
  );
  const trail = nav.items.map((id) => entities.find((e) => e.id === id)?.title ?? id);
  const backLabel = t(rootEntity?.type === "character" ? "sceneContext.backToCharacter" : rootEntity?.type === "location" ? "sceneContext.backToLocation" : "sceneContext.backToScene");
  const navBar = (
    <PanelNav
      trail={trail}
      pos={nav.pos}
      onGo={goTo}
      onBackToScene={viewId !== rootId ? backToRoot : undefined}
      backLabel={backLabel}
    />
  );
  // Relationships live in the owning character's file; the Kontext tab edits
  // them wherever a character is shown, as the Beziehungen tab did.
  const [relationError, setRelationError] = useState<string | null>(null);
  useEffect(() => setRelationError(null), [viewId]);
  async function writeRelationships(owner: Entity, relationships: NonNullable<Entity["relationships"]>): Promise<boolean> {
    setRelationError(null);
    try {
      await invoke("update_entity", { path: storyPath, entity: { ...owner, relationships } });
      await onReload();
      return true;
    } catch (e) {
      setRelationError(String(e));
      return false;
    }
  }
  const relationshipEditor: RelationshipActions | null = viewEntity?.type === "character" ? {
    remove: ({ ownerId, target }) => {
      const owner = entities.find((e) => e.id === ownerId);
      if (owner) void writeRelationships(owner, (owner.relationships ?? []).filter((r) => r.target !== target));
    },
    form: (
      <RelationshipForm
        character={viewEntity}
        entities={entities}
        onAdd={(relationship) => writeRelationships(viewEntity, [...(viewEntity.relationships ?? []), relationship])}
      />
    ),
    error: relationError,
  } : null;

  return useMemo(() => {
    if (!rootId) return null;
    return {
        id: "context",
        label: t("sceneContext.context"),
        icon: Layers,
        render: () => (
          <div className="flex-1 min-h-0 overflow-auto px-3 pb-3 pt-2">
            {navBar}
            {!viewIsScene && viewEntity && (
              <>
                {showViewCard && <PanelSection label={t(`entity.${viewEntity.type}`, { defaultValue: viewEntity.type })}><EntityQuickCard
                  entity={viewEntity}
                  entities={entities}
                  onHop={hop}
                  colorClass={characterColors.get(viewEntity.id)}
                  body={bodies[viewEntity.id] ?? ""}
                  revision={revisions[viewEntity.id] ?? null}
                  storyPath={storyPath}
                  onReload={onReload}
                  onNavigateToEntity={onNavigateToEntity}
                /></PanelSection>}
                <LinkGroups groups={linkGroups} onHop={hop} entities={entities} relationships={relationshipEditor} />
                {derivedGroups.length > 0 && (
                  <div className={SECTION}>
                    <p className="text-[10px] text-ink-faint">{t("contextLinks.derivedHint")}</p>
                    <LinkGroups groups={derivedGroups} onHop={hop} entities={entities} />
                  </div>
                )}
              </>
            )}
            {viewIsScene && scene && (
              <SceneCard
                scene={scene}
                entities={entities}
                body={bodies[scene.id] ?? ""}
                revision={revisions[scene.id] ?? null}
                bodies={bodies}
                revisions={revisions}
                storyPath={storyPath}
                onReload={onReload}
                onOpen={scene.id !== rootId ? onNavigateToEntity : undefined}
                onHop={hop}
                characterColors={characterColors}
              />
            )}

            {viewIsScene && isEmpty && !scene && (
              <p className="text-xs text-ink-faint">
                {t("sceneContext.empty")}
              </p>
            )}

            {viewIsScene && <LinkGroups groups={linkGroups} onHop={hop} entities={entities} />}
          </div>
        )
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    t,
    rootId,
    context,
    characterColors,
    scene,
    isEmpty,
    nav,
    viewId,
    viewEntity,
    viewIsScene,
    linkGroups,
    derivedGroups,
    showViewCard,
    backLabel,
    relationError,
    bodies,
    revisions,
    storyPath,
    onReload,
    onNavigateToEntity,
    entities,
    edges,
  ]);
}

interface RailArgs {
  // null = keine Scene-Version offen — liefert dann bewusst keine Tabs.
  sceneId: string | null;
  entities: Entity[];
  edges: Edge[];
  bodies: Record<string, string>;
  revisions: Record<string, string>;
  storyPath: string;
  onReload: () => Promise<void>;
  onNavigateToEntity?: (view: string, id: string) => void;
}

// Schreiben/Szenen: Kontext starting from the open scene, plus "Pfad".
export function useSceneContextRailTabs({
  sceneId,
  entities,
  edges,
  bodies,
  revisions,
  storyPath,
  onReload,
  onNavigateToEntity,
}: RailArgs): SidePanelTab[] {
  const { t } = useTranslation();
  // Subjekt des Pfads: standardmäßig der Fokus der offenen Szene, per Klick
  // auf einen Begleiter-Chip im Pfad überschreibbar; setzt beim Szenenwechsel zurück.
  const [pathSubjectId, setPathSubjectId] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<TimelineItem[] | null>(null);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const characterColors = useCharacterColors(entities, edges);

  useEffect(() => {
    setPathSubjectId(null);
  }, [sceneId]);

  // One full_timeline per story for both tabs. `entities`/`edges` are in the
  // dependencies so a reload (watcher, "Neu laden") refreshes it too: App
  // replaces the whole story object on every load.
  useEffect(() => {
    if (!sceneId) return;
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
  }, [storyPath, sceneId, entities, edges]);

  const openContext = sceneId ? getSceneContext(sceneId, entities, edges) : null;
  const pathSubjectIdEffective = pathSubjectId ?? openContext?.focus?.id ?? openContext?.others[0]?.id ?? null;
  const kontext = useKontextTab({ rootId: sceneId, owner: "editor", timeline, entities, edges, bodies, revisions, storyPath, onReload, onNavigateToEntity });

  return useMemo(() => {
    if (!sceneId || !kontext) return [];
    return [
      kontext,
      {
        id: "path",
        label: t("sceneContext.path"),
        icon: Route,
        render: () => (
          <CharacterPathTab
            subjectId={pathSubjectIdEffective}
            currentSceneId={sceneId}
            timeline={timeline}
            timelineError={timelineError}
            entities={entities}
            edges={edges}
            colorMap={characterColors}
            onSelectSubject={setPathSubjectId}
            onNavigateToEntity={onNavigateToEntity}
          />
        ),
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, sceneId, kontext, pathSubjectIdEffective, timeline, timelineError, entities, edges, characterColors, onNavigateToEntity]);
}

// ───────────────────────── Panel navigation

// Back/forward through what the panel showed, the trail of it, and the way
// back to the scene that is open in the main view.
function PanelNav({ trail, pos, onGo, onBackToScene, backLabel }: {
  trail: string[];
  pos: number;
  onGo: (pos: number) => void;
  onBackToScene?: () => void;
  backLabel: string;
}) {
  const { t } = useTranslation();
  if (trail.length <= 1 && !onBackToScene) return null;
  const arrow = "p-1 rounded text-ink-muted hover:text-ink hover:bg-surface-2 disabled:opacity-30 disabled:hover:bg-transparent";
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => onGo(pos - 1)} disabled={pos === 0} title={t("sceneContext.back")} aria-label={t("sceneContext.back")} className={arrow}>
          <ArrowLeft size={13} />
        </button>
        <button type="button" onClick={() => onGo(pos + 1)} disabled={pos >= trail.length - 1} title={t("sceneContext.forward")} aria-label={t("sceneContext.forward")} className={arrow}>
          <ArrowRight size={13} />
        </button>
        {onBackToScene && (
          <button type="button" onClick={onBackToScene} className="ml-auto inline-flex items-center gap-1 text-[11px] text-ink-secondary hover:text-ink px-1.5 py-0.5 rounded border border-line hover:border-ink-muted">
            <Undo2 size={11} /> {backLabel}
          </button>
        )}
      </div>
      {trail.length > 1 && (
        <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px] text-ink-faint">
          {trail.map((title, i) => (
            <span key={i} className="inline-flex items-center gap-1 min-w-0">
              {i > 0 && <span aria-hidden="true">›</span>}
              <button
                type="button"
                onClick={() => onGo(i)}
                className={`truncate max-w-32 ${i === pos ? "text-ink font-medium" : "hover:text-ink-secondary"}`}
              >
                {title}
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// The direct links of what the panel shows; a click shows that entry here.
// Long groups (Ada has 23 focus scenes) show their first entries and expand on request.
// The panel is one column of sections, each with the same small label and a
// hairline above it, so where one part ends and the next begins is plain.
const SECTION = "border-t border-line pt-3 mt-3 first:border-t-0 first:pt-1 first:mt-0";

function SectionLabel({ label, count, action }: { label: string; count?: number; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 px-0.5 mb-1.5">
      <h4 className="text-[11px] text-ink-muted uppercase tracking-wide">
        {label}
        {count !== undefined && <span className="ml-1.5 text-ink-faint">{count}</span>}
      </h4>
      {action}
    </div>
  );
}

function PanelSection({ label, count, action, children }: { label: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={SECTION}>
      <SectionLabel label={label} count={count} action={action} />
      {children}
    </section>
  );
}

// Markdown in the narrow panel: shown in full (more about an entry is one
// click away, see the links), with the file's headings shrunk to fit.
function PanelMarkdown({ text, empty }: { text: string; empty: string }) {
  if (!text.trim()) return <p className="text-xs text-ink-faint">{empty}</p>;
  return (
    <div className="text-xs text-ink-secondary leading-relaxed [&_h1]:text-[13px] [&_h1]:font-semibold [&_h1]:mt-2 [&_h1]:mb-1 [&_h2]:text-xs [&_h2]:font-semibold [&_h2]:mt-2 [&_h2]:mb-1 [&_h3]:text-xs [&_h3]:mt-1.5 [&_h3]:mb-0.5">
      {renderMarkdown(text)}
    </div>
  );
}

// A file usually starts with its own title as "# Title"; the panel already
// names the entry, so that heading is left out there.
function withoutTitleHeading(body: string, title: string): string {
  const m = body.match(/^\s*#\s+(.*?)\s*(\r?\n|$)/);
  return m && m[1].trim().toLowerCase() === title.trim().toLowerCase() ? body.slice(m[0].length).replace(/^\s*\n/, "") : body;
}

const LINK_GROUP_PREVIEW = 8;

interface RelationshipActions {
  remove: (relation: { ownerId: string; target: string }) => void;
  // The "+ Beziehung" form below the group.
  form: ReactNode;
  error: string | null;
}

function LinkGroups({ groups, onHop, entities, relationships }: {
  groups: { key: string; items: LinkItem[] }[];
  onHop: (id: string) => void;
  entities: Entity[];
  // For a character: relationships can be removed and added here.
  relationships?: RelationshipActions | null;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // A character without relationships still gets the group, to add one.
  const shown = relationships && !groups.some((g) => g.key === "relationships")
    ? [{ key: "relationships", items: [] as LinkItem[] }, ...groups]
    : groups;
  if (shown.length === 0) return null;
  const titleOf = (id?: string) => (id ? entities.find((e) => e.id === id)?.title ?? id : null);
  return (
    <>
      {shown.map((group) => {
        const editable = group.key === "relationships" && relationships;
        return (
          <div key={group.key} className={SECTION}>
            <SectionLabel label={t(`contextLinks.${group.key}`)} count={group.items.length} />
            <ul>
              {(expanded.has(group.key) ? group.items : group.items.slice(0, LINK_GROUP_PREVIEW)).map(({ entity, note, count, relation }) => {
                const meta = ENTITY_TYPE_META[entity.type];
                const Icon = meta?.icon;
                // Scenes: where and in which chapter, as on the old Szenen tab.
                const sub = entity.type === "scene" ? [titleOf(entity.location), titleOf(entity.chapter)].filter(Boolean).join(" · ") : "";
                return (
                  <li key={relation ? `${relation.ownerId}>${relation.target}` : entity.id} className="group flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => onHop(entity.id)}
                      className="flex-1 min-w-0 flex items-start gap-1.5 px-1 py-1 rounded text-xs text-left text-ink-secondary hover:bg-surface-2 hover:text-ink"
                    >
                      {Icon && <Icon size={12} className={`shrink-0 mt-0.5 ${meta.color}`} />}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate">{entity.title}</span>
                          {note && <span className="shrink-0 text-ink-faint truncate max-w-[50%]">{note}</span>}
                          {count !== undefined && (
                            <span className="ml-auto shrink-0 text-ink-faint tabular-nums" title={t("contextLinks.sharedScenes", { count })}>{count}×</span>
                          )}
                        </span>
                        {sub && <span className="block text-[10px] text-ink-faint truncate">{sub}</span>}
                      </span>
                    </button>
                    {editable && relation && (
                      <button
                        type="button"
                        onClick={() => relationships.remove(relation)}
                        title={t("picker.remove")}
                        aria-label={t("picker.remove")}
                        className="shrink-0 p-1 rounded text-ink-faint hover:text-red-400 opacity-0 group-hover:opacity-100 focus:opacity-100"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            {group.items.length > LINK_GROUP_PREVIEW && (
              <button
                type="button"
                onClick={() => setExpanded((prev) => {
                  const next = new Set(prev);
                  if (next.has(group.key)) next.delete(group.key);
                  else next.add(group.key);
                  return next;
                })}
                className="px-1 py-0.5 text-[11px] text-ink-muted hover:text-ink"
              >
                {expanded.has(group.key)
                  ? t("contextLinks.showLess")
                  : t("contextLinks.showMore", { count: group.items.length - LINK_GROUP_PREVIEW })}
              </button>
            )}
            {editable && (
              <>
                {relationships.form}
                {relationships.error && <p className="px-1 text-[10px] text-red-400">{relationships.error}</p>}
              </>
            )}
          </div>
        );
      })}
    </>
  );
}

// "+ Beziehung": another character, how this one relates to it, and
// optionally how it relates back ("Mentor von" / "Schüler von").
function RelationshipForm({ character, entities, onAdd }: {
  character: Entity;
  entities: Entity[];
  onAdd: (relationship: { target: string; label: string; reverse_label?: string }) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [label, setLabel] = useState("");
  const [reverse, setReverse] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setOpen(false);
    setTarget("");
    setLabel("");
    setReverse("");
  }, [character.id]);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-1 inline-flex items-center gap-0.5 rounded border border-dashed border-line-strong px-1.5 py-0.5 text-[11px] text-ink-muted hover:text-ink-secondary hover:border-ink-muted">
        <Plus size={11} /> {t("contextLinks.addRelationship")}
      </button>
    );
  }
  const others = entities.filter((e) => e.type === "character" && e.id !== character.id).map((e) => ({ id: e.id, title: e.title }));
  const field = "w-full bg-surface-0 border border-line-strong rounded px-2 py-1 text-xs text-ink placeholder:text-ink-faint outline-none focus:border-ink-muted";
  async function submit() {
    if (!target || !label.trim() || saving) return;
    setSaving(true);
    const ok = await onAdd({ target, label: label.trim(), reverse_label: reverse.trim() || undefined });
    setSaving(false);
    if (ok) {
      setOpen(false);
      setTarget("");
      setLabel("");
      setReverse("");
    }
  }
  return (
    <div className="mt-1.5 space-y-1.5 border border-line rounded-md p-2 [&_.w-24]:w-16 [&_.text-sm]:text-xs">
      <EntityPickerField label={t("entity.character")} value={target} options={others} editing placeholder={t("picker.choose")} onChange={setTarget} showClearOption={false} />
      <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t("characters.labelExample")} aria-label={t("characters.relationshipLabel")} className={field} />
      <input value={reverse} onChange={(e) => setReverse(e.target.value)} placeholder={t("characters.reverseExample")} aria-label={t("characters.reverseLabel")} className={field} />
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="text-[11px] text-ink-muted hover:text-ink px-2 py-1">{t("app.cancel")}</button>
        <button type="button" onClick={() => void submit()} disabled={!target || !label.trim() || saving} className="text-[11px] bg-zinc-200 hover:bg-white text-zinc-900 px-2.5 py-1 rounded font-medium disabled:opacity-50">
          {t("characters.add")}
        </button>
      </div>
    </div>
  );
}

// ───────────────────────── SceneCard

interface SceneCardProps {
  scene: Entity;
  entities: Entity[];
  body: string;
  revision: string | null;
  // For the glossary document, whose entries the pickers offer.
  bodies: Record<string, string>;
  revisions: Record<string, string>;
  // Set while the panel shows a scene other than the open one.
  onOpen?: (view: string, id: string) => void;
  // Shows a linked character, place or event in the panel.
  onHop: (id: string) => void;
  characterColors: Map<string, string>;
  storyPath: string;
  onReload: () => Promise<void>;
}

// Die Szene selbst: Kurzfassung (der Text der Szenen-Datei, nicht der
// Version) plus die Verknüpfungen, aus denen die Karten darunter entstehen.
// Jede Auswahl speichert sofort, wie Status/Rolle in EntityQuickCard. Die
// Position auf der Timeline ("Nach") bleibt Sache der Timeline-Sicht.
function SceneCard(props: SceneCardProps) {
  return <BoundSceneCard key={JSON.stringify([props.storyPath, props.scene.id])} {...props} />;
}

function BoundSceneCard({ scene, entities, body, revision, bodies, revisions, storyPath, onReload, onOpen, onHop, characterColors }: SceneCardProps) {
  const { t } = useTranslation();
  const { draft, snapshot } = useEntityDraft({ storyPath, entityKey: scene.id, entity: scene, body, revision, onReload });
  const pool = useImagePoolSettings();
  // The glossary shares its draft with the Glossar page, so an entry taken
  // over here leaves the glossary the same way, with the same conflict checks.
  const glossaryDoc = glossaryDocument(entities);
  const glossary = useEntityDraft({
    storyPath,
    entityKey: glossaryDoc?.id ?? "",
    entity: glossaryDoc ?? null,
    body: glossaryDoc ? bodies[glossaryDoc.id] ?? "" : "",
    revision: glossaryDoc ? revisions[glossaryDoc.id] ?? null : null,
    onReload,
  });
  const parsedGlossary = useMemo(() => parseGlossary(glossary.snapshot.body), [glossary.snapshot.body]);
  const [abstractEditing, setAbstractEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Characters carry their timeline colour on their icon, as in the outline.
  const options = (type: string) => entities.filter((e) => e.type === type).map((e) => {
    const meta = ENTITY_TYPE_META[e.type];
    const Icon = meta?.icon;
    const color = (type === "character" ? characterColors.get(e.id)?.split(" ").find((c) => c.startsWith("text-")) : undefined) ?? meta?.color ?? "";
    return { id: e.id, title: e.title, icon: Icon ? <Icon size={11} className={`shrink-0 ${color}`} /> : undefined };
  });

  // Creates a character or place under the typed name, with the same kind of
  // id as on its own page ("char-…", "loc-…"), and reloads so it can be linked.
  async function createLinked(type: "character" | "location", title: string): Promise<string> {
    if (!await draft.flush()) throw new Error(t("sceneContext.saveDraftFirst"));
    const prefix = type === "character" ? "char" : "loc";
    const id = uniqueId(`${prefix}-${slugify(title) || type}`, entities.map((e) => e.id));
    const story = entities.find((e) => e.type === "story")?.slug ?? scene.story ?? "";
    await invoke("create_entity", { path: storyPath, entityType: type, id, story, title });
    await onReload();
    return id;
  }
  // Takes a glossary entry over as a character or place (as on the Glossar
  // page: its description becomes the text, the entry leaves the glossary).
  async function promoteLinked(type: "character" | "location", key: string): Promise<string> {
    const entry = glossaryCandidates(parsedGlossary, type).find((c) => `${c.sectionIndex}:${c.itemIndex}` === key);
    if (!entry || !glossaryDoc) throw new Error(t("sceneContext.glossaryEntryGone"));
    if (!await draft.flush()) throw new Error(t("sceneContext.saveDraftFirst"));
    if (!await glossary.draft.flush()) throw new Error(t("glossary.saveConflict"));
    const prefix = type === "character" ? "char" : "loc";
    const id = uniqueId(`${prefix}-${slugify(entry.name) || type}`, entities.map((e) => e.id));
    const storySlug = entities.find((e) => e.type === "story")?.slug ?? scene.story ?? "";
    await createFromGlossary({ storyPath, storySlug, type, id, title: entry.name, description: entry.description });
    glossary.draft.edit(glossaryWithout(glossary.snapshot.body, entry.sectionIndex, entry.itemIndex));
    if (!await glossary.draft.flush()) throw new Error(t("glossary.saveConflict"));
    await onReload();
    return id;
  }
  const suggestionsFor = (type: "character" | "location") =>
    glossaryCandidates(parsedGlossary, type).map((c) => ({ key: `${c.sectionIndex}:${c.itemIndex}`, title: c.name, subtitle: c.description || undefined }));
  const glossaryCharacters = { suggestions: suggestionsFor("character"), suggestionsHeading: t("sceneContext.fromGlossary"), onPickSuggestion: (key: string) => promoteLinked("character", key) };
  const glossaryLocations = { suggestions: suggestionsFor("location"), suggestionsHeading: t("sceneContext.fromGlossary"), onPickSuggestion: (key: string) => promoteLinked("location", key) };

  const createCharacter = (title: string) => createLinked("character", title);
  const createLocation = (title: string) => createLinked("location", title);
  const createCharacterLabel = (title: string) => t("sceneContext.createCharacter", { title });
  const createLocationLabel = (title: string) => t("sceneContext.createLocation", { title });
  // The file repeats the scene title as its first heading; the card already names the scene.
  const abstract = snapshot.body.replace(/^\s*# .*(\r?\n)*/, "");

  async function save(patch: Partial<Entity>) {
    setSaving(true);
    setError(null);
    try {
      if (!await draft.flush()) throw new Error(t("sceneContext.saveDraftFirst"));
      await invoke("update_entity", { path: storyPath, entity: { ...scene, ...patch } });
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={`${SECTION} space-y-2.5`}>
      <SectionLabel
        label={t("entity.scene")}
        action={
          <span className="flex items-center gap-1">
            <button
              onClick={() => { if (abstractEditing) void draft.flush(); setAbstractEditing((e) => !e); }}
              title={t(abstractEditing ? "markdownEditor.preview" : "sceneContext.editSummary")}
              aria-label={t(abstractEditing ? "markdownEditor.preview" : "sceneContext.editSummary")}
              className="text-ink-faint hover:text-ink-muted p-0.5"
            >
              {abstractEditing ? <Eye size={11} /> : <Pencil size={11} />}
            </button>
            {onOpen && (
              <button
                type="button"
                onClick={() => onOpen(ENTITY_TYPE_META.scene?.view ?? "scenes", scene.id)}
                title={t("sceneContext.openInMain")}
                aria-label={t("sceneContext.openInMain")}
                className="text-ink-faint hover:text-ink-secondary p-0.5"
              >
                <SquareArrowOutUpLeft size={12} />
              </button>
            )}
          </span>
        }
      />
      {/* The same order as every entry here: images, name, fields, text. */}
      <ImagesSection
        panel="wide"
        images={scene.images ?? []}
        imagePoolPath={pool.imagePoolPath}
        storyPath={storyPath}
        onChange={(images) => save({ images })}
        onPickPool={pool.onPickPool}
        onLoading={pool.onLoading}
      />

      {/* The open scene's title stands above the editor already; only a
          scene reached from here (another one) is named. */}
      {onOpen && <p className="text-[13px] font-medium text-ink truncate">{scene.title}</p>}

      {/* Plain "label: value" rows. A name is a link that shows it here in the
          panel; changing it is the small button that appears on hover. */}
      <div className="space-y-0.5 [&_.w-24]:w-16 [&_.text-sm]:text-xs">
        <StatusField value={scene.status} onChange={(status) => save({ status })} />
        <EntityPickerField quiet onOpenValue={onHop} label={t("editor.focus")} value={scene.focus ?? ""} options={options("character")} editing placeholder={t("sceneContext.noFocus")} onChange={(id) => save({ focus: id || undefined })} onCreate={createCharacter} createLabel={createCharacterLabel} {...glossaryCharacters} />
        <EntityPickerField quiet onOpenValue={onHop} label={t("entity.location")} value={scene.location ?? ""} options={options("location")} editing placeholder={t("sceneContext.noLocation")} onChange={(id) => save({ location: id || undefined })} onCreate={createLocation} createLabel={createLocationLabel} {...glossaryLocations} />
        {/* Ein bisheriges "Nach" gehört zum alten Event und wird mit gelöscht — dieselbe Regel wie in ScenesView. */}
        <EntityPickerField quiet onOpenValue={onHop} label={t("entity.event")} value={scene.event ?? ""} options={options("event")} editing placeholder={t("sceneContext.noEvent")} onChange={(id) => { if ((id || undefined) !== (scene.event || undefined)) void save({ event: id || undefined, "timeline-after": undefined }); }} />
        <MultiEntityPickerField quiet onOpenValue={onHop} label={t("sceneContext.present")} value={scene.characters ?? []} options={options("character")} onChange={(ids) => save({ characters: ids })} onCreate={createCharacter} createLabel={createCharacterLabel} {...glossaryCharacters} />
        <div className="flex items-start gap-2 text-xs">
          <span className="text-ink-muted w-16 shrink-0 pt-0.5">{t("sceneContext.tags")}</span>
          <TagField value={scene.tags ?? []} known={tagsInUse(entities)} onChange={(tags) => save({ tags })} />
        </div>
      </div>

      {/* Its text: the scene's summary (the text of the scene file). */}
      {abstractEditing ? (
        <CodeMirrorEditor compact value={snapshot.body} onChange={(value) => draft.edit(value)} autoFocus className="h-32 w-full text-xs" />
      ) : (
        <PanelMarkdown text={abstract} empty={t("sceneContext.noSummary")} />
      )}

      <DraftFeedback draft={draft} snapshot={snapshot} showSaved={abstractEditing} />
      {saving && <p className="text-[10px] text-ink-faint">{t("draft.saving")}</p>}
      {error && <p className="text-[10px] text-red-400">{error}</p>}
    </section>
  );
}

// ───────────────────────── EntityQuickCard

interface CardProps {
  entity: Entity;
  // For pickers in the fields (the place a place is part of).
  entities: Entity[];
  badge?: string;
  body: string;
  revision: string | null;
  storyPath: string;
  onReload: () => Promise<void>;
  onNavigateToEntity?: (view: string, id: string) => void;
  // Shows this entity in the Kontext panel itself (its title becomes a link).
  onHop?: (id: string) => void;
  // A character's colour (as on the timeline), for its icon.
  colorClass?: string;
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
//    hinzufügte, siehe docs/devlog.md). Standardmäßig als
//    gerendertes Markdown (Überschriften/Listen/Bold — Charakternotizen sind
//    oft strukturiert, z.B. "Alter: 28, Wohnort: USA, ..."), ein Stift-Icon
//    schaltet auf den rohen CodeMirrorEditor im `compact`-Modus um (keine
//    Zeilennummern-Spalte — für 2-3 Sätze Fließtext bringt die nichts, kostet
//    aber horizontalen Platz). Kein eigener Rahmen um die Box (nur eine dünne
//    Trennlinie zum Rest der Karte) — ein verschachtelter
//    Rahmen-in-Rahmen-in-Rahmen war der Hauptgrund, warum trotz "editierbar"
//    kaum Platz zum Lesen blieb.
// Beschreibung: gemeinsamer, revisionsgeprüfter Textentwurf. Metadaten
// nutzen weiterhin update_entity und warten zuerst den Text-Save ab.
function EntityQuickCard(props: CardProps) {
  return <BoundEntityQuickCard key={JSON.stringify([props.storyPath, props.entity.id])} {...props} />;
}

function BoundEntityQuickCard({ entity, entities, body, revision, storyPath, onReload, onNavigateToEntity, onHop, colorClass }: CardProps) {
  const { t } = useTranslation();
  const { draft, snapshot } = useEntityDraft({ storyPath, entityKey: entity.id, entity, body, revision, onReload });
  const pool = useImagePoolSettings();
  const meta = ENTITY_TYPE_META[entity.type];
  const Icon = meta?.icon;
  const bodyDraft = snapshot.body;
  const [bodyEditing, setBodyEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setBodyEditing(false);
    setError(null);
  }, [entity.id]);

  async function save(patch: Partial<Entity>) {
    setSaving(true);
    setError(null);
    try {
      if (!await draft.flush()) throw new Error(t("sceneContext.saveDraftFirst"));
      await invoke("update_entity", { path: storyPath, entity: { ...entity, ...patch } });
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  const iconColor = colorClass?.split(" ").find((c) => c.startsWith("text-")) ?? meta?.color ?? "";
  const description = withoutTitleHeading(bodyDraft, entity.title);
  const places = entities
    .filter((e) => e.type === "location" && e.id !== entity.id)
    .map((e) => ({ id: e.id, title: e.title }));

  const headRow = (
    <div className="flex items-center gap-1.5 min-w-0">
      {Icon && <Icon size={13} className={`shrink-0 ${iconColor}`} />}
      <span className="flex-1 min-w-0 text-[13px] font-medium text-ink truncate">{entity.title}</span>
      <button
        onClick={() => onNavigateToEntity?.(meta?.view ?? entity.type, entity.id)}
        title={t("sceneContext.openInMain")}
        aria-label={t("sceneContext.openInMain")}
        className="text-ink-faint hover:text-ink-secondary shrink-0 p-0.5"
      >
        <SquareArrowOutUpLeft size={12} />
      </button>
    </div>
  );
  const fieldRows = (
    <div className="space-y-0.5 [&_.w-24]:w-16 [&_.text-sm]:text-xs">
      <StatusField value={entity.status} onChange={(status) => save({ status })} />
      {entity.type === "character" && (
        <TextField label={t("sceneContext.role")} value={entity.role ?? ""} placeholder={t("sceneContext.rolePlaceholder")} onSave={(role) => save({ role })} />
      )}
      {entity.type === "concept" && (
        <TextField label={t("sceneContext.kind")} value={entity.kind ?? ""} placeholder={t("sceneContext.kindPlaceholder")} onSave={(kind) => save({ kind })} />
      )}
      {entity.type === "location" && (
        <EntityPickerField
          quiet
          onOpenValue={onHop}
          label={t("sceneContext.partOf")}
          value={entity.parent ?? ""}
          options={places}
          editing
          placeholder={t("sceneContext.noParent")}
          onChange={(id) => save({ parent: id || undefined })}
        />
      )}
    </div>
  );

  return (
    <div className="space-y-2.5">
      {/* Images, name and fields. A character's portrait stands beside its
          name and fields; everything else gets a wide cover above them. */}
      <ImagesSection
        panel={entity.type === "character" ? "portrait" : "wide"}
        aside={entity.type === "character" ? <div className="space-y-2">{headRow}{fieldRows}</div> : undefined}
        images={entity.images ?? []}
        imagePoolPath={pool.imagePoolPath}
        storyPath={storyPath}
        onChange={(images) => save({ images })}
        onPickPool={pool.onPickPool}
        onLoading={pool.onLoading}
      />
      {entity.type !== "character" && headRow}
      {entity.type !== "character" && fieldRows}

      {/* 4. Its text, in full. */}
      <div>
        <div className="flex justify-end -mb-1">
          <button
            onClick={() => { if (bodyEditing) void draft.flush(); setBodyEditing((e) => !e); }}
            title={t(bodyEditing ? "markdownEditor.preview" : "markdownEditor.edit")}
            aria-label={t(bodyEditing ? "markdownEditor.preview" : "markdownEditor.edit")}
            className="text-ink-faint hover:text-ink-muted p-0.5"
          >
            {bodyEditing ? <Eye size={11} /> : <Pencil size={11} />}
          </button>
        </div>
        {bodyEditing ? (
          <CodeMirrorEditor compact value={bodyDraft} onChange={(value) => draft.edit(value)} autoFocus className="h-56 w-full text-xs" />
        ) : (
          <PanelMarkdown text={description} empty={t("story.noDescription")} />
        )}
        <DraftFeedback draft={draft} snapshot={snapshot} showSaved={bodyEditing} />
      </div>

      {saving && <p className="text-[10px] text-ink-faint">{t("draft.saving")}</p>}
      {error && <p className="text-[10px] text-red-400">{error}</p>}
    </div>
  );
}

// ───────────────────────── Field rows (scene and entry profiles)

// "Label: value" as a quiet row, the same shape as EntityPickerField's quiet one.
function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 text-xs min-h-6">
      <span className="text-ink-muted w-16 shrink-0 pt-0.5">{label}:</span>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}

// A short text value; becomes an input on click and saves when left.
function TextField({ label, value, placeholder, onSave }: { label: string; value: string; placeholder: string; onSave: (value: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  useEffect(() => { if (!editing) setText(value); }, [value, editing]);
  const finish = () => {
    setEditing(false);
    if (text.trim() !== value.trim()) onSave(text.trim());
  };
  return (
    <FieldRow label={label}>
      {editing ? (
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === "Enter") finish();
            if (e.key === "Escape") { setText(value); setEditing(false); }
          }}
          placeholder={placeholder}
          className="w-full bg-surface-0 border border-line-strong rounded px-1.5 py-0.5 text-xs text-ink outline-none focus:border-ink-muted"
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className={`w-full break-words text-left rounded px-1.5 -mx-1.5 py-0.5 hover:bg-surface-2 ${value ? "text-ink" : "text-ink-faint"}`}
        >
          {value || placeholder}
        </button>
      )}
    </FieldRow>
  );
}

// The status as a row: its dot and name, a menu to change it.
function StatusField({ value, onChange }: { value: string | undefined; onChange: (status: string) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  const stage = statusStage(value);
  return (
    <FieldRow label={t("sceneContext.status")}>
      <div ref={ref} className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-1.5 rounded px-1.5 -mx-1.5 py-0.5 text-ink hover:bg-surface-2"
        >
          <span className={`w-2 h-2 rounded-full shrink-0 ${stage.dotClass}`} />
          {t(`status.${stage.key || "new"}`)}
        </button>
        {open && (
          <div className="absolute left-0 top-full mt-1 z-20 border border-line-strong bg-surface-1 rounded shadow-xl overflow-hidden">
            {STATUS_STAGES.map((s) => (
              <button
                key={s.key}
                onClick={() => { setOpen(false); onChange(s.key); }}
                className={`w-full flex items-center gap-1.5 px-2 py-1 text-xs text-left whitespace-nowrap hover:bg-surface-2 ${s.key === (value ?? "") ? "text-ink" : "text-ink-secondary"}`}
              >
                <span className={`w-2 h-2 rounded-full shrink-0 ${s.dotClass}`} />
                {t(`status.${s.key || "new"}`)}
              </button>
            ))}
          </div>
        )}
      </div>
    </FieldRow>
  );
}

// Tab B (Pfad) liegt jetzt in CharacterPathTab.tsx — geteilt mit
// CharactersPage, siehe Kommentar dort.
