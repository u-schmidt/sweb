import { useTranslation } from "react-i18next";
/** ManuscriptSceneCard — eine Szene im Manuskript-Lesefluss. Ursprünglich
 *  Teil von ChaptersPage (siehe docs/devlog.md, "manuscript-first
 *  chapter view"), hierher ausgelagert, damit sowohl ChaptersPage (ein
 *  Kapitel nach dem anderen) als auch ManuscriptView (das ganze Buch als
 *  durchgehender Lesefluss) dieselbe Karte nutzen, statt das Klick-zum-
 *  Bearbeiten-Verhalten zweimal zu pflegen.
 *
 *  Die Ausformulierung ist direkt anklickbar editierbar (Stift-Symbol,
 *  CodeMirror-Box mit debounced Autosave) statt für jede Korrektur in den
 *  separaten EditorView zu wechseln. Nur der Stift ist Klick-Ziel (nicht der
 *  ganze Textblock) — sonst löst jeder Klick beim Lesen (Cursor setzen, Text
 *  markieren) versehentlich den Editier-Modus aus.
 *
 *  Reorder/Hinzufügen/Entfernen sind NICHT Teil dieser Karte (siehe
 *  ChaptersPage's Reihenfolge-Tab) — diese Karte ist nur Lesen +
 *  Ausformulierung editieren; Beats/Notizen bleiben im vollen EditorView
 *  (onOpenEditor), der dafür besser passt als eine Inline-Box im Lesefluss.
 *
 *  `readingMode` (siehe docs/devlog.md, "Manuskript-Seite
 *  nützlicher machen"): ManuscriptView nutzt dieselbe Karte für einen ganz
 *  anderen Zweck als ChaptersPage — durchgehend LESEN statt eine Szene
 *  verwalten. Die volle Kopfzeile (Versions-Label, Status-Pill,
 *  Auswahl-Warnung, Wortzahl, umrandete Box) ist für "ein Kapitel
 *  bearbeiten" richtig, aber Lärm für "ein ganzes Buch lesen". Statt zwei
 *  Komponenten zu pflegen, schaltet dieses eine Flag zwischen einer vollen
 *  Verwaltungs-Kopfzeile (Default, ChaptersPage unverändert) und einer
 *  schlanken Lese-Kopfzeile (Klappen/Fokus/Titel + sichtbarem Schreiben-Button)
 *  um — die eigentliche Editier-/Speicher-Logik bleibt in beiden
 *  Fällen exakt dieselbe.
 *
 *  `chapterActions` (nur readingMode, siehe docs/devlog.md,
 *  "Struktur-Werkzeuge im Lesefluss"): Drei-Punkte-Menü für die
 *  Struktur-Operationen, die beim Lesen auffallen ("das ist eigentlich zwei
 *  Kapitel", "die Szene gehört ins Nachbar-Kapitel") — nicht Teil der Karte
 *  selbst, sondern von ManuscriptView übergebene Callbacks, damit diese Karte
 *  nichts über Nachbar-Kapitel wissen muss. Ein `null`-Eintrag heißt "hier
 *  nicht anwendbar" (z.B. kein Vorgänger-Kapitel) → der Menüpunkt ist
 *  deaktiviert statt ausgeblendet, damit die Optionen immer an
 *  derselben Stelle im Menü stehen. */

import { useEffect, useState, useRef } from "react";
import { useEntityDraft } from "../hooks/useEntityDraft";
import DraftFeedback from "./shared/DraftFeedback";
import { BookOpen, ChevronDown, ChevronRight, Star, Edit3, Pencil, MoreHorizontal, Scissors, ArrowRight, ArrowLeft, Unlink } from "lucide-react";
import type { Entity } from "../types";
import CodeMirrorEditor from "./CodeMirrorEditor";
import { renderMarkdown } from "../lib/markdown";
import { statusStage } from "../lib/statusMeta";
import { extractProse, wordCount, editableSceneVersionParts } from "../lib/sceneVersion";



export default function ManuscriptSceneCard(props: Parameters<typeof BoundManuscriptSceneCard>[0]) {
  return <BoundManuscriptSceneCard key={JSON.stringify([props.storyPath, props.scene.id, props.effectiveVersion?.id])} {...props} />;
}

function BoundManuscriptSceneCard({
  index,
  scene: s,
  sceneVersions,
  selectedVersion,
  effectiveVersion,
  isCollapsed,
  onToggleCollapsed,
  focusName,
  rawBody,
  revision,
  storyPath,
  onReload,
  onNavigateToEntity,
  onOpenEditor,
  readingMode = false,
  chapterActions,
}: {
  index: number;
  scene: Entity;
  sceneVersions: Entity[];
  selectedVersion: Entity | null;
  effectiveVersion: Entity | null;
  isCollapsed: boolean;
  onToggleCollapsed: () => void;
  focusName: string | null;
  rawBody: string;
  revision: string | null;
  storyPath: string;
  onReload: () => Promise<void>;
  onNavigateToEntity?: (view: string, id: string) => void;
  onOpenEditor?: (id: string) => void;
  // Schlanke Kopfzeile fürs durchgehende Lesen statt der vollen
  // Verwaltungs-Kopfzeile (siehe Datei-Kommentar oben). Default false =
  // ChaptersPage unverändert.
  readingMode?: boolean;
  // Nur von ManuscriptView gesetzt (siehe Datei-Kommentar oben) — ChaptersPage
  // übergibt nichts, das Drei-Punkte-Menü erscheint dann gar nicht.
  chapterActions?: {
    splitAfter: (() => void) | null;
    splitBefore: (() => void) | null;
    moveToNextChapter: (() => void) | null;
    moveToPreviousChapter: (() => void) | null;
    removeFromChapter: (() => void) | null;
  };
}) {
  const { draft: sharedDraft, snapshot, editField } = useEntityDraft({ storyPath, entityKey: `${s.id}::${effectiveVersion?.id ?? ""}`, entity: effectiveVersion, body: rawBody, revision, onReload });
  const { t, i18n } = useTranslation();
  const stage = statusStage(effectiveVersion?.status);
  // `null` = Body folgt nicht der Beats/Ausformulierung-Konvention (siehe
  // splitSceneVersionBody) — dann bleibt es beim reinen Lesen + Verweis auf
  // den vollen Editor, statt einen Body zu erraten/zu verstümmeln.
  const parts = effectiveVersion ? editableSceneVersionParts(snapshot.body) : null;
  const canEditInline = !!parts;
  const staticProse = parts ? parts.prose : extractProse(snapshot.body);

  const [editing, setEditing] = useState(false);
  const draft = staticProse;

  // Drei-Punkte-Menü (nur readingMode, siehe Datei-Kommentar). Eigenes,
  // schlichtes Menü statt des generischen Dropdown.tsx, weil das eine
  // Werte-Auswahl ist (ein <select>-Ersatz) und hier feste Aktionen mit
  // eigenen Icons gebraucht werden — dasselbe Klick-außerhalb-schließt-Muster
  // wie dort.
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!menuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [menuOpen]);
  function runChapterAction(fn: (() => void) | null | undefined) {
    setMenuOpen(false);
    fn?.();
  }

  function handleChange(value: string) { editField("prose", value); }

  const words = wordCount(draft);

  const proseBody = !effectiveVersion ? (
    <p className="text-xs text-ink-faint italic">
      {t(sceneVersions.length === 0 ? "manuscriptCard.noVersions" : "manuscriptCard.noProse")}
    </p>
  ) : canEditInline ? (
    editing ? (
      <>
        <CodeMirrorEditor
          compact
          autoHeight
          value={draft}
          onChange={handleChange}
          autoFocus
          className="w-full text-sm"
        />
        <div className="flex items-center gap-2 mt-1.5">
          <button
            onClick={() => { void sharedDraft.flush(); setEditing(false); }}
            className="ml-auto text-[11px] text-ink-muted hover:text-ink-secondary"
          >
            {t("entryForm.done")}
          </button>
        </div>
      </>
    ) : (
      // Nur der Stift-Button ist der Klick-Ziel, nicht mehr der ganze
      // Textblock (siehe docs/devlog.md) — sonst löst
      // jeder Klick beim Lesen (Cursor setzen, Text markieren)
      // versehentlich den Editier-Modus aus, und der Tooltip auf dem
      // ganzen Block feuert schon beim bloßen Drüber-Hovern zum Lesen.
      <div className="group relative -mx-1.5 -my-1 px-1.5 py-1 rounded">
        <button
          onClick={() => setEditing(true)}
          title={t("markdownEditor.edit")}
          aria-label={t("manuscriptCard.editProse")}
          className="absolute top-0.5 right-0.5 text-ink-faint hover:text-ink-secondary opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded hover:bg-surface-2"
        >
          <Pencil size={11} />
        </button>
        {draft.trim() ? (
          <div className="text-sm text-ink-secondary leading-relaxed">{renderMarkdown(draft)}</div>
        ) : (
          <p className="text-xs text-ink-faint italic">
            {t("manuscriptCard.noProseEdit")}
          </p>
        )}
      </div>
    )
  ) : staticProse ? (
    <div className="text-sm text-ink-secondary leading-relaxed">{renderMarkdown(staticProse)}</div>
  ) : (
    <p className="text-xs text-ink-faint italic">{t("manuscriptCard.noProse")}</p>
  );

  if (readingMode) {
    return (
      // `scroll-mt-12`: Ausgleich für den sticky Kapitel-Header (siehe
      // ManuscriptView) beim Sprung hierher aus dem "Inhalt"-Tab der
      // Seitenleiste (scrollIntoView berücksichtigt scroll-margin-top) —
      // ohne das würde der Header die obersten ~40px der Zielszene verdecken.
      <div id={`ms-scene-${s.id}`} className="border-t border-line/40 pt-3 first:border-t-0 first:pt-0 scroll-mt-12">
        <div
          role="button"
          tabIndex={0}
          onClick={onToggleCollapsed}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
            e.preventDefault();
            onToggleCollapsed();
          }}
          title={t(isCollapsed ? "manuscriptCard.showProse" : "manuscriptCard.hideProse")}
          className="group/header flex items-center gap-2 text-xs text-ink-faint mb-2 cursor-pointer hover:text-ink-muted"
        >
          <span className="text-ink-faint p-0.5 -ml-0.5 rounded shrink-0">
            {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </span>
          {s.focus && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onNavigateToEntity?.("characters", s.focus!);
              }}
              title={t("writing.focus", { name: focusName })}
              className="inline-flex items-center gap-1 hover:text-ink-secondary shrink-0"
            >
              <Star size={10} className="text-amber-400" />
              {focusName}
            </button>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation();
              onNavigateToEntity?.("scenes", s.id);
            }}
            className="font-medium text-ink-muted hover:text-ink-secondary hover:underline truncate"
          >
            {s.title}
          </button>
          {(effectiveVersion || chapterActions) && (
            // Beide Icons in EINEM rechtsgeschobenen Container statt ml-auto
            // auf "welches auch immer zuletzt gerendert wird" zu setzen — sonst
            // rutscht die Gruppe je nachdem, ob effectiveVersion/chapterActions
            // gerade vorhanden sind, an unterschiedliche Stellen (sah bei
            // eingeklappten Szenen mit wechselnd langen Titeln inkonsistent
            // aus). So stehen beide Icons in jeder Zeile am selben rechten Rand.
            // onClick hier stoppt die Propagation fürs ganze Cluster (inkl.
            // Dropdown-Menü) auf einmal, statt an jedem der Menüpunkte
            // einzeln -- die Zeile selbst togglet jetzt Ein-/Ausklappen.
            <div
              onClick={(e) => e.stopPropagation()}
              className="ml-auto flex items-center gap-1 shrink-0">
              {effectiveVersion && (
                <button
                  onClick={() => onOpenEditor?.(`${s.id}::${effectiveVersion.id}`)}
                  title={t("manuscriptCard.writeSceneVersion", { title: s.title, version: effectiveVersion.label || effectiveVersion.id })}
                  aria-label={t("manuscriptCard.writeScene", { title: s.title })}
                  className="inline-flex items-center gap-1 text-ink-secondary hover:text-ink px-2 py-1 rounded border border-line hover:bg-surface-2 focus-visible:outline focus-visible:outline-2"
                >
                  <Edit3 size={12} /> {t("nav.editor")}
                </button>
              )}
              {chapterActions && (
                <div ref={menuRef} className="relative">
                  <button
                    onClick={() => setMenuOpen((v) => !v)}
                    title={t("manuscriptCard.editStructure")}
                    aria-label={t("manuscriptCard.editStructure")}
                    className="opacity-60 group-hover/header:opacity-100 focus-visible:opacity-100 transition-opacity text-ink-faint hover:text-ink-secondary p-0.5 rounded hover:bg-surface-2"
                  >
                    <MoreHorizontal size={12} />
                  </button>
                  {menuOpen && (
                    <div className="absolute right-0 top-full mt-1 z-20 w-56 border border-line-strong bg-surface-1 rounded-md shadow-xl py-1 text-xs">
                      <button
                        onClick={() => runChapterAction(chapterActions.splitAfter)}
                        disabled={!chapterActions.splitAfter}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-ink-secondary hover:bg-surface-2 disabled:opacity-30 disabled:hover:bg-transparent"
                      >
                        <Scissors size={12} className="shrink-0" /> {t("manuscriptCard.splitAfter")}
                      </button>
                      <button
                        onClick={() => runChapterAction(chapterActions.splitBefore)}
                        disabled={!chapterActions.splitBefore}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-ink-secondary hover:bg-surface-2 disabled:opacity-30 disabled:hover:bg-transparent"
                      >
                        <Scissors size={12} className="shrink-0" /> {t("manuscriptCard.splitBefore")}
                      </button>
                      <div className="my-1 border-t border-line/60" />
                      <button
                        onClick={() => runChapterAction(chapterActions.moveToPreviousChapter)}
                        disabled={!chapterActions.moveToPreviousChapter}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-ink-secondary hover:bg-surface-2 disabled:opacity-30 disabled:hover:bg-transparent"
                      >
                        <ArrowLeft size={12} className="shrink-0" /> {t("manuscriptCard.movePrev")}
                      </button>
                      <button
                        onClick={() => runChapterAction(chapterActions.moveToNextChapter)}
                        disabled={!chapterActions.moveToNextChapter}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-ink-secondary hover:bg-surface-2 disabled:opacity-30 disabled:hover:bg-transparent"
                      >
                        <ArrowRight size={12} className="shrink-0" /> {t("manuscriptCard.moveNext")}
                      </button>
                      <div className="my-1 border-t border-line/60" />
                      <button
                        onClick={() => runChapterAction(chapterActions.removeFromChapter)}
                        disabled={!chapterActions.removeFromChapter}
                        title={t("manuscriptCard.keepScene")}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-ink-secondary hover:bg-surface-2 disabled:opacity-30 disabled:hover:bg-transparent"
                      >
                        <Unlink size={12} className="shrink-0" /> {t("manuscriptCard.remove")}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        {!isCollapsed && <div className="pb-1">{proseBody}</div>}
        <DraftFeedback draft={sharedDraft} snapshot={snapshot} showSaved={editing && !isCollapsed} />
      </div>
    );
  }

  return (
    <div className="border border-line rounded-lg overflow-hidden">
      {/* Szenen-Kopfzeile: Ein-/Ausklappen + Reihenfolge + Titel + Version/Status.
          Ganze Zeile klickbar zum Ein-/Ausklappen (gleiches Muster wie das
          Timeline-Event-Card und ManuscriptView's readingMode-Kopfzeile) —
          einzelne Controls (Fokus-Chip, Titel, Editor-Icon) stoppen die
          Propagation, um ihr eigenes Verhalten zu behalten. */}
      <div
        role="button"
        tabIndex={0}
        onClick={onToggleCollapsed}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
          e.preventDefault();
          onToggleCollapsed();
        }}
        title={t(isCollapsed ? "manuscriptCard.showProse" : "manuscriptCard.hideProse")}
        className="flex items-center gap-2 px-3 py-2 bg-surface-1/60 flex-wrap cursor-pointer hover:bg-surface-2/60 transition-colors"
      >
        <span className="text-ink-muted p-0.5 rounded shrink-0">
          {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </span>
        <span className="text-xs text-ink-muted w-5 shrink-0 text-right">{index + 1}</span>
        <BookOpen size={13} className="text-sky-400 shrink-0" />
        {/* Fokus: aus wessen Perspektive wird die Szene erzählt. Fix an
            fester Position links (zwischen Icon und Titel), damit er in
            allen Zeilen an derselben Stelle steht und nicht durch
            unterschiedlich lange Titel flattern kann. Klick → Charakter. */}
        {s.focus && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onNavigateToEntity?.("characters", s.focus!);
            }}
            title={t("writing.focus", { name: focusName })}
            className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-full border border-line-strong bg-surface-1/60 text-ink-secondary hover:text-ink hover:border-ink-muted shrink-0"
          >
            <Star size={10} className="text-amber-400" />
            {focusName}
          </button>
        )}
        <button
          onClick={(e) => {
            e.stopPropagation();
            onNavigateToEntity?.("scenes", s.id);
          }}
          className="text-sm font-medium text-ink hover:underline truncate"
        >
          {s.title}
        </button>
        {effectiveVersion ? (
          <>
            <span className="text-xs text-ink-muted truncate">
              {effectiveVersion.label || effectiveVersion.id}
            </span>
            {/* Nur bei echter Mehrdeutigkeit warnen (2+ Versionen, keine
                markiert) — bei genau einer Version ist der Fallback keine
                Lücke, sondern die einzig mögliche Wahl. */}
            {sceneVersions.length > 1 && !selectedVersion && (
              <span
                className="text-[10px] text-amber-400 shrink-0"
                title={t("manuscriptCard.notSelectedHint")}
              >
                {t("manuscriptCard.notSelected")}
              </span>
            )}
            <span className="text-[10px] text-ink-faint shrink-0">{t("story.words", { count: words, formatted: words.toLocaleString(i18n.resolvedLanguage) })}</span>
          </>
        ) : (
          <span className="text-xs text-red-400 shrink-0">
            {t(sceneVersions.length === 0 ? "manuscriptSelection.noVersions" : "manuscriptCard.noSelection")}
          </span>
        )}
        {s.event && <span className="text-[10px] text-ink-muted shrink-0">{s.event}</span>}
        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
          {/* Status-Chip rechtsbündig — auffällig (amber-Pill), daher in der
              rechten Gruppe, wo er untereinander sauber ausgerichtet steht
              statt links zu flattern. */}
          {stage.key !== "" && (
            <span className={`text-[10px] px-1.5 py-0.5 rounded-full border shrink-0 ${stage.badgeClass}`}>
              {t(`status.${stage.key || "new"}`)}
            </span>
          )}
          {effectiveVersion && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onOpenEditor?.(`${s.id}::${effectiveVersion.id}`);
              }}
              title={t("manuscriptCard.writeSceneVersion", { title: s.title, version: effectiveVersion.label || effectiveVersion.id })}
              aria-label={t("manuscriptCard.writeScene", { title: s.title })}
              className="text-xs inline-flex items-center gap-1 text-ink-secondary hover:text-ink px-2 py-1 rounded border border-line hover:bg-surface-2"
            >
              <Edit3 size={13} /> {t("nav.editor")}
            </button>
          )}
        </div>
      </div>

      {/* Ausformulierung der effektiven Version — anklickbar editierbar. */}
      {!isCollapsed && <div className="px-4 py-3">{proseBody}</div>}
      <div className="px-4 pb-2"><DraftFeedback draft={sharedDraft} snapshot={snapshot} showSaved={editing && !isCollapsed} /></div>
    </div>
  );
}
