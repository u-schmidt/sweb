/** EntityOverview — the overview in Schreiben: the entry's Steckbrief, wide
 *  (see EntityProfile). For a scene that is the scene's images, fields and
 *  summary, then the version's notes, beats and text to read; for a chapter
 *  its images, status and description, then its scenes in order; for any
 *  other entry its Steckbrief. A name opens that entry. */

import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCharacterColors } from "../lib/characterColors";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import { renderMarkdown } from "../lib/markdown";
import { buildManuscript, resolveChapterScenes } from "../lib/manuscriptChapter";
import { hasBeats, type SceneVersionParts } from "../lib/sceneVersion";
import type { Entity, Edge } from "../types";
import { EntityProfile, OverviewBlock, SceneProfile } from "./EntityProfile";

export default function EntityOverview({
  entity,
  entities,
  edges,
  bodies,
  revisions,
  storyPath,
  onReload,
  onNavigateToEntity,
  versionBody,
  versionParts,
}: {
  entity: Entity;
  entities: Entity[];
  edges: Edge[];
  bodies: Record<string, string>;
  revisions: Record<string, string>;
  storyPath: string;
  onReload: () => Promise<void>;
  onNavigateToEntity?: (view: string, id: string) => void;
  // A scene version's current text (the editor's draft) and its parts.
  versionBody: string;
  versionParts: SceneVersionParts | null;
}) {
  const { t } = useTranslation();
  const characterColors = useCharacterColors(entities, edges);
  const open = (id: string) => {
    const target = entities.find((e) => e.id === id);
    if (target) onNavigateToEntity?.(ENTITY_TYPE_META[target.type]?.view ?? target.type, id);
  };
  const reading = (text: string, empty: string): ReactNode =>
    text.trim()
      ? <div className="text-sm text-ink-secondary leading-relaxed">{renderMarkdown(text)}</div>
      : <p className="text-sm text-ink-faint">{empty}</p>;

  if (entity.type === "scene-version") {
    const scene = entities.find((e) => e.type === "scene" && e.id === entity.scene);
    return (
      <div className="space-y-5">
        {scene && (
          <SceneProfile
            wide
            scene={scene}
            entities={entities}
            body={bodies[scene.id] ?? ""}
            revision={revisions[scene.id] ?? null}
            bodies={bodies}
            revisions={revisions}
            storyPath={storyPath}
            onReload={onReload}
            onHop={open}
            characterColors={characterColors}
          />
        )}
        {versionParts ? (
          <>
            {versionParts.notes.trim() && (
              <OverviewBlock label={t("editor.notes")}>{reading(versionParts.notes, "")}</OverviewBlock>
            )}
            <OverviewBlock label={t("overview.beats")}>{reading(hasBeats(versionParts.beats) ? versionParts.beats : "", t("overview.noBeats"))}</OverviewBlock>
            <OverviewBlock label={t("overview.text")}><div data-search-field="prose">{reading(versionParts.prose, t("overview.noText"))}</div></OverviewBlock>
          </>
        ) : (
          <OverviewBlock label={t("overview.text")}><div data-search-field="body">{reading(versionBody, t("overview.noText"))}</div></OverviewBlock>
        )}
      </div>
    );
  }

  return (
    <EntityProfile
      wide
      entity={entity}
      entities={entities}
      colorClass={characterColors.get(entity.id)}
      body={bodies[entity.id] ?? ""}
      revision={revisions[entity.id] ?? null}
      storyPath={storyPath}
      onReload={onReload}
      onNavigateToEntity={onNavigateToEntity}
      onHop={open}
      extra={entity.type === "chapter" ? <ChapterScenes chapter={entity} entities={entities} bodies={bodies} characterColors={characterColors} onOpen={open} /> : undefined}
    />
  );
}

// A chapter's scenes in reading order: focus character, title, words.
function ChapterScenes({ chapter, entities, bodies, characterColors, onOpen }: {
  chapter: Entity;
  entities: Entity[];
  bodies: Record<string, string>;
  characterColors: Map<string, string>;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const rows = useMemo(() => {
    const scenes = resolveChapterScenes(chapter, entities.filter((e) => e.type === "scene"));
    return buildManuscript(scenes, entities.filter((e) => e.type === "scene-version"), bodies);
  }, [chapter, entities, bodies]);
  const words = rows.reduce((sum, r) => sum + r.words, 0);
  return (
    <OverviewBlock label={t("overview.chapterScenes", { count: rows.length, words: words.toLocaleString() })}>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-faint">{t("overview.noScenes")}</p>
      ) : (
        <ol className="divide-y divide-line border-y border-line">
          {rows.map(({ scene, words: sceneWords }, i) => {
            const focus = scene.focus ? entities.find((e) => e.id === scene.focus) : undefined;
            const color = focus ? characterColors.get(focus.id) ?? "bg-surface-2 text-ink-secondary" : "";
            return (
              <li key={scene.id}>
                <button
                  type="button"
                  onClick={() => onOpen(scene.id)}
                  className="w-full flex items-center gap-3 px-1 py-2 text-left text-sm hover:bg-surface-1"
                >
                  <span className="w-5 shrink-0 text-right text-xs text-ink-faint tabular-nums">{i + 1}</span>
                  {focus && <span className={`shrink-0 text-[10px] font-semibold uppercase tracking-wide rounded px-1.5 py-0.5 ${color}`}>{focus.title.split(" ")[0]}</span>}
                  <span className="flex-1 min-w-0 truncate text-ink">{scene.title}</span>
                  <span className="shrink-0 text-xs text-ink-faint tabular-nums">{sceneWords.toLocaleString()}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </OverviewBlock>
  );
}
