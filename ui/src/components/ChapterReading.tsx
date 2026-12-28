/** ChapterReading — the preview of a chapter in Schreiben: the texts of its
 *  scenes in reading order, as a reader gets them. A scene's title opens that
 *  scene to write; coming back lands at the same scene. The chapter's own
 *  text (its description and notes) is not part of it, see EntityOverview. */

import { useLayoutEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { renderMarkdown } from "../lib/markdown";
import { buildManuscript, resolveChapterScenes } from "../lib/manuscriptChapter";
import type { Entity } from "../types";
import { ReadAloudButton } from "./ReadAloud";

// The scene opened from here last, to return to once.
let returnTo: { chapterId: string; sceneId: string } | null = null;

export default function ChapterReading({ chapter, entities, bodies, onWrite }: {
  chapter: Entity;
  entities: Entity[];
  bodies: Record<string, string>;
  onWrite?: (editorId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const rows = useMemo(() => buildManuscript(
    resolveChapterScenes(chapter, entities.filter((e) => e.type === "scene")),
    bodies,
  ), [chapter, entities, bodies]);
  const root = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (returnTo?.chapterId === chapter.id) {
      const { sceneId } = returnTo;
      [...(root.current?.children ?? [])].find((el) => (el as HTMLElement).dataset.scene === sceneId)?.scrollIntoView();
    }
    returnTo = null;
  }, [chapter.id]);

  if (rows.length === 0) return <p className="text-ink-faint">{t("overview.noScenes")}</p>;
  const words = rows.reduce((sum, row) => sum + row.words, 0);
  const sectionsFrom = (index: number) => rows.slice(index).map(({ scene, prose }) => ({ label: scene.title, text: prose }));
  return (
    <div ref={root}>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-xs text-ink-faint">
          {t("overview.chapterScenes", { count: rows.length, words: words.toLocaleString(i18n.resolvedLanguage) })}
        </p>
        {words > 0 && <ReadAloudButton what={`chapter:${chapter.id}`} label={t("readAloud.chapter")} sections={() => sectionsFrom(0)} />}
      </div>
      {rows.map(({ scene, prose }, index) => (
        <section key={scene.id} data-scene={scene.id} className="pt-8">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h3 className="text-base font-semibold text-ink">
              {onWrite ? (
                <button
                  type="button"
                  onClick={() => {
                    returnTo = { chapterId: chapter.id, sceneId: scene.id };
                    onWrite(scene.id);
                  }}
                  title={t("manuscriptCard.writeScene", { title: scene.title })}
                  className="text-left cursor-pointer hover:underline underline-offset-4"
                >
                  {scene.title}
                </button>
              ) : scene.title}
            </h3>
            {prose && (
              <ReadAloudButton what={`chapter:${chapter.id}:${scene.id}`} label={t("readAloud.fromHere")} title={t("readAloud.fromHereTip")} sections={() => sectionsFrom(index)} />
            )}
          </div>
          {prose ? <div data-search-field="prose">{renderMarkdown(prose)}</div> : <p className="text-ink-faint">{t("overview.noText")}</p>}
        </section>
      ))}
    </div>
  );
}
