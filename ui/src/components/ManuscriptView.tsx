import { useTranslation } from "react-i18next";
/** ManuscriptView — das ganze Buch als EIN durchgehender Lesefluss (alle
 *  Kapitel, in Lese-Reihenfolge), statt Kapitel für Kapitel wie ChaptersPage.
 *  Additiv (siehe docs/devlog.md, "Chapter-page brain-dump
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
 *  bleibt, statt beim Öffnen das ganze Buch voll zu rendern.
 *
 *  Struktur-Werkzeuge im Lesefluss (siehe docs/devlog.md): beim
 *  Lesen fällt oft erst auf, dass eine Szene eigentlich ein eigenes Kapitel
 *  sein sollte, oder dass sie zum Nachbar-Kapitel gehört — dafür bräuchte man
 *  sonst ChaptersPage (Kapitel wechseln, Reihenfolge-Panel, Szene entfernen/
 *  hinzufügen). Die Aktionen im Drei-Punkte-Menü jeder Karte
 *  (ManuscriptSceneCard.chapterActions) erledigen das direkt hier:
 *  Kapitel-Split nutzt `create_chapter` (repointet die `after`-Kette
 *  automatisch, siehe writer::create_chapter) + EINE `update_entities_batch`
 *  für die verschobenen Szenen; "ins Nachbar-Kapitel verschieben" ist dieselbe
 *  Batch-Operation ohne neues Kapitel. Beide leiten die tatsächliche
 *  Szenen-Reihenfolge aus `manuscript` ab (= resolveChapterScenes), nicht aus
 *  `chapter.order` direkt — dadurch wird nebenbei jede vorher inkonsistente
 *  `scene.chapter`-ohne-`order`-Eintrag-Szene beim nächsten Schreiben
 *  bereinigt, statt den Fehlerzustand fortzuschreiben.
 *  "Aus Kapitel entfernen" löst beide Kapitelzuordnungen, lässt die Szene
 *  samt Text bestehen und bietet Rückgängig an (wie in WritingDesk).
 *
 *  "Inhalt"-Seitenleisten-Tab (siehe docs/devlog.md, TOC-Konzept):
 *  ein eingeklapptes Manuskript IST bereits ein Inhaltsverzeichnis (Kapitel +
 *  Szenentitel) — kein zweiter Baum mit eigener Datenhaltung nötig, nur
 *  dieselben `chapterManuscripts`-Daten in der Seitenleiste gespiegelt, mit
 *  Klick = zur Stelle scrollen (`scrollToChapter`/`scrollToScene`) statt zu
 *  navigieren. Umbenennen/Verschieben/Neu-Anlegen bleiben bewusst außen vor —
 *  die gibt es schon (ChaptersPage, das Drei-Punkte-Menü oben) und ein
 *  zweiter Ort dafür wäre nur eine zweite Bedienung fürs Gleiche.
 *
 *  "Wo bin ich"-Indikator: bei jedem Scroll-Tick wird direkt nachgemessen,
 *  welche Szene gerade in einem dünnen Band direkt unter dem sticky
 *  Kapitel-Header steht (siehe `updateCurrentPosition`) — diese Szene (+ ihr
 *  Kapitel) wird im "Inhalt"-Tab hervorgehoben. Ein IntersectionObserver mit
 *  mitgeführtem "sichtbar"-Set wäre die naheliegendere Wahl gewesen, geriet
 *  beim Testen aber in einen Zustand, in dem eine längst nicht mehr sichtbare
 *  Szene als "sichtbar" hängen blieb — direktes Nachmessen hat keinen
 *  mitgeführten Zustand, der veralten kann.
 *
 *  "Neue Szene hier"-Button im Kapitel-Header: derselbe Weg wie ScenesView/
 *  TimelinePage, dasselbe `CreateSceneModal` — nur direkt gefolgt von einer
 *  `update_entities_batch`, die die neue Szene ans Ende dieses Kapitels
 *  hängt (order + scene.chapter), statt das separat in ChaptersPage
 *  nachholen zu müssen (Szene anlegen → Kapitel wechseln → Reihenfolge-Panel
 *  → Szene hinzufügen war der ursprüngliche Umweg, den dieser Button
 *  einspart). */

import { useEffect, useMemo, useRef, useState, type MutableRefObject, type UIEvent } from "react";
import { invoke } from "../runtime/tauri";
import { List, Plus, X } from "lucide-react";
import type { Entity } from "../types";
import ManuscriptSceneCard from "./ManuscriptSceneCard";
import { CreateSceneModal } from "./ScenesView";
import { resolveChapterScenes, buildManuscript } from "../lib/manuscriptChapter";
import { manuscriptSelection } from "../lib/manuscriptSelection";
import { slugify } from "../lib/slugify";
import { usePublishSidePanelTabs, type SidePanelTab } from "../lib/sidePanel";
import { useSceneUnassignment } from "../hooks/useSceneUnassignment";
import { withBases } from "../lib/metadataSave";

interface Props {
  entities: Entity[];
  bodies: Record<string, string>;
  revisions: Record<string, string>;
  storyPath: string;
  storySlug: string;
  onReload: () => Promise<void>;
  onNavigateToEntity?: (view: string, id: string) => void;
  onOpenEditor?: (id: string) => void;
  // App.tsx-owned Refs, die den Unmount/Remount dieser Seite beim
  // Sicht-Wechsel überleben (siehe editorScrollRef-/chaptersCollapsedRef-
  // Muster in App.tsx) — hier EIN durchgehender Scroll-Wert statt einer
  // Kapitel-Map, weil das ganze Buch EIN Scroll-Bereich ist.
  // `null` = "noch nie angefasst" (seedet die erste Szene), ein leeres Set
  // = "Nutzer hat bewusst alles zugeklappt" (bleibt leer) — beides sah
  // vorher gleich aus (leeres Set), siehe der Bug-Fund weiter unten.
  expandedScenesRef: MutableRefObject<Set<string> | null>;
  scrollTopRef: MutableRefObject<number>;
}

export default function ManuscriptView({
  entities,
  bodies,
  revisions,
  storyPath,
  storySlug,
  onReload,
  onNavigateToEntity,
  onOpenEditor,
  expandedScenesRef,
  scrollTopRef,
}: Props) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const [actionBusy, setBusy] = useState(false);
  const unassignment = useSceneUnassignment(entities, storyPath, onReload);
  const busy = actionBusy || unassignment.busy;
  const [structureError, setStructureError] = useState<string | null>(null);
  // Welches Kapitel gerade "Neue Szene hier" geöffnet hat (null = Modal zu).
  const [createSceneChapterId, setCreateSceneChapterId] = useState<string | null>(null);

  const chapters = useMemo(() => entities.filter((e) => e.type === "chapter"), [entities]);
  const allScenes = useMemo(() => entities.filter((e) => e.type === "scene"), [entities]);
  const allEvents = useMemo(() => entities.filter((e) => e.type === "event"), [entities]);
  const allVersions = useMemo(() => entities.filter((e) => e.type === "scene-version"), [entities]);
  const allCharacters = useMemo(() => entities.filter((e) => e.type === "character"), [entities]);
  const charName = (slug?: string) =>
    slug ? allCharacters.find((c) => c.id === slug)?.title ?? slug : "";

  const chapterManuscripts = useMemo(
    () =>
      chapters.map((chapter) => ({
        chapter,
        manuscript: buildManuscript(resolveChapterScenes(chapter, allScenes), allVersions, bodies),
      })),
    [chapters, allScenes, allVersions, bodies]
  );

  // "Wo bin ich"-Indikator (siehe Datei-Kommentar unten bei currentSceneId):
  // gebraucht schon hier in handleScroll, deshalb vor den Scroll-Funktionen
  // deklariert. Als String statt als Array in den Effekt-Deps, damit ein
  // Reload, der nur Prosa-Text ändert (Autosave), den Observer nicht bei
  // jedem Tastendruck neu aufbaut — nur eine tatsächlich veränderte
  // Szenen-Reihenfolge/-Menge tut das.
  const sceneIdOrder = useMemo(
    () => chapterManuscripts.flatMap(({ manuscript }) => manuscript.map((m) => m.scene.id)),
    [chapterManuscripts]
  );
  const sceneIdOrderKey = sceneIdOrder.join(",");
  const [currentSceneId, setCurrentSceneId] = useState<string | null>(null);

  // Verschiebt eine Szene an den Anfang/das Ende eines Nachbar-Kapitels
  // ("ins nächste/vorherige Kapitel verschieben"). Kapitel-Kette (after)
  // bleibt unberührt, nur order + scene.chapter — eine einzige Batch-Schreibung
  // wie ChaptersPage.saveOrder, nur über zwei Kapitel statt eines.
  async function moveSceneToChapter(
    scene: Entity,
    fromChapter: Entity,
    fromOrderIds: string[],
    toChapter: Entity,
    toOrderIds: string[],
    position: "start" | "end"
  ) {
    unassignment.dismiss();
    setBusy(true);
    setStructureError(null);
    try {
      const fromOrder = fromOrderIds.filter((id) => id !== scene.id);
      const toOrder =
        position === "start" ? [scene.id, ...toOrderIds] : [...toOrderIds, scene.id];
      await invoke("update_entities_batch", {
        path: storyPath,
        updates: withBases([
          { entity: { ...fromChapter, order: fromOrder } },
          { entity: { ...toChapter, order: toOrder } },
          { entity: { ...scene, chapter: toChapter.id } },
        ], entities),
      });
      await onReload();
    } catch (e) {
      setStructureError(String(e));
    } finally {
      setBusy(false);
    }
  }

  // Teilt `chapter` an der Stelle `sceneIndex` (Index in `orderIds`, der
  // tatsächlichen Lese-Reihenfolge dieses Kapitels) in zwei Kapitel.
  // "after" = die angeklickte Szene bleibt im alten Kapitel, alles danach
  // wandert ins neue. "before" = die angeklickte Szene wandert mit allem
  // Danach ins neue Kapitel, davor bleibt im alten. Neues Kapitel wird direkt
  // hinter `chapter` in die after-Kette eingehängt (create_chapter repointet
  // einen bisherigen Nachfolger automatisch).
  async function splitChapter(
    chapter: Entity,
    orderIds: string[],
    sceneIndex: number,
    mode: "after" | "before"
  ) {
    const splitAt = mode === "after" ? sceneIndex + 1 : sceneIndex;
    const movingIds = orderIds.slice(splitAt);
    if (movingIds.length === 0) return;
    const remainingIds = orderIds.slice(0, splitAt);

    const existingIds = new Set(chapters.map((c) => c.id));
    const base = slugify(chapter.title) || chapter.id;
    let part = 2;
    let newId = `${base}-teil-${part}`;
    while (existingIds.has(newId)) {
      part += 1;
      newId = `${base}-teil-${part}`;
    }
    const newTitle = `${chapter.title} (Teil ${part})`;

    unassignment.dismiss();
    setBusy(true);
    setStructureError(null);
    try {
      await invoke("create_chapter", {
        path: storyPath,
        chapterId: newId,
        story: storySlug,
        title: newTitle,
        after: chapter.id,
      });
      try {
        const movingScenes = movingIds
          .map((id) => allScenes.find((s) => s.id === id))
          .filter((s): s is Entity => !!s);
        await invoke("update_entities_batch", {
          path: storyPath,
          updates: withBases([
            { entity: { type: "chapter", id: newId, title: newTitle, story: storySlug, after: chapter.id, order: movingIds, images: [] } },
            { entity: { ...chapter, order: remainingIds } },
            ...movingScenes.map((s) => ({ entity: { ...s, chapter: newId } })),
          ], entities),
        });
      } catch (e) {
        // Bestmögliches Aufräumen: das eben angelegte, jetzt verwaiste leere
        // Kapitel wieder entfernen statt es als Datenleiche stehen zu lassen.
        await invoke("delete_entity", { path: storyPath, id: newId }).catch(() => {});
        throw e;
      }
      await onReload();
    } catch (e) {
      setStructureError(String(e));
    } finally {
      setBusy(false);
    }
  }

  // "Neue Szene hier" im Kapitel-Header (siehe Datei-Kommentar): legt die
  // Szene über denselben `create_scene`-Weg wie ScenesView/TimelinePage an
  // (die dortige Timeline-Kette/Repointing läuft dabei unverändert mit) und
  // hängt sie danach in EINER Batch ans Ende dieses Kapitels — ohne das
  // müsste man wie bisher extra nach ChaptersPage wechseln, um die neue
  // Szene überhaupt einem Kapitel zuzuordnen.
  async function createSceneInChapter(chapterId: string, sceneId: string, title: string, after: string, event: string) {
    const entry = chapterManuscripts.find((c) => c.chapter.id === chapterId);
    if (!entry) return;
    unassignment.dismiss();
    setBusy(true);
    setStructureError(null);
    try {
      await invoke("create_scene", {
        path: storyPath,
        sceneId,
        story: storySlug,
        title,
        focus: "",
        location: "",
        characters: [],
        after,
        event,
      });
      const orderIds = entry.manuscript.map((m) => m.scene.id);
      await invoke("update_entities_batch", {
        path: storyPath,
        updates: withBases([
          { entity: { ...entry.chapter, order: [...orderIds, sceneId] } },
          {
            entity: {
              type: "scene",
              id: sceneId,
              title,
              story: storySlug,
              "timeline-after": after || undefined,
              event: event || undefined,
              characters: [],
              images: [],
              chapter: chapterId,
            },
          },
        ], entities),
      });
      setCreateSceneChapterId(null);
      await onReload();
    } catch (e) {
      setStructureError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const includedSceneIds = new Set(chapterManuscripts.flatMap(c => c.manuscript.map(m => m.scene.id)));
  const unassignedScenes = allScenes.filter(s => !includedSceneIds.has(s.id));
  const selectionIssues = allScenes.filter(s => includedSceneIds.has(s.id) && manuscriptSelection(s, allVersions).issue);
  const totalScenes = chapterManuscripts.reduce((sum, c) => sum + c.manuscript.length, 0);
  const totalWords = chapterManuscripts.reduce(
    (sum, c) => sum + c.manuscript.reduce((s, m) => s + m.words, 0),
    0
  );
  const firstSceneId = chapterManuscripts.find((c) => c.manuscript.length > 0)?.manuscript[0]?.scene.id;

  // "Aufgeklappt" statt (wie in ChaptersPage) "eingeklappt" geführt: ein
  // leeres Set bedeutet dadurch von selbst "alles eingeklappt" — genau der
  // gewünschte Startzustand für ein ganzes Buch. Ob das Set jemals angefasst
  // wurde, wird über `null` vs. ein (ggf. leeres) Set unterschieden, NICHT
  // über "ist das Set leer" — ein leeres Set ist ein vollkommen gültiger,
  // bewusst herbeigeführter Nutzerzustand (alles zugeklappt), nicht nur der
  // Startzustand. Frühere Version prüfte `size > 0`, was "noch nie
  // angefasst" und "Nutzer hat alles wieder zugeklappt" beide als leeres Set
  // sah und beim nächsten Öffnen fälschlich wieder die erste Szene
  // aufklappte — genau der Bug aus dem Live-Report. Beim allerersten Mount
  // (Ref noch `null`) wird firstSceneId direkt mit eingeseedet statt nur als
  // Render-Fallback behandelt — sonst würde das Aufklappen einer ZWEITEN
  // Szene die erste unerwartet wieder zuklappen lassen, sobald das Set
  // dadurch nicht mehr leer ist.
  const [expandedScenes, setExpandedScenesState] = useState<Set<string>>(() => {
    if (expandedScenesRef.current !== null) return new Set(expandedScenesRef.current);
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
  // "Wo bin ich"-Indikator: welche Szene steht gerade im dünnen
  // Erkennungsband direkt unter dem sticky Kapitel-Header. Direkt bei jedem
  // Scroll-Tick neu berechnet statt über einen langlebigen
  // IntersectionObserver mit selbst mitgeführtem "sichtbar"-Set — Letzteres
  // geriet beim Testen (Szene per Inline-Edit stark verlängert) in einen
  // Zustand, in dem eine längst nicht mehr sichtbare Szene als "sichtbar"
  // hängen blieb (ein frisch erzeugter Observer mit denselben Parametern
  // meldete an derselben Stelle sofort den korrekten Zustand — das
  // akkumulierte Set war also der Fehler, nicht die rootMargin-Rechnung).
  // Direktes Nachmessen bei jedem Scroll hat keinen mitgeführten Zustand, der
  // veralten kann; für die Szenenzahl eines Manuskripts ist das güngstig genug.
  function updateCurrentPosition(el: HTMLDivElement) {
    const bandTop = 40; // px unter Container-Oberkante, ~Höhe des sticky Headers
    const bandBottom = el.clientHeight * 0.15;
    const rootTop = el.getBoundingClientRect().top;
    let current: string | null = null;
    for (const id of sceneIdOrder) {
      const sceneEl = document.getElementById(`ms-scene-${id}`);
      if (!sceneEl) continue;
      const top = sceneEl.getBoundingClientRect().top - rootTop;
      const bottom = sceneEl.getBoundingClientRect().bottom - rootTop;
      if (bottom >= bandTop && top <= bandBottom) {
        current = id;
        break;
      }
    }
    // Sonderfall Buchende: sind die letzten Kapitel/Szenen kürzer als das
    // Erkennungsband braucht, erreicht keine Szene je das Band (man kann
    // nicht weiter scrollen, als es Inhalt gibt) — ohne diesen Fallback
    // bliebe eine frühere Szene "aktuell", obwohl man am Ende angekommen ist.
    // `scrollHeight > clientHeight` schützt den Fall "alles passt auf eine
    // Seite" (sonst ist scrollHeight - scrollTop - clientHeight auch bei
    // scrollTop 0 schon ~0 und würde fälschlich die letzte Szene markieren).
    if (el.scrollHeight > el.clientHeight && el.scrollHeight - el.scrollTop - el.clientHeight < 4) {
      current = sceneIdOrder[sceneIdOrder.length - 1] ?? current;
    }
    setCurrentSceneId(current);
  }
  function handleScroll(e: UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    scrollTopRef.current = el.scrollTop;
    updateCurrentPosition(el);
  }

  // "Inhalt"-Tab (siehe Datei-Kommentar): zu einem Kapitel/einer Szene
  // scrollen statt zu navigieren — beide bleiben in ManuscriptView.
  function scrollToChapter(chapterId: string) {
    document.getElementById(`ms-chapter-${chapterId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function scrollToScene(sceneId: string) {
    // Erst aufklappen (falls eingeklappt) und NACH dem Re-Render scrollen
    // (requestAnimationFrame wartet auf den nächsten gemalten Frame) — sonst
    // würde zu einer Position gescrollt, an der die Szene noch ihre alte
    // (eingeklappte) Höhe hat, und der Sprung landet daneben.
    if (!expandedScenes.has(sceneId)) {
      const next = new Set(expandedScenes);
      next.add(sceneId);
      setExpandedScenes(next);
    }
    requestAnimationFrame(() => {
      document.getElementById(`ms-scene-${sceneId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  // Initiale Positionsbestimmung: `handleScroll` (oben) berechnet bei jedem
  // Scroll-Tick neu, feuert also nicht von selbst beim Mount oder wenn sich
  // die Szenenliste ändert (Split/Verschieben), ohne dass tatsächlich
  // gescrollt wurde — hier einmal nachholen, sonst zeigt das "Inhalt"-Tab
  // bis zum ersten Scrollen gar keine Hervorhebung.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    updateCurrentPosition(root);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneIdOrderKey]);

  const tocTab: SidePanelTab = {
    id: "toc",
    label: t("manuscript.toc"),
    icon: List,
    render: () => (
      <div className="flex-1 min-h-0 overflow-auto p-2.5 space-y-3">
        {chapterManuscripts.map(({ chapter, manuscript }, chapterIndex) => {
          const isCurrentChapter = manuscript.some((m) => m.scene.id === currentSceneId);
          return (
            <div key={chapter.id}>
              <button
                onClick={() => scrollToChapter(chapter.id)}
                className={`w-full flex items-center gap-1.5 text-left text-xs font-semibold hover:text-ink ${
                  isCurrentChapter ? "text-ink" : "text-ink-secondary"
                }`}
              >
                <span className="text-[10px] text-ink-muted tabular-nums shrink-0 w-4 text-right">
                  {chapterIndex + 1}
                </span>
                <span className="truncate">{chapter.title}</span>
              </button>
              {manuscript.length > 0 && (
                <div className="mt-1 ml-[1.375rem] space-y-0.5">
                  {manuscript.map(({ scene }) => {
                    const isCurrent = scene.id === currentSceneId;
                    return (
                      <button
                        key={scene.id}
                        onClick={() => scrollToScene(scene.id)}
                        className={`w-full block text-left text-xs truncate py-0.5 px-1 -mx-1 rounded ${
                          isCurrent
                            ? "bg-surface-2 text-ink"
                            : "text-ink-faint hover:bg-surface-2 hover:text-ink-secondary"
                        }`}
                      >
                        {scene.title}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    ),
  };
  usePublishSidePanelTabs("manuscript-view", chapters.length > 0 ? [tocTab] : []);

  return (
    // `h-full`, nicht `flex-1`: der Elternknoten (App.tsx-Content-Wrapper) ist
    // selbst kein Flex-Container, `flex-1` hätte hier also gar keine Wirkung
    // gehabt — das Ergebnis war ein Div, das nie eigenständig scrollt, sondern
    // sich einfach auf Inhaltshöhe aufbläht und den App-Wrapper darüber
    // scrollen lässt (gefunden beim Testen von scrollToScene/scrollToChapter:
    // die tatsächlich scrollende Box war nicht diese hier). `h-full` +
    // `overflow-auto` (wie ChaptersPage.tsx's Root-Div) macht diese Box selbst
    // zur scrollenden Box, wie `scrollTopRef`/`attachScrollRef` es voraussetzen.
    <div ref={attachScrollRef} onScroll={handleScroll} className="h-full overflow-auto">
      <div className="max-w-3xl mx-auto px-6 pb-6">
        <div className="pt-6 pb-4">
          <h1 className="text-sm font-semibold text-ink-secondary uppercase tracking-wide">
            {t("nav.manuscript")}
          </h1>
          <p className="text-xs text-ink-faint mt-0.5">
            {new Intl.ListFormat(locale).format([
              t("manuscript.chapterCount", { count: chapters.length, formatted: chapters.length.toLocaleString(locale) }),
              t("writing.sceneCount", { count: totalScenes, formatted: totalScenes.toLocaleString(locale) }),
              ...(totalWords > 0 ? [t("story.words", { count: totalWords, formatted: totalWords.toLocaleString(locale) })] : []),
            ])}
          </p>
          <p className="text-sm text-ink-muted mt-2">{t("manuscript.intro")}</p>
          {unassignment.pendingUndo && (
            <div role="status" className="mt-3 text-xs text-ink-secondary">
              <button onClick={unassignment.dismiss} title={t("writing.dismiss")} aria-label={t("writing.dismiss")} className="float-right ml-2 p-0.5 rounded text-ink-faint hover:text-ink-secondary"><X size={11} /></button>
              {t("writing.unassigned", { title: unassignment.pendingUndo.title })}
              <button onClick={() => { if (!busy) void unassignment.undoRemoval(); }} disabled={busy} className="ml-2 underline underline-offset-2 disabled:opacity-30">{t("writing.undo")}</button>
            </div>
          )}
          {unassignment.error && <p role="alert" className="mt-2 text-xs text-red-400">{unassignment.error}</p>}
          {(selectionIssues.length > 0 || unassignedScenes.length > 0) && (
            <details className="mt-3 rounded border border-line p-3 text-sm">
              <summary className="cursor-pointer text-amber-400">{t("manuscript.review", { versions: t("manuscript.openSelections", { count: selectionIssues.length }), unassigned: t("manuscript.outside", { count: unassignedScenes.length }) })}</summary>
              <p className="text-xs text-ink-muted mt-2">{t("manuscript.reviewHelp")}</p>
              {selectionIssues.map(s => <div key={`version-${s.id}`} className="mt-2 text-xs"><button onClick={() => onNavigateToEntity?.("scenes", s.id)} className="text-ink-secondary underline underline-offset-2">{s.title}</button><span className="text-amber-400"> — {t(`manuscriptSelection.${manuscriptSelection(s, allVersions).reason}`)}</span></div>)}
              {unassignedScenes.map(s => <div key={`chapter-${s.id}`} className="mt-2 text-xs"><button onClick={() => onNavigateToEntity?.("scenes", s.id)} className="text-ink-secondary underline underline-offset-2">{s.title}</button><span className="text-ink-muted"> — {t("manuscript.missingChapter")}</span></div>)}
              {unassignedScenes.length > 0 && chapters.length > 0 && <button onClick={() => onNavigateToEntity?.("chapters", chapters[0]?.id ?? "")} className="mt-3 text-xs text-ink-secondary underline underline-offset-2">{t("manuscript.editChapters")}</button>}
            </details>
          )}
          {structureError && <p className="text-xs text-red-400 mt-1.5">{structureError}</p>}
        </div>

        {chapters.length === 0 ? (
          <p className="text-sm text-ink-faint">{t("manuscript.empty")}</p>
        ) : (
          chapterManuscripts.map(({ chapter, manuscript }, chapterIndex) => {
            const orderIds = manuscript.map((m) => m.scene.id);
            const prevEntry = chapterIndex > 0 ? chapterManuscripts[chapterIndex - 1] : null;
            const nextEntry =
              chapterIndex < chapterManuscripts.length - 1 ? chapterManuscripts[chapterIndex + 1] : null;
            return (
            <div key={chapter.id} id={`ms-chapter-${chapter.id}`} className="mb-8">
              <div className="group/chapter sticky top-0 z-10 bg-surface-0/95 backdrop-blur-sm py-2 mb-3 border-b border-line flex items-center gap-2">
                <span className="text-[10px] text-ink-muted font-medium tabular-nums shrink-0 w-4 text-right">
                  {chapterIndex + 1}
                </span>
                <button
                  onClick={() => onNavigateToEntity?.("chapters", chapter.id)}
                  className="text-sm font-semibold text-ink hover:underline truncate text-left"
                >
                  {chapter.title}
                </button>
                <button
                  onClick={() => setCreateSceneChapterId(chapter.id)}
                  title={t("manuscript.addScene")}
                  aria-label={t("manuscript.addScene")}
                  className="ml-auto opacity-0 group-hover/chapter:opacity-100 transition-opacity text-ink-faint hover:text-ink-secondary p-0.5 rounded hover:bg-surface-2 shrink-0"
                >
                  <Plus size={13} />
                </button>
              </div>
              {manuscript.length === 0 ? (
                <p className="text-sm text-ink-faint italic">
                  {t("manuscript.noScenes")}
                </p>
              ) : (
                // Kein eigenes space-y hier — die Karte im readingMode
                // bringt ihren Abstand/Trenner (border-t + pt-3) selbst mit,
                // ein zusätzliches space-y würde sich damit aufaddieren.
                <div>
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
                      revision={effectiveVersion ? revisions[`${s.id}::${effectiveVersion.id}`] ?? null : null}
                      rawBody={effectiveVersion ? bodies[`${s.id}::${effectiveVersion.id}`] ?? "" : ""}
                      storyPath={storyPath}
                      onReload={onReload}
                      onNavigateToEntity={onNavigateToEntity}
                      onOpenEditor={onOpenEditor}
                      readingMode
                      chapterActions={{
                        removeFromChapter: !busy ? () => { void unassignment.removeScene(s.id, chapter.id); } : null,
                        splitAfter:
                          !busy && index < orderIds.length - 1
                            ? () => splitChapter(chapter, orderIds, index, "after")
                            : null,
                        splitBefore:
                          !busy && index > 0
                            ? () => splitChapter(chapter, orderIds, index, "before")
                            : null,
                        moveToPreviousChapter:
                          !busy && prevEntry
                            ? () =>
                                moveSceneToChapter(
                                  s,
                                  chapter,
                                  orderIds,
                                  prevEntry.chapter,
                                  prevEntry.manuscript.map((m) => m.scene.id),
                                  "end"
                                )
                            : null,
                        moveToNextChapter:
                          !busy && nextEntry
                            ? () =>
                                moveSceneToChapter(
                                  s,
                                  chapter,
                                  orderIds,
                                  nextEntry.chapter,
                                  nextEntry.manuscript.map((m) => m.scene.id),
                                  "start"
                                )
                            : null,
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
            );
          })
        )}
      </div>

      {createSceneChapterId && (
        <CreateSceneModal
          onCancel={() => setCreateSceneChapterId(null)}
          onCreate={(sceneId, title, after, event) =>
            createSceneInChapter(createSceneChapterId, sceneId, title, after, event)
          }
          existingIds={allScenes.map((s) => s.id)}
          events={allEvents}
          scenes={allScenes}
        />
      )}
    </div>
  );
}
