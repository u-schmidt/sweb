/** StoryPage — Startseite / Home-View der Story.
 *
 *  Hero-Banner mit Cover (volle Breite, Titel/Genre/Status als Overlay).
 *  Darunter EINE kombinierte Übersicht-Kachel-Reihe: früher gab es
 *  Schnellstart (Navigations-Kacheln) UND eine separate Statistik-Leiste
 *  (Anzahl pro Typ) — beide zeigten praktisch dieselben Entitätstypen. Jetzt
 *  eine Kachel pro Typ, klickbar UND mit Anzahl. Darunter zuletzt bearbeitet
 *  (klickbar), World-Lore/Guidelines. */

import { useState } from "react";
import { invoke } from "../runtime/tauri";
import { BookOpen, ArrowRight, ExternalLink, Globe, Network, Pencil, Plus, type LucideIcon } from "lucide-react";
import type { Entity } from "../types";
import ImagesSection from "./ImagesSection";
import MarkdownEditor from "./MarkdownEditor";
import DocumentModal from "./DocumentModal";
import Dropdown from "./Dropdown";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import { parseGlossary } from "../lib/glossary";
import { renderMarkdown } from "../lib/markdown";
import { STATUS_DROPDOWN_OPTIONS, STATUS_STAGES, statusStage } from "../lib/statusMeta";
import { extractProse, wordCount, formatWordCount } from "../lib/sceneVersion";
import { buildManuscript } from "../lib/manuscriptChapter";

interface Props {
  entities: Entity[];
  bodies: Record<string, string>;
  revisions: Record<string, string>;
  modifiedAt: Record<string, string>;
  storyPath: string;
  imagePoolPath: string;
  onPickImagePool: () => Promise<void>;
  onImagePoolLoading: (msg: string | null) => void;
  onReload: () => Promise<void>;
  onNavigate: (view: string) => void;
  onNavigateToEntity?: (view: string, id: string) => void;
  onOpenEditor?: (id: string) => void;
}

const TYPE_META = ENTITY_TYPE_META;

// Eine Kachel pro Sicht: `type` verknüpft sie mit einem Entitätstyp (zeigt
// dessen Anzahl); `null` für Sichten ohne eigenen Entitätstyp (Graph) — die
// zeigen stattdessen `subtitle`.
const OVERVIEW_LINKS: { type: string | null; view: string; label: string; icon: LucideIcon; color: string; subtitle?: string }[] = [
  { type: "event", view: "timeline", label: "Timeline", icon: TYPE_META.event.icon, color: TYPE_META.event.color },
  { type: null, view: "graph", label: "Graph", icon: Network, color: "text-teal-400", subtitle: "Alle Verknüpfungen" },
  { type: "scene", view: "scenes", label: "Szenen", icon: TYPE_META.scene.icon, color: TYPE_META.scene.color },
  { type: "character", view: "characters", label: "Charaktere", icon: TYPE_META.character.icon, color: TYPE_META.character.color },
  { type: "location", view: "locations", label: "Orte", icon: TYPE_META.location.icon, color: TYPE_META.location.color },
  { type: "chapter", view: "chapters", label: "Kapitel", icon: TYPE_META.chapter.icon, color: TYPE_META.chapter.color },
  { type: "concept", view: "concepts", label: "Konzepte", icon: TYPE_META.concept.icon, color: TYPE_META.concept.color },
  { type: null, view: "glossary", label: "Glossar", icon: Globe, color: "text-sky-400" },
];

function entityOverview(entities: Entity[]) {
  const counts: Record<string, number> = {};
  for (const e of entities) {
    counts[e.type] = (counts[e.type] || 0) + 1;
  }
  return counts;
}

function formatRelativeTime(unixSeconds: string): string {
  const ts = parseInt(unixSeconds, 10);
  if (Number.isNaN(ts)) return "unbekannt";
  const then = ts * 1000;
  const now = Date.now();
  const diff = Math.max(0, now - then);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "gerade eben";
  if (minutes < 60) return `vor ${minutes} Min.`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `vor ${hours} Std.`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `vor ${days} T.`;
  const months = Math.floor(days / 30);
  if (months < 12) return `vor ${months} Mon.`;
  return `vor ${Math.floor(months / 12)} J.`;
}

// Tages-Label fürs Gruppieren der "Zuletzt bearbeitet"-Liste — "Heute"/
// "Gestern" für die ersten beiden Tage (die häufigsten Fälle beim täglichen
// Schreiben), sonst ein Datum. Vergleich über Kalendertage (nicht 24h-Diffs),
// damit "Gestern" auch kurz nach Mitternacht noch stimmt.
function formatDayLabel(unixSeconds: string): string {
  const ts = parseInt(unixSeconds, 10);
  if (Number.isNaN(ts)) return "Unbekannt";
  const date = new Date(ts * 1000);
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
  if (diffDays === 0) return "Heute";
  if (diffDays === 1) return "Gestern";
  return date.toLocaleDateString("de-DE", {
    day: "numeric",
    month: "long",
    year: date.getFullYear() !== now.getFullYear() ? "numeric" : undefined,
  });
}

// Wortzahl einer Entität für die "Zuletzt bearbeitet"-Liste — nur eine
// Momentaufnahme des aktuellen Stands, kein Verlauf (dafür gibt es keine
// historischen Daten, siehe docs/ux-workflow-notes.md). scene-version liegt
// unter dem zusammengesetzten Body-Key `${scene}::${id}` und zählt nur die
// Ausformulierung (Beats/Notizen sind kein Fließtext); alles andere zählt
// seinen Body direkt.
function entityWordCount(e: Entity, bodies: Record<string, string>): number {
  if (e.type === "scene-version") {
    return wordCount(extractProse(bodies[`${e.scene}::${e.id}`] ?? ""));
  }
  return wordCount(bodies[e.id] ?? "");
}

export default function StoryPage({
  entities,
  bodies,
  revisions,
  modifiedAt,
  storyPath,
  imagePoolPath,
  onPickImagePool,
  onImagePoolLoading,
  onReload,
  onNavigate,
  onNavigateToEntity,
  onOpenEditor,
}: Props) {
  const story = entities.find((e) => e.type === "story");
  const overview = entityOverview(entities);

  // Manuskript-Fortschritt: dieselbe Herleitung wie Chapters/ManuscriptView
  // (effektive Version pro Szene = ausgewählte, sonst erste vorhandene), nur
  // über ALLE Szenen der Story statt eines einzelnen Kapitels — reine
  // Momentaufnahme des aktuellen Stands, keine Verlaufsdaten (siehe
  // docs/ux-workflow-notes.md, Statistics-Scoping).
  const allScenes = entities.filter((e) => e.type === "scene");
  const allVersions = entities.filter((e) => e.type === "scene-version");
  const manuscript = buildManuscript(allScenes, allVersions, bodies);
  const manuscriptWords = manuscript.reduce((sum, m) => sum + m.words, 0);
  // Status der effektiven Version zählt für den Fortschritt einer Szene —
  // eine Szene ohne jede Version ist "Neu" (effectiveVersion null -> "").
  // Über statusStage() normalisiert, nicht den Rohwert als Key benutzt: ein
  // unbekannter/alter Status (z.B. ein früheres freies "active") landet sonst
  // in keiner der vier Stufen und verschwindet still aus Balken UND Legende,
  // statt wie überall sonst in der App auf "Neu" zurückzufallen.
  const statusCounts: Record<string, number> = {};
  for (const m of manuscript) {
    const key = statusStage(m.effectiveVersion?.status).key;
    statusCounts[key] = (statusCounts[key] ?? 0) + 1;
  }

  const [saveError, setSaveError] = useState<string | null>(null);
  const [editingDoc, setEditingDoc] = useState<Entity | null>(null);
  const [createDocRole, setCreateDocRole] = useState<"world-lore" | "guidelines" | null>(null);

  // Das verknüpfte Dokument pro Rolle: world-lore / guidelines referenzieren
  // je eine Document-ID. Es kann (und soll) je Rolle nur eines geben.
  // Hinweis: Rust serialisiert das erste Feld als "world-lore" (Bindestrich).
  // Glossar hat seit der eigenen GlossaryPage-Sicht keine Karte mehr hier.
  const worldLoreDoc = story?.["world-lore"]
    ?.map((id) => entities.find((e) => e.type === "document" && e.id === id))
    .filter(Boolean)[0] as Entity | undefined;
  const guidelinesDoc = story?.guidelines
    ?.map((id) => entities.find((e) => e.type === "document" && e.id === id))
    .filter(Boolean)[0] as Entity | undefined;

  // Anzahl Glossar-Einträge für die Übersicht-Kachel: kein eigener
  // Entitätstyp (ein Glossar ist ein Document), daher separat gezählt statt
  // über `overview[type]` wie bei den anderen Kacheln.
  const glossaryDoc = story?.glossary
    ?.map((id) => entities.find((e) => e.type === "document" && e.id === id))
    .filter(Boolean)[0] as Entity | undefined;
  const glossaryCount = glossaryDoc
    ? parseGlossary(bodies[glossaryDoc.id] ?? "").sections.reduce(
        (sum, s) => sum + s.items.filter((i) => i.kind === "entry").length,
        0
      )
    : 0;

  // Fortschritts-Status der Story (sofort gespeichert, wie die Version-Status-
  // Auswahl in ScenesView — ein einzelnes Feld, kein Metadaten-Formular gibt
  // es auf dieser Seite ohnehin nicht).
  async function saveStoryStatus(status: string) {
    if (!story) return;
    setSaveError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...story, status },
        body: bodies[story.id] ?? "",
      });
      await onReload();
    } catch (e) {
      setSaveError(String(e));
    }
  }

  async function saveImages(newImages: string[]) {
    if (!story) return;
    setSaveError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...story, images: newImages },
        body: bodies[story.id] ?? "",
      });
      await onReload();
    } catch (e) {
      setSaveError(String(e));
    }
  }

  return (
    <div className="p-6 max-w-4xl">
      {/* Hero-Banner */}
      <div className="relative">
        <ImagesSection
          hero
          images={story?.images ?? []}
          imagePoolPath={imagePoolPath}
          storyPath={storyPath}
          onChange={saveImages}
          onPickPool={onPickImagePool}
          onLoading={onImagePoolLoading}
        />
        <div className="absolute bottom-0 left-0 right-0 p-4 sm:p-6 pointer-events-none">
          <h1 className="text-2xl sm:text-3xl font-bold text-white drop-shadow">
            {story?.title ?? "Story"}
          </h1>
          <div className="text-ink-secondary text-sm mt-1 drop-shadow flex items-center gap-2">
            {story?.genre && <span>Genre: {story.genre}</span>}
            {story && (
              <Dropdown
                value={story.status ?? ""}
                options={STATUS_DROPDOWN_OPTIONS}
                onChange={saveStoryStatus}
                showEmptyOption={false}
                className="pointer-events-auto w-36"
              />
            )}
          </div>
        </div>
      </div>
      {saveError && <p className="text-red-400 text-xs mt-2">{saveError}</p>}

      {/* Beschreibung — der eigene Markdown-Body der Story (analog zu
          Characters/Locations/Concepts/Scenes). */}
      <section className="mt-6">
        <div className="flex items-center gap-2 mb-2">
          <h2 className="text-sm font-semibold text-ink-secondary">Beschreibung</h2>
          <button
            onClick={() => story && onOpenEditor?.(story.id)}
            className="text-[11px] text-ink-muted hover:text-ink-secondary inline-flex items-center gap-1"
          >
            <ExternalLink size={11} />
            Im Editor öffnen
          </button>
        </div>
        <div className="border border-line rounded-lg p-4 min-h-[8rem]">
          {story && (bodies[story.id] ?? "").trim() ? (
            renderMarkdown(bodies[story.id] ?? "")
          ) : (
            <p className="text-sm text-ink-faint">Keine Beschreibung.</p>
          )}
        </div>
      </section>

      {/* Übersicht: eine Kachel pro Sicht, klickbar + mit Anzahl (ersetzt die
          frühere Aufteilung in separate Schnellstart-Kacheln und
          Statistik-Karten für praktisch dieselben Typen). */}
      <section className="mt-6">
        <h2 className="text-xs font-semibold text-ink-muted uppercase tracking-wide mb-3">
          Übersicht
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {OVERVIEW_LINKS.map(({ type, view, label, icon: Icon, color, subtitle }) => {
            const count = type ? overview[type] || 0 : view === "glossary" ? glossaryCount : null;
            return (
              <button
                key={view}
                onClick={() => onNavigate(view)}
                className="group flex items-center justify-between border border-line hover:border-ink-muted bg-surface-1/50 hover:bg-surface-2/50 rounded-lg p-3 transition-colors text-left"
              >
                <div className="flex items-center gap-3">
                  <Icon size={18} className={color} />
                  <div>
                    {count !== null ? (
                      <div className="text-lg font-semibold leading-none">{count}</div>
                    ) : (
                      <div className="text-sm font-medium text-ink leading-none">{label}</div>
                    )}
                    <div className="text-xs text-ink-muted mt-1">{count !== null ? label : subtitle}</div>
                  </div>
                </div>
                <ArrowRight
                  size={14}
                  className="text-ink-faint group-hover:text-ink-secondary transition-colors"
                />
              </button>
            );
          })}
        </div>
      </section>

      {/* Manuskript-Fortschritt: Gesamtwortzahl + Status-Verteilung der Szenen
          (nach effektiver Version). Reine Momentaufnahme, kein Verlauf über
          Zeit — dafür gibt es keine gespeicherten Daten (siehe
          docs/ux-workflow-notes.md, Statistics-Scoping). */}
      {manuscript.length > 0 && (
        <section className="mt-6">
          <h2 className="text-xs font-semibold text-ink-muted uppercase tracking-wide mb-3">
            Manuskript
          </h2>
          <div className="border border-line rounded-lg bg-surface-1/30 p-4">
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold text-ink">{formatWordCount(manuscriptWords)}</span>
              <span className="text-sm text-ink-muted">
                {manuscriptWords === 1 ? "Wort im Manuskript" : "Wörter im Manuskript"}
              </span>
            </div>
            <div className="flex h-2 rounded-full overflow-hidden bg-surface-2 mt-4">
              {STATUS_STAGES.map((stage) => {
                const count = statusCounts[stage.key] ?? 0;
                if (count === 0) return null;
                const pct = (count / manuscript.length) * 100;
                return (
                  <div
                    key={stage.key}
                    title={`${stage.label}: ${count}`}
                    className={stage.dotClass}
                    style={{ width: `${pct}%` }}
                  />
                );
              })}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3">
              {STATUS_STAGES.map((stage) => {
                const count = statusCounts[stage.key] ?? 0;
                if (count === 0) return null;
                return (
                  <div key={stage.key} className="flex items-center gap-1.5 text-xs text-ink-muted">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${stage.dotClass}`} />
                    {count} {stage.label}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Zuletzt bearbeitet — nach Kalendertag gruppiert ("Heute"/"Gestern"/
          Datum), damit ein größeres Fenster (20 statt 5 Einträge) noch
          überschaubar bleibt statt zu einer undifferenzierten langen Liste zu
          werden. Reine Momentaufnahme des aktuellen mtime-Stands, kein
          Aktivitäts-Verlauf (siehe docs/ux-workflow-notes.md). */}
      <section className="mt-6">
        <h2 className="text-xs font-semibold text-ink-muted uppercase tracking-wide mb-3">
          Zuletzt bearbeitet
        </h2>
        <div className="border border-line rounded-lg bg-surface-1/30 overflow-hidden">
          {(() => {
            const recent = entities
              .filter((e) => e.type !== "story" && modifiedAt[e.id])
              .sort((a, b) => parseInt(modifiedAt[b.id], 10) - parseInt(modifiedAt[a.id], 10))
              .slice(0, 20);
            // Gruppieren ohne erneutes Sortieren: die Liste ist bereits nach
            // mtime absteigend sortiert, gleiche Tage liegen also immer
            // hintereinander — ein einfacher Lauf reicht.
            const groups: { label: string; items: typeof recent }[] = [];
            for (const e of recent) {
              const label = formatDayLabel(modifiedAt[e.id]);
              const last = groups[groups.length - 1];
              if (last?.label === label) last.items.push(e);
              else groups.push({ label, items: [e] });
            }
            return groups.map((group) => (
              <div key={group.label}>
                <div className="px-3 py-1.5 text-[11px] font-medium text-ink-faint bg-surface-1/60 border-b border-line">
                  {group.label}
                </div>
                <div className="divide-y divide-line">
                  {group.items.map((e) => {
                    const meta = TYPE_META[e.type];
                    const Icon = meta?.icon ?? BookOpen;
                    // scene-version hat keine eigene Sicht — zur Eltern-Szene springen.
                    const targetView = meta?.view ?? (e.type === "scene-version" ? "scenes" : null);
                    const targetId = e.type === "scene-version" ? e.scene : e.id;
                    const words = entityWordCount(e, bodies);
                    const content = (
                      <>
                        <div className="flex items-center gap-3 min-w-0">
                          <Icon size={16} className={meta?.color ?? "text-ink-muted"} />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-ink truncate">
                              {e.title || e.id}
                            </div>
                            <div className="text-xs text-ink-muted">
                              {meta?.label ?? e.type}
                              {words > 0 && ` · ${formatWordCount(words)} Wörter`}
                            </div>
                          </div>
                        </div>
                        <div className="text-xs text-ink-muted shrink-0">
                          {formatRelativeTime(modifiedAt[e.id])}
                        </div>
                      </>
                    );
                    return targetView && targetId ? (
                      <button
                        key={e.id}
                        onClick={() => onNavigateToEntity?.(targetView, targetId)}
                        className="w-full flex items-center justify-between p-3 hover:bg-surface-2/40 transition-colors text-left"
                      >
                        {content}
                      </button>
                    ) : (
                      <div key={e.id} className="flex items-center justify-between p-3">
                        {content}
                      </div>
                    );
                  })}
                </div>
              </div>
            ));
          })()}
        </div>
      </section>

      {/* World-Lore & Guidelines — je eine Karte; "Neu" nur wenn nichts
          existiert, sonst das Dokument öffnen/bearbeiten. Glossar hat seit
          der eigenen GlossaryPage-Sicht (Nav-Eintrag) keine Karte mehr hier. */}
      {story && (
        <div className="mt-8 grid sm:grid-cols-2 gap-6">
          <DocSection
            label="World-Lore"
            doc={worldLoreDoc}
            body={worldLoreDoc ? bodies[worldLoreDoc.id] ?? "" : ""}
            onCreate={() => setCreateDocRole("world-lore")}
            onOpen={(doc) => setEditingDoc(doc)}
          />
          <DocSection
            label="Guidelines"
            doc={guidelinesDoc}
            body={guidelinesDoc ? bodies[guidelinesDoc.id] ?? "" : ""}
            onCreate={() => setCreateDocRole("guidelines")}
            onOpen={(doc) => setEditingDoc(doc)}
          />
        </div>
      )}

      {/* Markdown-Editor für das gewählte Dokument */}
      {editingDoc && (
        <MarkdownEditor
          title={`${editingDoc.title} — Dokument`}
          initialBody={bodies[editingDoc.id] ?? ""}
          entity={entities.find(e => e.type === "document" && e.id === editingDoc.id) ?? editingDoc}
          entityKey={editingDoc.id}
          storyPath={storyPath}
          revision={revisions[editingDoc.id] ?? null}
          onReload={onReload}
          onClose={() => setEditingDoc(null)}
        />
      )}

      {/* Neues-Dokument-Modal */}
      {createDocRole && story && (
        <DocumentModal
          title={`Neues ${createDocRole === "world-lore" ? "World-Lore" : "Guidelines"}-Dokument`}
          role={createDocRole}
          storySlug={story.slug ?? story.id}
          storyPath={storyPath}
          onSaved={async () => {
            setCreateDocRole(null);
            await onReload();
          }}
          onClose={() => setCreateDocRole(null)}
        />
      )}
    </div>
  );
}

// Eine Sektion für ein Dokument (World-Lore / Guidelines). Wenn kein Dokument
// existiert, zeigt sie "Neu"; wenn eins existiert, zeigt sie es mit "Öffnen".
// Es kann je Rolle nur EIN Dokument geben.
function DocSection({
  label,
  doc,
  body,
  onCreate,
  onOpen,
}: {
  label: string;
  doc: Entity | undefined;
  body: string;
  onCreate: () => void;
  onOpen: (doc: Entity) => void;
}) {
  return (
    <section>
      <h2 className="text-xs font-semibold text-ink-secondary uppercase tracking-wide mb-2">
        {label}
      </h2>
      {doc ? (
        <div className="border border-line rounded-lg p-3 bg-surface-1/30 group">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-medium text-ink truncate">
              {doc.title || doc.id}
            </div>
            <button
              onClick={() => onOpen(doc)}
              title={`${label} öffnen/bearbeiten`}
              className="inline-flex items-center gap-1 text-xs text-ink-muted hover:text-ink transition-colors shrink-0"
            >
              <Pencil size={12} /> Öffnen
            </button>
          </div>
          {body ? (
            <p className="text-xs text-ink-muted mt-1 line-clamp-2">
              {body.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 3).join(" ")}
            </p>
          ) : (
            <p className="text-xs text-ink-faint mt-1">Noch kein Inhalt.</p>
          )}
        </div>
      ) : (
        <button
          onClick={onCreate}
          title={`Neues ${label}-Dokument anlegen`}
          className="w-full border border-dashed border-line-strong hover:border-ink-muted hover:bg-surface-2/40 rounded-lg p-3 text-left text-xs text-ink-secondary transition-colors flex items-center gap-2"
        >
          <Plus size={14} /> {label} anlegen
        </button>
      )}
    </section>
  );
}
