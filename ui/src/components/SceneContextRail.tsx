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

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Eye, Layers, Pencil, Route, SquareArrowOutUpLeft, Undo2 } from "lucide-react";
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

const AUTOSAVE_DELAY_MS = 800;

// What the Kontext panel shows (its own history) and which scene was open in
// the main view meanwhile.
interface PanelNavState {
  items: string[];
  pos: number;
  openScene: string | null;
}
const panelNavMemory = new Map<string, PanelNavState>();

// Without a jump the panel follows the open scene; after a jump it stays put.
function followScene(n: PanelNavState | undefined, sceneId: string | null): PanelNavState {
  if (!sceneId) return n ?? { items: [], pos: 0, openScene: null };
  if (!n || n.items.length === 0 || n.items[n.pos] === n.openScene) return { items: [sceneId], pos: 0, openScene: sceneId };
  return n.openScene === sceneId ? n : { ...n, openScene: sceneId };
}

interface RailArgs {
  // null = keine Scene-Version offen (z.B. Character/Location/Chapter-Body
  // wird gerade bearbeitet) — liefert dann bewusst keine Tabs (siehe unten).
  sceneId: string | null;
  entities: Entity[];
  edges: Edge[];
  bodies: Record<string, string>;
  revisions: Record<string, string>;
  storyPath: string;
  onReload: () => Promise<void>;
  onNavigateToEntity?: (view: string, id: string) => void;
}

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
  // Welche "weiteren Anwesenden" gerade zur vollen Karte aufgeklappt sind
  // (nicht standardmäßig alle offen — sonst bläst eine Szene mit 4-5
  // Anwesenden die Seitenleiste sofort auf).
  const [expandedOthers, setExpandedOthers] = useState<Set<string>>(new Set());

  // The panel's own history: a click on a linked entry shows it here, while
  // the main view stays where it is. Without such a jump the panel follows the
  // open scene; after one it stays put until "back to the current scene".
  // Kept per story outside this hook: Schreiben remounts the editor (and with
  // it this hook) on every scene switch, which must not lose the trail.
  const [nav, setNavState] = useState<PanelNavState>(() => followScene(panelNavMemory.get(storyPath), sceneId));
  const setNav = (update: (n: PanelNavState) => PanelNavState) =>
    setNavState((n) => {
      const next = update(n);
      panelNavMemory.set(storyPath, next);
      return next;
    });
  useEffect(() => {
    setNavState((n) => {
      const next = followScene(n, sceneId);
      panelNavMemory.set(storyPath, next);
      return next;
    });
  }, [sceneId, storyPath]);
  const viewId = nav.items[nav.pos] ?? sceneId;
  const hop = (id: string) =>
    setNav((n) => (n.items[n.pos] === id ? n : { ...n, items: [...n.items.slice(0, n.pos + 1), id], pos: n.pos + 1 }));
  const goTo = (pos: number) => setNav((n) => ({ ...n, pos: Math.max(0, Math.min(n.items.length - 1, pos)) }));
  const backToScene = () => { if (sceneId) setNav(() => ({ items: [sceneId], pos: 0, openScene: sceneId })); };

  // Tab B (siehe docs/devlog.md Problem 4): derselbe Rail, aber
  // statt der Bezugs-Karten ein vertikaler Pfad für EINEN Charakter. Subjekt
  // ist standardmäßig der Fokus-Charakter der offenen Szene (null = "nimm den
  // aktuellen Fokus"); ein Klick auf einen Begleiter-Chip im Pfad selbst
  // überschreibt es. Setzt beim Szenenwechsel bewusst zurück auf den neuen
  // Fokus, statt ein einmal gewähltes Subjekt über Szenen hinweg
  // mitzuschleppen — das deckt den Alltagsfall ("wer war hier gerade?") ohne
  // zusätzlichen Zustand, den man sonst manuell wieder zurücksetzen müsste.
  const [pathSubjectId, setPathSubjectId] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<TimelineItem[] | null>(null);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const characterColors = useCharacterColors(entities, edges);

  // Aufklapp-Zustand hängt an der Szene, nicht an der App-Lebensdauer.
  useEffect(() => {
    setPathSubjectId(null);
  }, [sceneId]);
  useEffect(() => {
    setExpandedOthers(new Set());
  }, [viewId]);

  // Dieselbe Quelle wie CharactersPage (siehe lib/characterPath.ts) — ein
  // einziger full_timeline-Aufruf pro Story statt einer zweiten,
  // selbstgebauten chronologischen Sortierung. Nur laden, wenn tatsächlich
  // eine Scene-Version offen ist — sonst unnötiger Aufruf bei jedem
  // Character/Location/Chapter-Edit.
  //
  // `entities`/`edges` gehören in die Abhängigkeitsliste, obwohl der Effekt
  // sie selbst nicht liest — sonst bleibt `timeline` nach einem Reload
  // (Watcher oder "Neu laden") auf dem Stand hängen, an dem `sceneId` zuletzt
  // wechselte: `storyPath`/`sceneId` ändern sich bei einem reinen Reload
  // nicht, der Effekt liefe also nie erneut, während `entities`/`edges`
  // längst frisch sind und `timeline` leise dahinter zurückbleibt (siehe
  // identischer Fix + ausführlicher Kommentar in CharactersPage.tsx). App.tsx
  // ersetzt bei jedem `loadStory()` das komplette `story`-Objekt, `entities`/
  // `edges` bekommen dadurch neue Array-Referenzen — genau das richtige
  // Signal für React, den Effekt erneut laufen zu lassen.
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

  function toggleOther(id: string) {
    setExpandedOthers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const viewMatches = viewId ? entities.filter((e) => e.id === viewId) : [];
  const viewEntity = viewMatches.length === 1 ? viewMatches[0] : null;
  const viewIsScene = !!viewId && (viewEntity ? viewEntity.type === "scene" : viewId === sceneId);
  const context = viewId && viewIsScene ? getSceneContext(viewId, entities, edges) : null;
  const openContext = sceneId ? getSceneContext(sceneId, entities, edges) : null;
  const sceneMatches = viewId && viewIsScene ? entities.filter((e) => e.type === "scene" && e.id === viewId) : [];
  // Ambiguous or missing identity: show the context read-only rather than edit the wrong file.
  const scene = sceneMatches.length === 1 ? sceneMatches[0] : null;
  const isEmpty = !context || (!context.focus && !context.location && context.others.length === 0);
  // Default-Subjekt für Tab B: der Fokus-Charakter, sonst der erste
  // Anwesende (nicht jede Szene hat einen Fokus) — überschreibbar per Klick
  // auf einen Begleiter-Chip im Pfad selbst (siehe pathSubjectId oben).
  const pathSubjectIdEffective = pathSubjectId ?? openContext?.focus?.id ?? openContext?.others[0]?.id ?? null;

  // Direct links of what the panel shows, scenes in timeline order. A scene
  // shows focus, place and the people present as cards already.
  const sceneOrder = useMemo(() => (timeline ? flattenTimeline(timeline) : []), [timeline]);
  const linkGroups = useMemo(
    () => (viewId ? entityLinkGroups(viewId, entities, edges, sceneOrder, viewIsScene ? ["focus", "present", "location"] : []) : []),
    [viewId, entities, edges, sceneOrder, viewIsScene],
  );
  const derivedGroups = useMemo(
    () => (viewId && !viewIsScene ? derivedLinkGroups(viewId, entities, edges) : []),
    [viewId, viewIsScene, entities, edges],
  );
  const trail = nav.items.map((id) => entities.find((e) => e.id === id)?.title ?? id);
  const navBar = (
    <PanelNav
      trail={trail}
      pos={nav.pos}
      onGo={goTo}
      onBackToScene={viewId !== sceneId ? backToScene : undefined}
    />
  );

  return useMemo(() => {
    if (!sceneId) return [];
    return [
      {
        id: "context",
        label: t("sceneContext.context"),
        icon: Layers,
        render: () => (
          <div className="flex-1 min-h-0 overflow-auto p-3 space-y-3">
            {navBar}
            {!viewIsScene && viewEntity && (
              <>
                <EntityQuickCard
                  entity={viewEntity}
                  body={bodies[viewEntity.id] ?? ""}
                  revision={revisions[viewEntity.id] ?? null}
                  storyPath={storyPath}
                  onReload={onReload}
                  onNavigateToEntity={onNavigateToEntity}
                />
                <LinkGroups groups={linkGroups} onHop={hop} />
                {derivedGroups.length > 0 && (
                  <div className="space-y-2 border-t border-line pt-3">
                    <p className="text-[10px] text-ink-faint">{t("contextLinks.derivedHint")}</p>
                    <LinkGroups groups={derivedGroups} onHop={hop} />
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
                onOpen={scene.id !== sceneId ? onNavigateToEntity : undefined}
              />
            )}

            {viewIsScene && isEmpty && !scene && (
              <p className="text-xs text-ink-faint">
                {t("sceneContext.empty")}
              </p>
            )}

            {context?.focus && (
              <EntityQuickCard
                entity={context.focus}
                badge={t("editor.focus")}
                body={bodies[context.focus.id] ?? ""}
                revision={revisions[context.focus.id] ?? null}
                storyPath={storyPath}
                onReload={onReload}
                onNavigateToEntity={onNavigateToEntity}
                onHop={hop}
              />
            )}

            {context?.location && (
              <EntityQuickCard
                entity={context.location}
                body={bodies[context.location.id] ?? ""}
                revision={revisions[context.location.id] ?? null}
                storyPath={storyPath}
                onReload={onReload}
                onNavigateToEntity={onNavigateToEntity}
                onHop={hop}
              />
            )}

            {context && context.others.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-[11px] text-ink-muted uppercase tracking-wide px-0.5">
                  {t("sceneContext.others")}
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
                      revision={revisions[other.id] ?? null}
                      storyPath={storyPath}
                      onReload={onReload}
                      onNavigateToEntity={onNavigateToEntity}
                      onHop={hop}
                    />
                  ))}
              </div>
            )}

            {viewIsScene && <LinkGroups groups={linkGroups} onHop={hop} />}
          </div>
        ),
      },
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
  }, [
    t,
    sceneId,
    context,
    scene,
    isEmpty,
    expandedOthers,
    nav,
    viewId,
    viewEntity,
    viewIsScene,
    linkGroups,
    derivedGroups,
    bodies,
    revisions,
    storyPath,
    onReload,
    onNavigateToEntity,
    pathSubjectIdEffective,
    timeline,
    timelineError,
    entities,
    edges,
    characterColors,
  ]);
}

// ───────────────────────── Panel navigation

// Back/forward through what the panel showed, the trail of it, and the way
// back to the scene that is open in the main view.
function PanelNav({ trail, pos, onGo, onBackToScene }: {
  trail: string[];
  pos: number;
  onGo: (pos: number) => void;
  onBackToScene?: () => void;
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
            <Undo2 size={11} /> {t("sceneContext.backToScene")}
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

function LinkGroups({ groups, onHop }: { groups: { key: string; items: LinkItem[] }[]; onHop: (id: string) => void }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  if (groups.length === 0) return null;
  return (
    <div className="space-y-3">
      {groups.map((group) => (
        <div key={group.key}>
          <h4 className="text-[11px] text-ink-muted uppercase tracking-wide px-0.5 mb-1">
            {t(`contextLinks.${group.key}`)} <span className="text-ink-faint">{group.items.length}</span>
          </h4>
          <ul>
            {(expanded.has(group.key) ? group.items : group.items.slice(0, LINK_GROUP_PREVIEW)).map(({ entity, note, count }) => {
              const meta = ENTITY_TYPE_META[entity.type];
              const Icon = meta?.icon;
              return (
                <li key={entity.id}>
                  <button
                    type="button"
                    onClick={() => onHop(entity.id)}
                    className="w-full flex items-center gap-1.5 px-1 py-1 rounded text-xs text-left text-ink-secondary hover:bg-surface-2 hover:text-ink"
                  >
                    {Icon && <Icon size={12} className={`shrink-0 ${meta.color}`} />}
                    <span className="truncate">{entity.title}</span>
                    {note && <span className="shrink-0 text-ink-faint truncate max-w-[45%]">{note}</span>}
                    {count !== undefined && (
                      <span className="ml-auto shrink-0 text-ink-faint tabular-nums" title={t("contextLinks.sharedScenes", { count })}>{count}×</span>
                    )}
                  </button>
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
        </div>
      ))}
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

function BoundSceneCard({ scene, entities, body, revision, bodies, revisions, storyPath, onReload, onOpen }: SceneCardProps) {
  const { t } = useTranslation();
  const { draft, snapshot } = useEntityDraft({ storyPath, entityKey: scene.id, entity: scene, body, revision, onReload });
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

  const options = (type: string) => entities.filter((e) => e.type === type).map((e) => ({ id: e.id, title: e.title }));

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
    <div className="border border-line rounded-md p-2.5 space-y-2">
      <div className="flex items-center gap-1.5">
        <span className="text-sm font-medium text-ink truncate flex-1">{scene.title}</span>
        <span className="text-[9px] uppercase tracking-wide text-ink-muted shrink-0">{t("entity.scene")}</span>
        {onOpen && (
          <button
            type="button"
            onClick={() => onOpen(ENTITY_TYPE_META.scene?.view ?? "scenes", scene.id)}
            title={t("sceneContext.openInMain")}
            aria-label={t("sceneContext.openInMain")}
            className="text-ink-faint hover:text-ink-secondary shrink-0"
          >
            <SquareArrowOutUpLeft size={12} />
          </button>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between">
          <span className="text-[10px] text-ink-faint">{t("sceneContext.summary")}</span>
          <button
            onClick={() => { if (abstractEditing) void draft.flush(); setAbstractEditing((e) => !e); }}
            title={t(abstractEditing ? "markdownEditor.preview" : "sceneContext.editSummary")}
            aria-label={t(abstractEditing ? "markdownEditor.preview" : "sceneContext.editSummary")}
            className="text-ink-faint hover:text-ink-muted p-0.5"
          >
            {abstractEditing ? <Eye size={11} /> : <Pencil size={11} />}
          </button>
        </div>
        {abstractEditing ? (
          <CodeMirrorEditor compact value={snapshot.body} onChange={(value) => draft.edit(value)} autoFocus className="h-32 w-full text-xs" />
        ) : (
          <div className="max-h-40 overflow-auto pt-0.5 text-xs text-ink-secondary leading-relaxed">
            {abstract.trim() ? renderMarkdown(abstract) : <p className="text-ink-faint">{t("sceneContext.noSummary")}</p>}
          </div>
        )}
      </div>

      <div className="space-y-1.5 border-t border-line pt-2 [&_.w-24]:w-16 [&_.text-sm]:text-xs">
        <EntityPickerField label={t("editor.focus")} value={scene.focus ?? ""} options={options("character")} editing placeholder={t("sceneContext.noFocus")} onChange={(id) => save({ focus: id || undefined })} onCreate={createCharacter} createLabel={createCharacterLabel} {...glossaryCharacters} />
        <EntityPickerField label={t("entity.location")} value={scene.location ?? ""} options={options("location")} editing placeholder={t("sceneContext.noLocation")} onChange={(id) => save({ location: id || undefined })} onCreate={createLocation} createLabel={createLocationLabel} {...glossaryLocations} />
        {/* Ein bisheriges "Nach" gehört zum alten Event und wird mit gelöscht — dieselbe Regel wie in ScenesView. */}
        <EntityPickerField label={t("entity.event")} value={scene.event ?? ""} options={options("event")} editing placeholder={t("sceneContext.noEvent")} onChange={(id) => { if ((id || undefined) !== (scene.event || undefined)) void save({ event: id || undefined, "timeline-after": undefined }); }} />
        <MultiEntityPickerField label={t("sceneContext.present")} value={scene.characters ?? []} options={options("character")} onChange={(ids) => save({ characters: ids })} onCreate={createCharacter} createLabel={createCharacterLabel} {...glossaryCharacters} />
        <div className="flex items-start gap-2 text-xs">
          <span className="text-ink-muted w-16 shrink-0 pt-0.5">{t("sceneContext.tags")}</span>
          <TagField value={scene.tags ?? []} known={tagsInUse(entities)} onChange={(tags) => save({ tags })} />
        </div>
      </div>

      <DraftFeedback draft={draft} snapshot={snapshot} showSaved={abstractEditing} />
      {saving && <p className="text-[10px] text-ink-faint">{t("draft.saving")}</p>}
      {error && <p className="text-[10px] text-red-400">{error}</p>}
    </div>
  );
}

// ───────────────────────── EntityQuickCard

interface CardProps {
  entity: Entity;
  badge?: string;
  body: string;
  revision: string | null;
  storyPath: string;
  onReload: () => Promise<void>;
  onNavigateToEntity?: (view: string, id: string) => void;
  // Shows this entity in the Kontext panel itself (its title becomes a link).
  onHop?: (id: string) => void;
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

function BoundEntityQuickCard({ entity, badge, body, revision, storyPath, onReload, onNavigateToEntity, onHop }: CardProps) {
  const { t } = useTranslation();
  const { draft, snapshot } = useEntityDraft({ storyPath, entityKey: entity.id, entity, body, revision, onReload });
  const meta = ENTITY_TYPE_META[entity.type];
  const Icon = meta?.icon;
  const isCharacter = entity.type === "character";

  const [role, setRole] = useState(entity.role ?? "");
  const [roleEditing, setRoleEditing] = useState(false);
  const bodyDraft = snapshot.body;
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

  async function save(patch: Partial<Entity>) {
    setSaving(true);
    setError(null);
    try {
      if (!await draft.flush()) throw new Error(t("sceneContext.saveDraftFirst"));
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...entity, ...patch },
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

  function handleBodyChange(value: string) { draft.edit(value); }

  const stage = statusStage(entity.status);

  return (
    <div className="border border-line rounded-md p-2.5 space-y-1.5">
      <div className="flex items-center gap-1.5">
        {Icon && <Icon size={13} className={`shrink-0 ${meta.color}`} />}
        {onHop ? (
          <button
            type="button"
            onClick={() => onHop(entity.id)}
            title={t("sceneContext.showHere")}
            className="text-sm font-medium text-ink truncate flex-1 text-left hover:underline underline-offset-2"
          >
            {entity.title}
          </button>
        ) : (
          <span className="text-sm font-medium text-ink truncate flex-1">{entity.title}</span>
        )}
        {badge && <span className="text-[9px] uppercase tracking-wide text-amber-400 shrink-0">{badge}</span>}

        <div ref={statusRef} className="relative shrink-0">
          <button onClick={() => setStatusOpen((o) => !o)} title={t(`status.${stage.key || "new"}`)} className="block p-0.5">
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
                  {t(`status.${s.key || "new"}`)}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          onClick={() => onNavigateToEntity?.(meta?.view ?? entity.type, entity.id)}
          title={t("sceneContext.openInMain")}
          aria-label={t("sceneContext.openInMain")}
          className="text-ink-faint hover:text-ink-secondary shrink-0"
        >
          <SquareArrowOutUpLeft size={12} />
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
            placeholder={t("sceneContext.rolePlaceholder")}
            className="w-full bg-surface-0 border border-line-strong rounded px-1.5 py-0.5 text-xs text-ink outline-none focus:border-ink-muted"
          />
        ) : (
          <button
            onClick={() => setRoleEditing(true)}
            className="block w-full text-left text-xs text-ink-muted hover:text-ink-secondary truncate"
          >
            {role || t("sceneContext.addRole")}
          </button>
        )
      )}

      <div className="-mx-2.5 -mb-2.5 border-t border-line">
        <div className="flex items-center justify-between px-2.5 pt-1.5">
          <span className="text-[10px] text-ink-faint">{t("story.description")}</span>
          <button
            onClick={() => { if (bodyEditing) void draft.flush(); setBodyEditing((e) => !e); }}
            title={t(bodyEditing ? "markdownEditor.preview" : "markdownEditor.edit")}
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
              <p className="text-ink-faint">{t("story.noDescription")}</p>
            )}
          </div>
        )}
      </div>

      <DraftFeedback draft={draft} snapshot={snapshot} showSaved={bodyEditing} />
      {saving && <p className="text-[10px] text-ink-faint">{t("draft.saving")}</p>}
      {error && <p className="text-[10px] text-red-400">{error}</p>}
    </div>
  );
}

// Tab B (Pfad) liegt jetzt in CharacterPathTab.tsx — geteilt mit
// CharactersPage, siehe Kommentar dort.
