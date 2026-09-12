/** ManuscriptView — das ganze Buch als EIN durchgehender Lesefluss (alle
 *  Kapitel, in Lese-Reihenfolge), statt Kapitel für Kapitel wie ChaptersPage.
 *  Additiv (siehe docs/ux-workflow-notes.md, "Chapter-page brain-dump
 *  session") — ChaptersPage bleibt unverändert für Struktur-Arbeit
 *  (Reihenfolge/Notizen/Metadaten); diese Sicht ist bewusst NUR Lesen +
 *  Ausformulierung inline editieren (ManuscriptSceneCard, geteilt mit
 *  ChaptersPage). Ob ChaptersPage/ScenesView neben dieser Sicht langfristig
 *  noch gebraucht werden, ist eine offene, bewusst nicht jetzt entschiedene
 *  Frage — siehe Notizen.
 *
 *  Kapitel kommen bereits vom Backend in Lese-Reihenfolge (Graph::
 *  chapters_sorted() wird in load_story serverseitig angewandt, siehe
 *  src-tauri/src/lib.rs) — kein eigenes Sortieren nötig.
 *
 *  Performance über ein ganzes Buch: jede Szene ist einzeln einklappbar
 *  (ManuscriptSceneCard rendert die Ausformulierung nur, wenn nicht
 *  eingeklappt) — der Startzustand hier ist "alles eingeklappt außer der
 *  zuletzt gelesenen Szene", damit das DOM unabhängig von der Buchlänge klein
 *  bleibt, statt beim Öffnen das ganze Buch voll zu rendern. */

import { useMemo, useRef, useState, type MutableRefObject, type UIEvent } from "react";
import type { Entity } from "../types";
import ManuscriptSceneCard from "./ManuscriptSceneCard";
import { resolveChapterScenes, buildManuscript } from "../lib/manuscriptChapter";
import { useImageResolver } from "../hooks/useImageResolver";

interface Props {
  entities: Entity[];
  bodies: Record<string, string>;
  storyPath: string;
  imagePoolPath: string;
  onReload: () => Promise<void>;
  onNavigateToEntity?: (view: string, id: string) => void;
  onOpenEditor?: (id: string) => void;
  // App.tsx-owned Refs, die den Unmount/Remount dieser Seite beim
  // Sicht-Wechsel überleben (siehe editorScrollRef-/chaptersCollapsedRef-
  // Muster in App.tsx) — hier EIN durchgehender Scroll-Wert statt einer
  // Kapitel-Map, weil das ganze Buch EIN Scroll-Bereich ist.
  expandedScenesRef: MutableRefObject<Set<string>>;
  scrollTopRef: MutableRefObject<number>;
}

export default function ManuscriptView({
  entities,
  bodies,
  storyPath,
  imagePoolPath,
  onReload,
  onNavigateToEntity,
  onOpenEditor,
  expandedScenesRef,
  scrollTopRef,
}: Props) {
  const chapters = useMemo(() => entities.filter((e) => e.type === "chapter"), [entities]);
  const allScenes = useMemo(() => entities.filter((e) => e.type === "scene"), [entities]);
  const allVersions = useMemo(() => entities.filter((e) => e.type === "scene-version"), [entities]);
  const allCharacters = useMemo(() => entities.filter((e) => e.type === "character"), [entities]);
  const charName = (slug?: string) =>
    slug ? allCharacters.find((c) => c.id === slug)?.title ?? slug : "";
  // Portrait-Thumbnail des Fokus-Charakters für den Chip (siehe
  // docs/ux-workflow-notes.md, "Bilder mehr nutzen") — Fallback bleibt der
  // Stern, siehe ManuscriptSceneCard.
  const { resolveThumb } = useImageResolver(storyPath, imagePoolPath);
  const focusAvatar = (slug?: string) =>
    slug ? resolveThumb(allCharacters.find((c) => c.id === slug)?.images?.[0]) : null;

  const chapterManuscripts = useMemo(
    () =>
      chapters.map((chapter) => ({
        chapter,
        manuscript: buildManuscript(resolveChapterScenes(chapter, allScenes), allVersions, bodies),
      })),
    [chapters, allScenes, allVersions, bodies]
  );

  const totalScenes = chapterManuscripts.reduce((sum, c) => sum + c.manuscript.length, 0);
  const totalWords = chapterManuscripts.reduce(
    (sum, c) => sum + c.manuscript.reduce((s, m) => s + m.words, 0),
    0
  );
  const firstSceneId = chapterManuscripts.find((c) => c.manuscript.length > 0)?.manuscript[0]?.scene.id;

  // "Aufgeklappt" statt (wie in ChaptersPage) "eingeklappt" geführt: ein
  // leeres Set bedeutet dadurch von selbst "alles eingeklappt" — genau der
  // gewünschte Startzustand für ein ganzes Buch, ohne einen separaten
  // "war das schon mal offen"-Merker für "frischer Session-Start vs. Nutzer
  // hat alles manuell zugeklappt" zu brauchen. Beim allerersten Mount (Ref
  // noch leer) wird firstSceneId direkt mit eingeseedet statt nur als
  // Render-Fallback behandelt — sonst würde das Aufklappen einer ZWEITEN
  // Szene die erste unerwartet wieder zuklappen lassen, sobald das Set
  // dadurch nicht mehr leer ist.
  const [expandedScenes, setExpandedScenesState] = useState<Set<string>>(() => {
    if (expandedScenesRef.current.size > 0) return new Set(expandedScenesRef.current);
    return firstSceneId ? new Set([firstSceneId]) : new Set();
  });
  function setExpandedScenes(next: Set<string>) {
    expandedScenesRef.current = next;
    setExpandedScenesState(next);
  }
  function toggleExpanded(sceneId: string) {
    const next = new Set(expandedScenes);
    if (next.has(sceneId)) next.delete(sceneId);
    else next.add(sceneId);
    setExpandedScenes(next);
  }

  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Scroll-Position beim Mount wiederherstellen — reiner DOM-Zugriff im
  // Ref-Callback statt useEffect, damit sie VOR dem ersten sichtbaren Frame
  // gesetzt ist (kein sichtbares Springen von oben an die richtige Stelle).
  function attachScrollRef(el: HTMLDivElement | null) {
    scrollRef.current = el;
    if (el) el.scrollTop = scrollTopRef.current;
  }
  function handleScroll(e: UIEvent<HTMLDivElement>) {
    scrollTopRef.current = e.currentTarget.scrollTop;
  }

  return (
    <div ref={attachScrollRef} onScroll={handleScroll} className="flex-1 overflow-auto">
      <div className="max-w-3xl mx-auto px-6 pb-6">
        <div className="pt-6 pb-4">
          <h1 className="text-sm font-semibold text-ink-secondary uppercase tracking-wide">
            Manuskript
          </h1>
          <p className="text-xs text-ink-faint mt-0.5">
            {chapters.length} Kapitel, {totalScenes} Szene{totalScenes === 1 ? "" : "n"}
            {totalWords > 0 ? `, ${totalWords} Wörter` : ""}
          </p>
        </div>

        {chapters.length === 0 ? (
          <p className="text-sm text-ink-faint">Noch keine Kapitel angelegt.</p>
        ) : (
          chapterManuscripts.map(({ chapter, manuscript }, chapterIndex) => (
            <div key={chapter.id} className="mb-8">
              <div className="sticky top-0 z-10 bg-surface-0/95 backdrop-blur-sm py-2 mb-3 border-b border-line flex items-center gap-2">
                <span className="text-[10px] text-ink-muted font-medium tabular-nums shrink-0 w-4 text-right">
                  {chapterIndex + 1}
                </span>
                <h2 className="text-sm font-semibold text-ink truncate">{chapter.title}</h2>
              </div>
              {manuscript.length === 0 ? (
                <p className="text-sm text-ink-faint italic">
                  Diesem Kapitel sind noch keine Szenen zugeordnet.
                </p>
              ) : (
                <div className="space-y-3">
                  {manuscript.map(({ scene: s, sceneVersions, selectedVersion, effectiveVersion }, index) => (
                    <ManuscriptSceneCard
                      key={s.id}
                      index={index}
                      scene={s}
                      sceneVersions={sceneVersions}
                      selectedVersion={selectedVersion}
                      effectiveVersion={effectiveVersion}
                      isCollapsed={!expandedScenes.has(s.id)}
                      onToggleCollapsed={() => toggleExpanded(s.id)}
                      focusName={s.focus ? charName(s.focus) : null}
                      focusAvatarSrc={focusAvatar(s.focus)}
                      rawBody={effectiveVersion ? bodies[`${s.id}::${effectiveVersion.id}`] ?? "" : ""}
                      storyPath={storyPath}
                      onReload={onReload}
                      onNavigateToEntity={onNavigateToEntity}
                      onOpenEditor={onOpenEditor}
                    />
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
