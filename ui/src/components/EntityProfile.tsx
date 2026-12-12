/** EntityProfile — the "Steckbrief" of an entry: images, name, the fields of
 *  its type as quiet rows (names are links), then its text. One shape for
 *  every type, so moving from a scene to its focus character in the Kontext
 *  panel looks the same. SceneProfile is the scene's own (its fields are
 *  focus, place, event, place on the timeline, people present and tags; its text is its summary);
 *  EntityProfile covers characters, places, events, concepts and chapters.
 *  Used narrow in the Kontext panel (SceneContextRail) and wide as the
 *  overview in Schreiben (EditorView). */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Eye, Pencil, SquareArrowOutUpLeft } from "lucide-react";
import { invoke } from "../runtime/tauri";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import { STATUS_STAGES, statusStage } from "../lib/statusMeta";
import { locationCover } from "../lib/storyImages";
import { sceneSummary } from "../lib/sceneSummary";
import { renderMarkdown } from "../lib/markdown";
import CodeMirrorEditor from "./CodeMirrorEditor";
import ImagesSection from "./ImagesSection";
import { useImagePoolSettings } from "../hooks/imagePoolContext";
import type { Entity, TimelineItem } from "../types";
import { useEntityDraft } from "../hooks/useEntityDraft";
import DraftFeedback from "./shared/DraftFeedback";
import EntityPickerField from "./shared/EntityPickerField";
import MultiEntityPickerField from "./shared/MultiEntityPickerField";
import TagField from "./shared/TagField";
import { tagsInUse } from "../lib/tags";
import { slugify } from "../lib/slugify";
import { uniqueId } from "../lib/outlineMove";
import { withBases } from "../lib/metadataSave";
import { planScenePlace, scenePlace } from "../lib/timelinePlace";
import { parseGlossary } from "../lib/glossary";
import { createFromGlossary, glossaryCandidates, glossaryDocument, glossaryWithout } from "../lib/glossaryPromote";

// The panel is one column of sections, each with the same small label and a
// hairline above it, so where one part ends and the next begins is plain.
export const SECTION = "border-t border-line pt-3 mt-3 first:border-t-0 first:pt-1 first:mt-0";

export function SectionLabel({ label, count, action }: { label: string; count?: number; action?: ReactNode }) {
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

export function PanelSection({ label, count, action, children }: { label: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={SECTION}>
      <SectionLabel label={label} count={count} action={action} />
      {children}
    </section>
  );
}

// Markdown in the narrow panel: shown in full (more about an entry is one
// click away, see the links), with the file's headings shrunk to fit.
// Wide (the overview in Schreiben): normal reading size.
export function PanelMarkdown({ text, empty, wide = false }: { text: string; empty: string; wide?: boolean }) {
  if (!text.trim()) return <p className={`${wide ? "text-sm" : "text-xs"} text-ink-faint`}>{empty}</p>;
  return wide ? (
    <div className="text-sm text-ink-secondary leading-relaxed">{renderMarkdown(text)}</div>
  ) : (
    <div className="text-xs text-ink-secondary leading-relaxed [&_h1]:text-[13px] [&_h1]:font-semibold [&_h1]:mt-2 [&_h1]:mb-1 [&_h2]:text-xs [&_h2]:font-semibold [&_h2]:mt-2 [&_h2]:mb-1 [&_h3]:text-xs [&_h3]:mt-1.5 [&_h3]:mb-0.5">
      {renderMarkdown(text)}
    </div>
  );
}

// The field rows' sizes: small in the panel, normal in the overview.
export const fieldRowsClass = (wide: boolean) =>
  wide ? "space-y-1 [&_.w-16]:w-24 [&_.text-xs]:text-sm" : "space-y-0.5 [&_.w-24]:w-16 [&_.text-sm]:text-xs";

// A labelled block in the overview (Zusammenfassung, Notizen, Beats, Text).
export function OverviewBlock({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-line pt-4">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-[11px] text-ink-muted uppercase tracking-wide">{label}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

// A file usually starts with its own title as "# Title"; the panel already
// names the entry, so that heading is left out there.
function withoutTitleHeading(body: string, title: string): string {
  const m = body.match(/^\s*#\s+(.*?)\s*(\r?\n|$)/);
  return m && m[1].trim().toLowerCase() === title.trim().toLowerCase() ? body.slice(m[0].length).replace(/^\s*\n/, "") : body;
}

// ───────────────────────── Scene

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
  // The overview in Schreiben: images beside the fields, normal sizes, the
  // summary under its own heading.
  wide?: boolean;
}

// Die Szene selbst: Kurzfassung (der Text der Szenen-Datei, nicht der
// Version) plus die Verknüpfungen, aus denen die Karten darunter entstehen.
// Jede Auswahl speichert sofort, wie Status/Rolle in EntityQuickCard. "Nach"
// ordnet die Szene auf der Timeline ein und rückt ihre Nachbarn mit (siehe
// lib/timelinePlace).
export function SceneProfile(props: SceneCardProps) {
  return <BoundSceneCard key={JSON.stringify([props.storyPath, props.scene.id])} {...props} />;
}

function BoundSceneCard({ scene, entities, body, revision, bodies, revisions, storyPath, onReload, onOpen, onHop, characterColors, wide = false }: SceneCardProps) {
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
  const [timeline, setTimeline] = useState<TimelineItem[] | null>(null);

  // `entities` is new after every reload, which keeps the order current.
  useEffect(() => {
    let cancelled = false;
    invoke<TimelineItem[]>("full_timeline", { path: storyPath })
      .then((items) => { if (!cancelled) setTimeline(items); })
      .catch((e) => { if (!cancelled) setError(String(e)); });
    return () => { cancelled = true; };
  }, [storyPath, entities]);
  const place = useMemo(() => timeline && scenePlace(scene, entities, timeline), [scene, entities, timeline]);

  // Characters carry their timeline colour on their icon, as in the outline.
  const options = (type: string) => toOptions(entities.filter((e) => e.type === type));
  const toOptions = (list: Entity[]) => list.map((e) => {
    const meta = ENTITY_TYPE_META[e.type];
    const Icon = meta?.icon;
    const color = (e.type === "character" ? characterColors.get(e.id)?.split(" ").find((c) => c.startsWith("text-")) : undefined) ?? meta?.color ?? "";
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
  const abstract = sceneSummary(snapshot.body);

  const save = (patch: Partial<Entity>) =>
    write(() => invoke("update_entity", { path: storyPath, entity: { ...scene, ...patch }, base: scene }));

  async function placeAfter(id: string) {
    const updates = timeline && planScenePlace(scene, entities, timeline, id);
    if (updates) await write(() => invoke("update_entities_batch", { path: storyPath, updates: withBases(updates, entities) }));
  }

  async function write(send: () => Promise<unknown>) {
    setSaving(true);
    setError(null);
    try {
      if (!await draft.flush()) throw new Error(t("sceneContext.saveDraftFirst"));
      await send();
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  const editSummaryButton = (
    <button
      onClick={() => { if (abstractEditing) void draft.flush(); setAbstractEditing((e) => !e); }}
      title={t(abstractEditing ? "markdownEditor.preview" : "sceneContext.editSummary")}
      aria-label={t(abstractEditing ? "markdownEditor.preview" : "sceneContext.editSummary")}
      className="text-ink-faint hover:text-ink-muted p-0.5"
    >
      {abstractEditing ? <Eye size={11} /> : <Pencil size={11} />}
    </button>
  );
  const placeCover = wide && !scene.images?.length && scene.location
    ? locationCover(scene.location, new Map(entities.map((entity) => [entity.id, entity])))
    : null;
  const images = (
    <ImagesSection
      panel={wide ? undefined : "wide"}
      compact={wide}
      placeCover={placeCover}
      images={scene.images ?? []}
      imagePoolPath={pool.imagePoolPath}
      storyPath={storyPath}
      onChange={(images) => save({ images })}
      onPickPool={pool.onPickPool}
      onLoading={pool.onLoading}
    />
  );
  // Plain "label: value" rows. A name is a link that shows it in the Kontext
  // panel; changing it is the small button that appears on hover.
  const fields = (
    <div className={fieldRowsClass(wide)}>
      <StatusField value={scene.status} onChange={(status) => save({ status })} />
      <EntityPickerField quiet onOpenValue={onHop} label={t("editor.focus")} value={scene.focus ?? ""} options={options("character")} editing placeholder={t("sceneContext.noFocus")} onChange={(id) => save({ focus: id || undefined })} onCreate={createCharacter} createLabel={createCharacterLabel} {...glossaryCharacters} />
      <EntityPickerField quiet onOpenValue={onHop} label={t("entity.location")} value={scene.location ?? ""} options={options("location")} editing placeholder={t("sceneContext.noLocation")} onChange={(id) => save({ location: id || undefined })} onCreate={createLocation} createLabel={createLocationLabel} {...glossaryLocations} />
      {/* Ein bisheriges "Nach" gehört zum alten Event und wird mit gelöscht — dieselbe Regel wie in ScenesView. */}
      <EntityPickerField quiet onOpenValue={onHop} label={t("entity.event")} value={scene.event ?? ""} options={options("event")} editing placeholder={t("sceneContext.noEvent")} onChange={(id) => { if ((id || undefined) !== (scene.event || undefined)) void save({ event: id || undefined, "timeline-after": undefined }); }} />
      {/* The only scene of an event has nothing to stand after; "no predecessor" puts a scene first in it. */}
      {place && (place.options.length > 0 || place.value) && (
        <EntityPickerField quiet onOpenValue={onHop} label={t("scenes.after")} value={place.value} options={toOptions(place.options)} editing placeholder={t(scene.event ? "scenes.noPredecessor" : "sceneContext.offTimeline")} onChange={(id) => void placeAfter(id)} />
      )}
      <MultiEntityPickerField quiet onOpenValue={onHop} label={t("sceneContext.present")} value={scene.characters ?? []} options={options("character")} onChange={(ids) => save({ characters: ids })} onCreate={createCharacter} createLabel={createCharacterLabel} {...glossaryCharacters} />
      <div className="flex items-start gap-2 text-xs">
        <span className="text-ink-muted w-16 shrink-0 pt-0.5">{t("sceneContext.tags")}</span>
        <TagField value={scene.tags ?? []} known={tagsInUse(entities)} onChange={(tags) => save({ tags })} />
      </div>
    </div>
  );
  // Its text: the scene's summary (the text of the scene file).
  const summary = abstractEditing ? (
    <CodeMirrorEditor compact value={snapshot.body} onChange={(value) => draft.edit(value)} autoFocus className={`${wide ? "h-48 text-sm" : "h-32 text-xs"} w-full`} />
  ) : (
    <PanelMarkdown wide={wide} text={abstract} empty={t("sceneContext.noSummary")} />
  );
  const feedback = (
    <>
      <DraftFeedback draft={draft} snapshot={snapshot} showSaved={abstractEditing} />
      {saving && <p className="text-[10px] text-ink-faint">{t("draft.saving")}</p>}
      {error && <p className="text-[10px] text-red-400">{error}</p>}
    </>
  );

  if (wide) {
    return (
      <div className="space-y-5">
        <div className="flex items-start gap-5">
          {images}
          <div className="flex-1 min-w-0">{fields}</div>
        </div>
        <OverviewBlock label={t("sceneContext.summaryHeading")} action={editSummaryButton}>
          {summary}
        </OverviewBlock>
        {feedback}
      </div>
    );
  }

  return (
    <section className={`${SECTION} space-y-2.5`}>
      <SectionLabel
        label={t("entity.scene")}
        action={
          <span className="flex items-center gap-1">
            {editSummaryButton}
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
      {images}
      {/* The open scene's title stands above the editor already; only a
          scene reached from here (another one) is named. */}
      {onOpen && <p className="text-[13px] font-medium text-ink truncate">{scene.title}</p>}
      {fields}
      {summary}
      {feedback}
    </section>
  );
}

// ───────────────────────── Other entries

interface CardProps {
  entity: Entity;
  inheritedEventImages?: string[];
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
  // The overview in Schreiben (see SceneProfile's wide).
  wide?: boolean;
  // Wide: shown under the text (a chapter's scenes).
  extra?: ReactNode;
}

// Any entry other than a scene: images (a character's portrait beside its
// name and fields, a wide cover for the rest), name, the fields of its type,
// then its text in full. Shown in the Kontext panel and, wide, as the
// overview in Schreiben. Fields save at once; the text through the shared,
// revision-checked draft.
export function EntityProfile(props: CardProps) {
  return <BoundEntityQuickCard key={JSON.stringify([props.storyPath, props.entity.id])} {...props} />;
}

function BoundEntityQuickCard({ entity, inheritedEventImages, entities, body, revision, storyPath, onReload, onNavigateToEntity, onHop, colorClass, wide = false, extra }: CardProps) {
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
      await invoke("update_entity", { path: storyPath, entity: { ...entity, ...patch }, base: entity });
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
    <div className={fieldRowsClass(wide)}>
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

  const editTextButton = (
    <button
      onClick={() => { if (bodyEditing) void draft.flush(); setBodyEditing((e) => !e); }}
      title={t(bodyEditing ? "markdownEditor.preview" : "markdownEditor.edit")}
      aria-label={t(bodyEditing ? "markdownEditor.preview" : "markdownEditor.edit")}
      className="text-ink-faint hover:text-ink-muted p-0.5"
    >
      {bodyEditing ? <Eye size={11} /> : <Pencil size={11} />}
    </button>
  );

  if (wide) {
    return (
      <div className="space-y-5">
        <div className="flex items-start gap-5">
          <ImagesSection
            compact
            images={entity.images ?? []}
            imagePoolPath={pool.imagePoolPath}
            storyPath={storyPath}
            onChange={(images) => save({ images })}
            onPickPool={pool.onPickPool}
            onLoading={pool.onLoading}
          />
          <div className="flex-1 min-w-0">{fieldRows}</div>
        </div>
        <OverviewBlock label={t("story.description")} action={editTextButton}>
          {bodyEditing ? (
            <CodeMirrorEditor compact value={bodyDraft} onChange={(value) => draft.edit(value)} autoFocus className="h-64 w-full text-sm" />
          ) : (
            <div data-search-field="body"><PanelMarkdown wide text={description} empty={t("story.noDescription")} /></div>
          )}
          <DraftFeedback draft={draft} snapshot={snapshot} showSaved={bodyEditing} />
        </OverviewBlock>
        {extra}
        {saving && <p className="text-[10px] text-ink-faint">{t("draft.saving")}</p>}
        {error && <p className="text-[10px] text-red-400">{error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {/* Images, name and fields. A character's portrait stands beside its
          name and fields; everything else gets a wide cover above them. */}
      <ImagesSection
        panel={entity.type === "character" ? "portrait" : "wide"}
        inheritedEventImages={inheritedEventImages}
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
        <div className="flex justify-end -mb-1">{editTextButton}</div>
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

