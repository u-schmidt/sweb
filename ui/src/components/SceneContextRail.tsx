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
 *  Ganz oben im "Kontext"-Tab steht die Szene selbst (SceneProfile, siehe EntityProfile.tsx): ihre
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

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Layers, Plus, Route, Undo2, X } from "lucide-react";
import { convertFileSrc, invoke } from "../runtime/tauri";
import { getSceneContext } from "../lib/sceneContext";
import { derivedLinkGroups, entityLinkGroups, type DerivedGroup, type LinkItem } from "../lib/entityLinks";
import { flattenTimeline } from "../lib/characterPath";
import { useCharacterColors } from "../lib/characterColors";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import type { SidePanelTab } from "../lib/sidePanel";
import { EntityProfile, PanelSection, SceneProfile, SECTION, SectionLabel } from "./EntityProfile";
import { CharacterPathTab } from "./CharacterPathTab";
import { useImagePool } from "../hooks/useImagePool";
import { useImagePoolSettings } from "../hooks/imagePoolContext";
import { coverOf, eventImage } from "../lib/storyImages";
import { FramedImage } from "./ImageFrame";
import type { Entity, Edge, PoolImage, TimelineItem } from "../types";

import EntityPickerField from "./shared/EntityPickerField";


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
  const eventImages = useMemo(() => {
    const byId = new Map(entities.map((entity) => [entity.id, entity]));
    const images = new Map<string, NonNullable<ReturnType<typeof eventImage>>>();
    for (const item of timeline ?? []) {
      if (item.type !== "event") continue;
      const image = eventImage(byId.get(item.id), item.scenes.map(({ id }) => id), byId);
      if (image) images.set(item.id, image);
    }
    return images;
  }, [entities, timeline]);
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
      await invoke("update_entity", { path: storyPath, entity: { ...owner, relationships }, base: owner });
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
                {showViewCard && <PanelSection label={t(`entity.${viewEntity.type}`, { defaultValue: viewEntity.type })}><EntityProfile
                  entity={viewEntity}
                  inheritedEventImages={viewEntity.type === "event" && eventImages.get(viewEntity.id)?.inherited ? eventImages.get(viewEntity.id)?.hashes : undefined}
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
                  <DerivedLinks groups={derivedGroups} onHop={hop} entities={entities} storyPath={storyPath} eventImages={eventImages} />
                )}
              </>
            )}
            {viewIsScene && scene && (
              <SceneProfile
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
    eventImages,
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
const LINK_GROUP_PREVIEW = 8;

interface RelationshipActions {
  remove: (relation: { ownerId: string; target: string }) => void;
  // The "+ Beziehung" form below the group.
  form: ReactNode;
  error: string | null;
}

function hasLinkThumbnail(entity: Entity) {
  return entity.type === "character" || entity.type === "location" || entity.type === "event";
}

function DerivedLinks({ groups, onHop, entities, storyPath, eventImages }: {
  groups: DerivedGroup[];
  onHop: (id: string) => void;
  entities: Entity[];
  storyPath: string;
  eventImages: ReadonlyMap<string, NonNullable<ReturnType<typeof eventImage>>>;
}) {
  const { t } = useTranslation();
  const { imagePoolPath } = useImagePoolSettings();
  const hashesByEntity = useMemo(() => {
    const hashes = new Map<Entity, string[]>();
    for (const { items } of groups) {
      for (const { entity } of items) {
        if (!hasLinkThumbnail(entity)) continue;
        const eventHashes = entity.type === "event" ? eventImages.get(entity.id)?.hashes : undefined;
        const cover = coverOf(entity);
        if (eventHashes) hashes.set(entity, eventHashes);
        else if (cover) hashes.set(entity, [cover]);
      }
    }
    return hashes;
  }, [eventImages, groups]);
  const hasCovers = hashesByEntity.size > 0;
  const { resolve } = useImagePool(hasCovers ? imagePoolPath : "", hasCovers ? storyPath : "");
  const resolveThumbnail = (entity: Entity) => hashesByEntity.get(entity)?.map(resolve).find(Boolean);

  return (
    <div className={SECTION}>
      <p className="text-[10px] text-ink-faint">{t("contextLinks.derivedHint")}</p>
      <LinkGroups groups={groups} onHop={onHop} entities={entities} resolveThumbnail={resolveThumbnail} />
    </div>
  );
}

function LinkGroups({ groups, onHop, entities, relationships, resolveThumbnail }: {
  groups: { key: string; items: LinkItem[] }[];
  onHop: (id: string) => void;
  entities: Entity[];
  // For a character: relationships can be removed and added here.
  relationships?: RelationshipActions | null;
  resolveThumbnail?: (entity: Entity) => PoolImage | undefined;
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
                const showThumbnail = !!resolveThumbnail && hasLinkThumbnail(entity);
                const thumbnail = showThumbnail ? resolveThumbnail?.(entity) : undefined;
                const isPortrait = entity.type === "character";
                const thumbnailShape = isPortrait ? "rounded-full" : "rounded";
                // Scenes: where and in which chapter, as on the old Szenen tab.
                const sub = entity.type === "scene" ? [titleOf(entity.location), titleOf(entity.chapter)].filter(Boolean).join(" · ") : "";
                return (
                  <li key={relation ? `${relation.ownerId}>${relation.target}` : entity.id} className="group flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => onHop(entity.id)}
                      className={`flex-1 min-w-0 flex ${showThumbnail ? "items-center" : "items-start"} gap-1.5 px-1 py-1 rounded text-xs text-left text-ink-secondary hover:bg-surface-2 hover:text-ink`}
                    >
                      {thumbnail ? (
                        <FramedImage hash={thumbnail.hash} src={convertFileSrc(thumbnail.thumb_path)} zoomed={isPortrait} loading="lazy" className={`size-6 shrink-0 object-cover ${thumbnailShape}`} />
                      ) : showThumbnail ? (
                        <span className={`size-6 shrink-0 bg-surface-2 grid place-items-center ${thumbnailShape}`} aria-hidden="true">
                          {Icon && <Icon size={12} className={meta.color} />}
                        </span>
                      ) : Icon && <Icon size={12} className={`shrink-0 mt-0.5 ${meta.color}`} />}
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

// Tab B (Pfad) liegt jetzt in CharacterPathTab.tsx — geteilt mit
// CharactersPage, siehe Kommentar dort.
