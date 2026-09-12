/** ChaptersPage — Master-Detail: Kapitel-Liste links, Detail + Szenen rechts.
 *  Editierfunktion (2 Ebenen): Inline-Edit der kurzen Metadaten (Titel)
 *  + "Open in Editor" für den langen Markdown-Body. CRUD-Zustand kommt aus
 *  useEntityCrud (geteilt mit CharactersPage/LocationsPage/ConceptsPage).
 *  Die geordnete Szenen-Liste (order) bleibt Chapter-
 *  spezifisch: sie berührt mehrere Entitäten pro Änderung (Chapter.order +
 *  scene.chapter) und passt nicht in die generische Einzel-Entity-CRUD. */

import { useEffect, useMemo, useRef, useState, type MutableRefObject, type UIEvent } from "react";
import { invoke } from "../runtime/tauri";
import { BookOpen, ChevronUp, ChevronDown, ChevronsUp, ChevronsDown, ChevronRight, X, Star, AlertTriangle, Edit3, ListOrdered, Pencil, Eye, StickyNote } from "lucide-react";
import type { Entity, TimelineItem } from "../types";
import ImagesSection from "./ImagesSection";
import Dropdown from "./Dropdown";
import CodeMirrorEditor from "./CodeMirrorEditor";
import InlineField from "./shared/InlineField";
import EntityListColumn from "./shared/EntityListColumn";
import EntityDetailHeader from "./shared/EntityDetailHeader";
import EntityPickerField from "./shared/EntityPickerField";
import { flattenTimeline } from "../lib/characterPath";
import { useEntityCrud } from "../hooks/useEntityCrud";
import { renderMarkdown } from "../lib/markdown";
import { statusStage } from "../lib/statusMeta";
import { extractProse, wordCount, splitSceneVersionBody, joinSceneVersionBody } from "../lib/sceneVersion";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { usePublishSidePanelTabs, type SidePanelTab } from "../lib/sidePanel";

interface Props {
  entities: Entity[];
  bodies: Record<string, string>;
  storyPath: string;
  storySlug: string;
  imagePoolPath: string;
  onPickImagePool: () => Promise<void>;
  onImagePoolLoading: (msg: string | null) => void;
  onReload: () => Promise<void>;
  onFocusChange?: (id: string | null) => void;
  onNavigateToEntity?: (view: string, id: string) => void;
  onOpenEditor?: (id: string) => void;
  initialSelectedId?: string | null;
  // Von App.tsx gehaltene Refs, die den Unmount/Remount dieser Seite beim
  // Sicht-Wechsel überleben (siehe editorScrollRef-Muster in App.tsx) — lösen
  // Problem C #9 (Collapse-Zustand geht beim Sicht-Wechsel verloren) und #10
  // (Scroll-Position im Manuskript nicht gemerkt), siehe
  // docs/ux-workflow-notes.md.
  scrollPositionsRef?: MutableRefObject<Record<string, number>>;
  collapsedScenesRef?: MutableRefObject<Set<string>>;
}

export default function ChaptersPage({ entities, bodies, storyPath, storySlug, imagePoolPath, onPickImagePool, onImagePoolLoading, onReload, onFocusChange, onNavigateToEntity, onOpenEditor, initialSelectedId, scrollPositionsRef, collapsedScenesRef }: Props) {
  const {
    items: chapters,
    selected,
    selectedId,
    select,
    body,
    editing,
    startEditing,
    finishEditing,
    drafts,
    setDrafts,
    createOpen,
    setCreateOpen,
    error,
    setError,
    saving,
    setSaving,
    confirmDelete,
    setConfirmDelete,
    saveBody,
    saveImages,
    deleteSelected,
  } = useEntityCrud({
    entities,
    entityType: "chapter",
    bodies,
    storyPath,
    onReload,
    onFocusChange,
    initialSelectedId,
    buildDrafts: (e) => ({ title: e.title, status: e.status ?? "", after: e.after ?? "" }),
    applyDrafts: (e, d) => ({ ...e, title: d.title ?? e.title, status: d.status ?? e.status ?? "", after: d.after ?? e.after ?? "" }),
  });

  // Welche Szenen im Manuskript eingeklappt sind (nur die Ausformulierung
  // wird versteckt, die Kopfzeile mit Version/Status/Wortzahl bleibt sichtbar).
  // Seedet aus `collapsedScenesRef` (App.tsx, überlebt Unmount/Remount beim
  // Sicht-Wechsel) und schreibt bei jeder Änderung zurück — Szenen-IDs sind
  // global eindeutig (eine Szene gehört zu höchstens einem Kapitel), ein
  // flaches Set reicht also ohne Kapitel-Schlüsselung.
  const [collapsedScenes, setCollapsedScenesState] = useState<Set<string>>(
    () => new Set(collapsedScenesRef?.current ?? [])
  );
  function setCollapsedScenes(next: Set<string>) {
    if (collapsedScenesRef) collapsedScenesRef.current = next;
    setCollapsedScenesState(next);
  }
  function toggleCollapsed(sceneId: string) {
    const next = new Set(collapsedScenes);
    if (next.has(sceneId)) next.delete(sceneId);
    else next.add(sceneId);
    setCollapsedScenes(next);
  }
  // "Alle einklappen/ausklappen" darf nur die Szenen des GERADE gezeigten
  // Kapitels betreffen — `collapsedScenes` ist absichtlich ein einziges,
  // kapitelübergreifendes Set (siehe oben), ein voller Ersatz (`new Set(...)`
  // statt Hinzufügen/Entfernen) hätte sonst beim Klick in Kapitel B still
  // das für Kapitel A gemerkte Eingeklappt/Ausgeklappt-Ergebnis mit
  // gelöscht — genau der Bug, der als "Zustand geht beim Kapitel-Wechsel
  // verloren" gemeldet wurde.
  function collapseAll(sceneIds: string[]) {
    const next = new Set(collapsedScenes);
    sceneIds.forEach((id) => next.add(id));
    setCollapsedScenes(next);
  }
  function expandAll(sceneIds: string[]) {
    const next = new Set(collapsedScenes);
    sceneIds.forEach((id) => next.delete(id));
    setCollapsedScenes(next);
  }

  // Scroll-Position der rechten Spalte, je Kapitel gemerkt (in
  // `scrollPositionsRef`, App.tsx — überlebt Unmount/Remount beim
  // Sicht-Wechsel). Beim Kapitel-Wechsel INNERHALB dieser Seite bleibt die
  // Komponente gemountet, daher hier aktiv restaurieren statt nur beim Mount.
  const detailScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = detailScrollRef.current;
    if (!el) return;
    el.scrollTop = selectedId ? scrollPositionsRef?.current[selectedId] ?? 0 : 0;
  }, [selectedId, scrollPositionsRef]);
  function handleDetailScroll(e: UIEvent<HTMLDivElement>) {
    if (selectedId && scrollPositionsRef) {
      scrollPositionsRef.current[selectedId] = e.currentTarget.scrollTop;
    }
  }

  // Alle Szenen der Story (für das Hinzufügen-Dropdown).
  const allScenes = entities.filter((e) => e.type === "scene");
  // Charaktere der Story — für die Auflösung des Fokus (Slug → Titel).
  const allCharacters = entities.filter((e) => e.type === "character");
  // Löst einen Character-Slug in dessen Titel auf (Fallback: der Slug selbst).
  const charName = (slug?: string) =>
    slug ? (allCharacters.find((c) => c.id === slug)?.title ?? slug) : "";

  // Die Szenen dieses Kapitels in der Reihenfolge aus `order` (Wahrheit).
  // Szenen, die per scene.chapter zugeordnet sind, aber nicht in order stehen,
  // werden ans Ende angehängt (Konsistenz-Fallback).
  const scenes = selected
    ? (() => {
        const ordered = (selected.order ?? [])
          .map((id) => allScenes.find((s) => s.id === id))
          .filter((s): s is Entity => !!s);
        const orderedIds = new Set(ordered.map((s) => s.id));
        const extra = allScenes.filter(
          (s) => s.chapter === selected.id && !orderedIds.has(s.id)
        );
        return [...ordered, ...extra];
      })()
    : [];

  // Szenen, die noch keinem Kapitel zugeordnet sind (fürs Hinzufügen).
  // Wichtig: NICHT `|| s.chapter === selected?.id` — jede Szene mit
  // `chapter === selected.id` landet über den `extra`-Fallback oben ohnehin
  // schon in `scenes`, würde hier also fälschlich nochmal als "hinzufügbar"
  // auftauchen, obwohl sie bereits im Kapitel ist.
  const unassignedScenes = allScenes.filter((s) => !s.chapter);

  // Chronologische Sortierung + Fokus/Status als Zeilen-Untertitel für die
  // "Szene hinzufügen"-Auswahl (siehe docs/ux-workflow-notes.md, Scene-
  // Picker-Verbesserung): der Titel allein sagt oft nicht, welche Szene das
  // ist — "wer/wann" hilft mehr als Suche nach einem Namen, den man gerade
  // nicht weiß. Reihenfolge kommt aus `full_timeline` (dieselbe Quelle wie
  // ScenesView/TimelinePage, keine zweite Sortierlogik). `entities` steht
  // bewusst in der Abhängigkeitsliste, obwohl der Effekt selbst nichts
  // daraus liest — reines "Story neu geladen"-Signal (siehe ScenesView).
  const [timeline, setTimeline] = useState<TimelineItem[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    invoke<TimelineItem[]>("full_timeline", { path: storyPath })
      .then((items) => {
        if (!cancelled) setTimeline(items);
      })
      .catch(() => {
        if (!cancelled) setTimeline(null);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storyPath, entities]);

  const chronoIndex = useMemo(() => {
    const map = new Map<string, number>();
    (timeline ? flattenTimeline(timeline) : []).forEach((id, i) => map.set(id, i));
    return map;
  }, [timeline]);

  const addSceneOptions = useMemo(() => {
    return [...unassignedScenes]
      .sort((a, b) => {
        const ia = chronoIndex.get(a.id) ?? Number.MAX_SAFE_INTEGER;
        const ib = chronoIndex.get(b.id) ?? Number.MAX_SAFE_INTEGER;
        return ia - ib;
      })
      .map((s) => {
        const focus = s.focus ? charName(s.focus) : "";
        const stage = statusStage(s.status);
        return {
          id: s.id,
          title: s.title || s.id,
          // Status als reiner Farbpunkt vor dem Titel (siehe EntityPickerField)
          // statt als Text im Untertitel — Status-Label wäre hier redundant,
          // die Farbe allein reicht (gleiche Sprache wie der Status-Punkt in
          // den Listen-Zeilen andernorts).
          titleDotClass: stage.key !== "" ? stage.dotClass : undefined,
          subtitle: focus ? (
            <span className="inline-flex items-center gap-1">
              <Star size={9} className="text-amber-400 shrink-0" />
              {focus}
            </span>
          ) : undefined,
        };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unassignedScenes, chronoIndex]);

  // Das Manuskript: für jede Szene die effektive Version (die ausgewählte,
  // sonst die erste vorhandene als Fallback — damit das Kapitel trotzdem
  // durchgängig lesbar bleibt) + deren Ausformulierung + Wortzahl. Einmal
  // vorberechnet statt inline im Render, weil Gesamtwortzahl und die
  // "fehlt Auswahl"-Warnung dieselben Daten brauchen.
  const allVersions = entities.filter((e) => e.type === "scene-version");
  const manuscript = scenes.map((s) => {
    const sceneVersions = allVersions.filter((v) => v.scene === s.id);
    const selectedVersion = sceneVersions.find((v) => v.id === s["selected-version"]) ?? null;
    const effectiveVersion = selectedVersion ?? sceneVersions[0] ?? null;
    const prose = effectiveVersion ? extractProse(bodies[`${s.id}::${effectiveVersion.id}`] ?? "") : "";
    return { scene: s, sceneVersions, selectedVersion, effectiveVersion, prose, words: wordCount(prose) };
  });
  const totalWords = manuscript.reduce((sum, m) => sum + m.words, 0);
  // Nur bei echter Mehrdeutigkeit warnen (2+ Versionen, keine markiert) — bei
  // genau einer Version ist der Fallback (sceneVersions[0]) keine Lücke,
  // sondern die einzig mögliche Wahl (siehe ScenesView, dort entfällt die
  // Auswahl-UI aus demselben Grund für den Regelfall).
  const missingSelectionCount = manuscript.filter((m) => m.sceneVersions.length > 1 && !m.selectedVersion).length;

  // Schreibt die neue order-Liste ins Chapter UND hält scene.chapter synchron.
  // `order` ist die Wahrheit; scene.chapter wird als Cache mitgezogen, damit
  // andere Sichten (z.B. CharactersPage) die Zugehörigkeit weiter anzeigen.
  // Alles in EINER Batch (update_entities_batch): schlägt einer der Schreib-
  // vorgänge mittendrin fehl, rollt das Backend die ganze Charge zurück —
  // sonst könnte Chapter.order aktualisiert sein, aber nur ein Teil der
  // Szenen (halb-synchronisierter Zustand).
  async function saveOrder(newOrder: string[]) {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      const newSet = new Set(newOrder);
      // Szenen in der neuen Liste, die noch nicht auf dieses Kapitel zeigen.
      const toAssign = allScenes.filter((s) => newSet.has(s.id) && s.chapter !== selected.id);
      // Szenen, die vorher hier waren, aber rausgeflogen sind.
      const toUnassign = allScenes.filter(
        (s) => s.chapter === selected.id && !newSet.has(s.id)
      );

      const updates = [
        { entity: { ...selected, order: newOrder }, body: bodies[selected.id] ?? "" },
        ...toAssign.map((s) => ({ entity: { ...s, chapter: selected.id }, body: bodies[s.id] ?? "" })),
        ...toUnassign.map((s) => ({ entity: { ...s, chapter: undefined }, body: bodies[s.id] ?? "" })),
      ];
      await invoke("update_entities_batch", { path: storyPath, updates });
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  // Fügt eine Szene ans Ende der Reihenfolge hinzu.
  async function addScene(sceneId: string) {
    if (!selected || !sceneId) return;
    const current = selected.order ?? [];
    if (current.includes(sceneId)) return;
    await saveOrder([...current, sceneId]);
  }

  // Entfernt eine Szene aus dem Kapitel (aus order + scene.chapter).
  async function removeScene(sceneId: string) {
    if (!selected) return;
    const current = selected.order ?? [];
    await saveOrder(current.filter((id) => id !== sceneId));
  }

  // Verschiebt eine Szene um eine Position nach oben/unten.
  async function moveScene(index: number, dir: -1 | 1) {
    if (!selected) return;
    const current = [...(selected.order ?? [])];
    const target = index + dir;
    if (target < 0 || target >= current.length) return;
    [current[index], current[target]] = [current[target], current[index]];
    await saveOrder(current);
  }

  // Reihenfolge/Hinzufügen/Entfernen wandert in den globalen SidePanel (siehe
  // lib/sidePanel.ts, gleiches Muster wie CharactersPage) — die Hauptfläche
  // bleibt dadurch ein reiner, durchgängiger Lesefluss statt Manuskript +
  // Verwaltungs-Chrome in derselben Spalte zu mischen (siehe
  // docs/ux-workflow-notes.md, "manuscript-first chapter view").
  const sidePanelTabs: SidePanelTab[] = selected
    ? [
        {
          id: "order",
          label: "Reihenfolge",
          icon: ListOrdered,
          render: () => (
            <div className="flex-1 min-h-0 flex flex-col">
              <div className="p-2.5 border-b border-line shrink-0">
                <EntityPickerField
                  value=""
                  options={addSceneOptions}
                  editing
                  placeholder="Szene hinzufügen…"
                  onChange={(id) => addScene(id)}
                  showClearOption={false}
                />
              </div>
              <div className="flex-1 min-h-0 overflow-auto p-2.5 space-y-1.5">
                {scenes.length === 0 ? (
                  <p className="text-xs text-ink-faint">
                    Noch keine Szenen zugeordnet.
                  </p>
                ) : (
                  scenes.map((s, index) => (
                    <div
                      key={s.id}
                      className="flex items-center gap-1.5 border border-line rounded-md px-2 py-1.5"
                    >
                      <span className="text-[10px] text-ink-muted w-4 text-right shrink-0">
                        {index + 1}
                      </span>
                      <span className="text-xs text-ink truncate flex-1">{s.title}</span>
                      <button
                        onClick={() => moveScene(index, -1)}
                        disabled={index === 0 || saving}
                        title="Nach oben"
                        className="text-ink-muted hover:text-ink disabled:opacity-30 p-1 rounded hover:bg-surface-2 shrink-0"
                      >
                        <ChevronUp size={13} />
                      </button>
                      <button
                        onClick={() => moveScene(index, 1)}
                        disabled={index === scenes.length - 1 || saving}
                        title="Nach unten"
                        className="text-ink-muted hover:text-ink disabled:opacity-30 p-1 rounded hover:bg-surface-2 shrink-0"
                      >
                        <ChevronDown size={13} />
                      </button>
                      <button
                        onClick={() => removeScene(s.id)}
                        disabled={saving}
                        title="Aus Kapitel entfernen"
                        className="text-ink-muted hover:text-red-400 disabled:opacity-30 p-1 rounded hover:bg-surface-2 shrink-0"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          ),
        },
        {
          id: "notes",
          label: "Notizen",
          icon: StickyNote,
          render: () => (
            <ChapterNotesCard chapterId={selected.id} body={body} onSave={saveBody} />
          ),
        },
      ]
    : [];
  usePublishSidePanelTabs("chapters-page", sidePanelTabs);

  return (
    <div className="flex h-full">
      <EntityListColumn
        icon={<BookOpen size={14} className="text-ink-muted" />}
        label="Kapitel"
        items={chapters}
        selectedId={selectedId}
        onSelect={select}
        onCreate={() => setCreateOpen(true)}
        createTitle="Neues Kapitel"
        emptyText="Noch keine Kapitel."
        renderSubtitle={(c) => (c.order?.length ?? 0) > 0 ? <div className="text-xs text-ink-muted truncate">{c.order!.length} Szenen</div> : null}
        renderPrefix={(c) => {
          const idx = chapters.findIndex((ch) => ch.id === c.id);
          return idx >= 0 ? (
            <span className="text-[10px] text-ink-muted font-medium tabular-nums shrink-0 w-4 text-right">
              {idx + 1}
            </span>
          ) : null;
        }}
        showSort
        showStatusFilter
        showStatusDot
        defaultSortKey="chain"
      />

      {/* Rechte Spalte: Detail + Szenen */}
      <div ref={detailScrollRef} onScroll={handleDetailScroll} className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-ink-muted text-sm">Wähle ein Kapitel.</p>
        ) : (
          <div className="max-w-3xl">
            {/* Kopf: Cover/Galerie-Streifen + Titel/Aktionen/Metadaten */}
            <div className="flex items-start gap-4">
              <ImagesSection
                compact
                images={selected.images ?? []}
                imagePoolPath={imagePoolPath}
                storyPath={storyPath}
                onChange={saveImages}
                onPickPool={onPickImagePool}
                onLoading={onImagePoolLoading}
              />
              <div className="flex-1 min-w-0">
                <EntityDetailHeader
                  title={selected.title}
                  entityLabel="Kapitel"
                  editing={editing}
                  saving={saving}
                  confirmDelete={confirmDelete}
                  onToggleEdit={() => (editing ? finishEditing() : startEditing())}
                  onRequestDelete={() => setConfirmDelete(true)}
                  onConfirmDelete={deleteSelected}
                  onCancelDelete={() => setConfirmDelete(false)}
                  status={editing ? (drafts.status ?? selected.status ?? "") : (selected.status ?? "")}
                  onStatusChange={(v) => setDrafts((d) => ({ ...d, status: v }))}
                />

                {/* Metadaten (inline editierbar) */}
                <div className="mt-3 space-y-1.5">
                  <InlineField label="Titel" value={editing ? (drafts.title ?? selected.title) : selected.title} editing={editing} onChange={(v) => setDrafts((d) => ({ ...d, title: v }))} />
                  {editing ? (
                    <div>
                      <label className="block text-xs text-ink-muted mb-1">Nach (Lese-Reihenfolge)</label>
                      <Dropdown
                        value={drafts.after ?? ""}
                        options={chapters
                          .filter((c) => c.id !== selected.id)
                          .map((c) => ({
                            value: c.id,
                            label: c.title || c.id,
                            icon: <BookOpen size={12} className="text-ink-muted shrink-0" />,
                            colorClass: "text-ink-secondary",
                          }))}
                        onChange={(v) => setDrafts((d) => ({ ...d, after: v }))}
                        placeholder="— Anfang (vor allem) —"
                        className="w-full"
                      />
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-sm">
                      <span className="text-ink-muted w-24 shrink-0">Nach:</span>
                      <span className="text-ink-secondary">
                        {selected.after
                          ? chapters.find((c) => c.id === selected.after)?.title ?? selected.after
                          : "Anfang (vor allem)"}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
            {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

            {/* Manuskript: die geordneten Szenen des Kapitels, jeweils mit der
                ausgewählten (oder ersatzweise ersten) Version + deren
                Ausformulierung — das eigentliche "Ergebnis" des Kapitels, ein
                durchgängiger Lesefluss statt einer Metadaten-Liste. Die
                Ausformulierung ist direkt anklickbar editierbar (siehe
                ManuscriptSceneCard) — Reihenfolge/Hinzufügen/Entfernen liegen
                bewusst NICHT mehr hier, sondern im "Reihenfolge"-Tab der
                globalen Seitenleiste (siehe sidePanelTabs oben), damit diese
                Spalte reines Lesen/Schreiben bleibt statt Verwaltungs-Chrome
                mit Manuskript zu mischen. */}
            <div className="mt-6">
              <div className="flex items-center gap-2 mb-2 flex-wrap">
                <h2 className="text-sm font-semibold text-ink-secondary uppercase tracking-wide">
                  Manuskript ({scenes.length} Szene{scenes.length === 1 ? "" : "n"}
                  {totalWords > 0 ? `, ${totalWords} Wörter` : ""})
                </h2>
                {/* Alle Szenen des Manuskripts ein-/ausklappen — nur sichtbar,
                    wenn es überhaupt Szenen gibt. Die Einzel-Collapse-Buttons
                    pro Szene bleiben daneben bestehen. */}
                {scenes.length > 0 && (
                  <div className="flex items-center gap-0.5">
                    <button
                      onClick={() => collapseAll(scenes.map((s) => s.id))}
                      disabled={saving}
                      title="Alle Szenen einklappen"
                      aria-label="Alle Szenen einklappen"
                      className="text-ink-muted hover:text-ink disabled:opacity-30 p-1 rounded hover:bg-surface-2"
                    >
                      <ChevronsUp size={14} />
                    </button>
                    <button
                      onClick={() => expandAll(scenes.map((s) => s.id))}
                      disabled={saving}
                      title="Alle Szenen ausklappen"
                      aria-label="Alle Szenen ausklappen"
                      className="text-ink-muted hover:text-ink disabled:opacity-30 p-1 rounded hover:bg-surface-2"
                    >
                      <ChevronsDown size={14} />
                    </button>
                  </div>
                )}
              </div>

              {missingSelectionCount > 0 && (
                <p className="text-xs text-amber-400 mb-3 flex items-center gap-1.5">
                  <AlertTriangle size={12} className="shrink-0" />
                  {missingSelectionCount} Szene{missingSelectionCount === 1 ? "" : "n"} ohne
                  explizit ausgewählte Version — es wird jeweils die erste vorhandene gezeigt.
                </p>
              )}

              {scenes.length === 0 ? (
                <p className="text-sm text-ink-faint">
                  Diesem Kapitel sind noch keine Szenen zugeordnet. Füge oben eine Szene hinzu.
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
                      isCollapsed={collapsedScenes.has(s.id)}
                      onToggleCollapsed={() => toggleCollapsed(s.id)}
                      focusName={s.focus ? charName(s.focus) : null}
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
          </div>
        )}
      </div>

      {/* Neues-Kapitel-Modal */}
      {createOpen && (
        <CreateChapterModal
          storyPath={storyPath}
          storySlug={storySlug}
          chapters={chapters}
          onSaved={async () => {
            setCreateOpen(false);
            await onReload();
          }}
          onClose={() => setCreateOpen(false)}
        />
      )}
    </div>
  );
}

const NOTES_AUTOSAVE_DELAY_MS = 800;

// ChapterNotesCard — der "Notizen"-Tab im globalen SidePanel (siehe
// sidePanelTabs oben; früher ein Block am Ende der Hauptspalte, siehe
// docs/ux-workflow-notes.md). Direkt editierbar über dasselbe Pencil/Eye-
// Umschalter-Muster wie EntityQuickCard in SceneContextRail (auf Nutzer-
// Wunsch bewusst dieses Rail-Muster wiederverwendet statt eines neuen).
function ChapterNotesCard({
  chapterId,
  body,
  onSave,
}: {
  chapterId: string;
  body: string;
  onSave: (body: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(body);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Nur bei Kapitel-Wechsel reseeden (nicht bei jedem Reload nach dem eigenen
  // Autosave) — dasselbe Muster wie EntityQuickCard/ManuscriptSceneCard.
  useEffect(() => {
    setDraft(body);
    setEditing(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterId]);

  async function save(value: string) {
    setSaving(true);
    setError(null);
    try {
      await onSave(value);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  function handleChange(value: string) {
    setDraft(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => save(value), NOTES_AUTOSAVE_DELAY_MS);
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col p-2.5">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[10px] uppercase tracking-wide text-ink-faint">Notizen</span>
        <button
          onClick={() => setEditing((e) => !e)}
          title={editing ? "Vorschau" : "Bearbeiten"}
          className="text-ink-faint hover:text-ink-muted p-0.5"
        >
          {editing ? <Eye size={12} /> : <Pencil size={12} />}
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-auto">
        {editing ? (
          <CodeMirrorEditor
            compact
            value={draft}
            onChange={handleChange}
            autoFocus
            className="h-full w-full text-xs"
          />
        ) : draft.trim() ? (
          <div className="text-xs text-ink-secondary leading-relaxed">{renderMarkdown(draft)}</div>
        ) : (
          <p className="text-xs text-ink-faint italic">Keine Notizen.</p>
        )}
      </div>
      {saving && <p className="text-[10px] text-ink-faint mt-1">Speichert…</p>}
      {error && <p className="text-[10px] text-red-400 mt-1">{error}</p>}
    </div>
  );
}

const PROSE_AUTOSAVE_DELAY_MS = 800;

// ManuscriptSceneCard — eine Szene im Manuskript-Lesefluss. Kernstück von
// Item f) (siehe docs/ux-workflow-notes.md, "manuscript-first chapter view"):
// die Ausformulierung ist direkt anklickbar editierbar (Klick auf den Text →
// CodeMirror-Box, debounced Autosave, genau das Muster aus EntityQuickCard/
// SceneContextRail), statt für jede Korrektur in den separaten EditorView zu
// wechseln — löst den "sieben Schritte für einen Tippfehler"-Fall auf ein
// simples "klicken, tippen, fertig" auf.
//
// Reorder/Hinzufügen/Entfernen sind bewusst NICHT mehr Teil dieser Karte
// (siehe sidePanelTabs in ChaptersPage) — diese Karte ist nur noch Lesen +
// Ausformulierung editieren; Beats/Notizen bleiben im vollen EditorView
// (onOpenEditor), der dafür besser passt als eine Inline-Box im Lesefluss.
function ManuscriptSceneCard({
  index,
  scene: s,
  sceneVersions,
  selectedVersion,
  effectiveVersion,
  isCollapsed,
  onToggleCollapsed,
  focusName,
  rawBody,
  storyPath,
  onReload,
  onNavigateToEntity,
  onOpenEditor,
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
  storyPath: string;
  onReload: () => Promise<void>;
  onNavigateToEntity?: (view: string, id: string) => void;
  onOpenEditor?: (id: string) => void;
}) {
  const stage = statusStage(effectiveVersion?.status);
  // `null` = Body folgt nicht der Beats/Ausformulierung-Konvention (siehe
  // splitSceneVersionBody) — dann bleibt es beim reinen Lesen + Verweis auf
  // den vollen Editor, statt einen Body zu erraten/zu verstümmeln.
  const parts = effectiveVersion ? splitSceneVersionBody(rawBody) : null;
  const canEditInline = !!parts;
  const staticProse = parts ? parts.prose : extractProse(rawBody);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(staticProse);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Nur bei Szenen-/Versionswechsel reseeden (nicht bei jedem Reload nach dem
  // eigenen Autosave) — dasselbe Muster wie EntityQuickCard.
  useEffect(() => {
    setDraft(staticProse);
    setEditing(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.id, effectiveVersion?.id]);

  async function save(nextProse: string) {
    if (!effectiveVersion || !parts) return;
    setSaving(true);
    setError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...effectiveVersion, type: "scene-version" },
        body: joinSceneVersionBody({ ...parts, prose: nextProse }),
      });
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  function handleChange(value: string) {
    setDraft(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => save(value), PROSE_AUTOSAVE_DELAY_MS);
  }

  const words = wordCount(draft);

  return (
    <div className="border border-line rounded-lg overflow-hidden">
      {/* Szenen-Kopfzeile: Ein-/Ausklappen + Reihenfolge + Titel + Version/Status */}
      <div className="flex items-center gap-2 px-3 py-2 bg-surface-1/60 flex-wrap">
        <button
          onClick={onToggleCollapsed}
          title={isCollapsed ? "Ausformulierung einblenden" : "Ausformulierung ausblenden"}
          className="text-ink-muted hover:text-ink p-0.5 rounded hover:bg-surface-2 shrink-0"
        >
          {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
        <span className="text-xs text-ink-muted w-5 shrink-0 text-right">{index + 1}</span>
        <BookOpen size={13} className="text-sky-400 shrink-0" />
        {/* Fokus: aus wessen Perspektive wird die Szene erzählt. Fix an
            fester Position links (zwischen Icon und Titel), damit er in
            allen Zeilen an derselben Stelle steht und nicht durch
            unterschiedlich lange Titel flattern kann. Klick → Charakter. */}
        {s.focus && (
          <button
            onClick={() => onNavigateToEntity?.("characters", s.focus!)}
            title={`Fokus: ${focusName}`}
            className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-full border border-line-strong bg-surface-1/60 text-ink-secondary hover:text-ink hover:border-ink-muted shrink-0"
          >
            <Star size={10} className="text-amber-400" />
            {focusName}
          </button>
        )}
        <button
          onClick={() => onNavigateToEntity?.("scenes", s.id)}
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
                title="Nicht explizit als finale Version markiert (siehe Szenen-Ansicht)"
              >
                nicht ausgewählt
              </span>
            )}
            <span className="text-[10px] text-ink-faint shrink-0">{words} Wörter</span>
          </>
        ) : (
          <span className="text-xs text-red-400 shrink-0">
            {sceneVersions.length === 0 ? "Keine Version vorhanden" : "Keine Version ausgewählt"}
          </span>
        )}
        {s.event && <span className="text-[10px] text-ink-muted shrink-0">{s.event}</span>}
        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
          {/* Status-Chip rechtsbündig — auffällig (amber-Pill), daher in der
              rechten Gruppe, wo er untereinander sauber ausgerichtet steht
              statt links zu flattern. */}
          {stage.key !== "" && (
            <span className={`text-[10px] px-1.5 py-0.5 rounded-full border shrink-0 ${stage.badgeClass}`}>
              {stage.label}
            </span>
          )}
          {effectiveVersion && (
            <button
              onClick={() => onOpenEditor?.(`${s.id}::${effectiveVersion.id}`)}
              title="Beats/Notizen im vollen Editor bearbeiten"
              className="text-ink-faint hover:text-ink-secondary p-0.5 rounded hover:bg-surface-2"
            >
              <Edit3 size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Ausformulierung der effektiven Version — anklickbar editierbar. */}
      {!isCollapsed && (
        <div className="px-4 py-3">
          {!effectiveVersion ? (
            <p className="text-xs text-ink-faint italic">
              {sceneVersions.length === 0 ? "Noch keine Version angelegt." : "Diese Version hat noch keine Ausformulierung."}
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
                  {saving && <span className="text-[10px] text-ink-faint">Speichert…</span>}
                  {error && <span className="text-[10px] text-red-400">{error}</span>}
                  <button
                    onClick={() => setEditing(false)}
                    className="ml-auto text-[11px] text-ink-muted hover:text-ink-secondary"
                  >
                    Fertig
                  </button>
                </div>
              </>
            ) : (
              // Nur der Stift-Button ist der Klick-Ziel, nicht mehr der ganze
              // Textblock (siehe docs/ux-workflow-notes.md) — sonst löst
              // jeder Klick beim Lesen (Cursor setzen, Text markieren)
              // versehentlich den Editier-Modus aus, und der Tooltip auf dem
              // ganzen Block feuert schon beim bloßen Drüber-Hovern zum Lesen.
              <div className="group relative -mx-1.5 -my-1 px-1.5 py-1 rounded">
                <button
                  onClick={() => setEditing(true)}
                  title="Bearbeiten"
                  aria-label="Ausformulierung bearbeiten"
                  className="absolute top-0.5 right-0.5 text-ink-faint hover:text-ink-secondary opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded hover:bg-surface-2"
                >
                  <Pencil size={11} />
                </button>
                {draft.trim() ? (
                  <div className="text-sm text-ink-secondary leading-relaxed">{renderMarkdown(draft)}</div>
                ) : (
                  <p className="text-xs text-ink-faint italic">
                    Diese Version hat noch keine Ausformulierung — über das Stift-Symbol schreiben.
                  </p>
                )}
              </div>
            )
          ) : staticProse ? (
            <div className="text-sm text-ink-secondary leading-relaxed">{renderMarkdown(staticProse)}</div>
          ) : (
            <p className="text-xs text-ink-faint italic">Diese Version hat noch keine Ausformulierung.</p>
          )}
        </div>
      )}
    </div>
  );
}

// Macht aus einem Titel einen menschenlesbaren Slug (nur [a-z0-9-]).
function slugify(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Modal zum Anlegen eines neuen Kapitels mit `after`-Kette (Lese-Reihenfolge).
// Ruft `create_chapter` auf (nicht das generische `create_entity`), damit der
// `after`-Vorgänger gesetzt und die Kette automatisch repointet wird.
function CreateChapterModal({
  storyPath,
  storySlug,
  chapters,
  onSaved,
  onClose,
}: {
  storyPath: string;
  storySlug: string;
  chapters: Entity[];
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [after, setAfter] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeKey(onClose);

  function onNameChange(v: string) {
    setName(v);
    setId(slugify(v));
  }

  async function save() {
    if (!name.trim() || !id.trim()) {
      setError("Titel und ID dürfen nicht leer sein.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await invoke("create_chapter", {
        path: storyPath,
        chapterId: id,
        story: storySlug,
        title: name,
        after,
      });
      await onSaved();
    } catch (e) {
      setError(String(e));
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onClick={onClose}>
      <div
        className="w-[30rem] max-w-[90vw] border border-line-strong bg-surface-1 rounded-lg shadow-xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-ink">Neues Kapitel</h2>
          <button onClick={onClose} className="text-ink-muted hover:text-ink">
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs text-ink-muted mb-1">Titel</label>
            <input
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              autoFocus
              className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-ink-muted mb-1">ID (Slug)</label>
            <input
              value={id}
              onChange={(e) => setId(slugify(e.target.value))}
              className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-ink-muted mb-1">Nach (optional)</label>
            <Dropdown
              value={after}
              options={chapters.map((c) => ({
                value: c.id,
                label: c.title || c.id,
                icon: <BookOpen size={12} className="text-ink-muted shrink-0" />,
                colorClass: "text-ink-secondary",
              }))}
              onChange={setAfter}
              placeholder="— Anfang (vor allem) —"
              className="w-full"
            />
          </div>
        </div>

        {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

        <div className="flex items-center justify-end gap-2 mt-5">
          <button onClick={onClose} className="text-xs text-ink-secondary hover:text-ink px-3 py-1.5 rounded">
            Abbrechen
          </button>
          <button
            onClick={save}
            disabled={saving || !name.trim() || !id.trim()}
            className="text-xs bg-ink text-surface-0 px-3 py-1.5 rounded hover:opacity-90 disabled:opacity-40"
          >
            {saving ? "Anlegen…" : "Anlegen"}
          </button>
        </div>
      </div>
    </div>
  );
}
