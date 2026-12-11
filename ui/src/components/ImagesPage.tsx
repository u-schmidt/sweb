import { useTranslation } from "react-i18next";
/** ImagesPage — eigene Bilder-Seite in der Navigation. Bisher war der Pool
 *  nur über das "+" an einer Entität erreichbar. Hier lässt er sich frei
 *  durchsehen: Raster, große Vorschau, und an jedem Bild, wo es in der Story
 *  verwendet wird (mit Sprung zum Eintrag).
 *
 *  Filter (siehe lib/imageFilter.ts):
 *  - Umfang: in der Story verwendet / noch nicht verwendet / ganzer Pool
 *  - Art des Eintrags (Charaktere, Orte …), an dem ein Bild hängt
 *  - Suche nach Dateiname oder Eintragstitel ("Ben" = alle Bilder bei Ben)
 *  Umfang und Sortierung werden pro Rechner gemerkt. Suche, Typ-Auswahl,
 *  ausgewähltes Bild und Scrollposition überleben einen Seitenwechsel (bis
 *  zum Neuladen der App), je Story getrennt. */

import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Aperture, FolderOpen, Home, Plus, Search, X } from "lucide-react";
import AssignSearch, { linkKey } from "./AssignSearch";
import { invoke } from "../runtime/tauri";
import { attachImage, detachImage, makeCoverImage } from "../lib/imageAssign";
import { copyImageToStoryIfEnabled } from "../lib/imageCopy";
import type { Entity, PoolImage } from "../types";
import Dropdown from "./Dropdown";
import ImageBrowser from "./ImageBrowser";
import ImageNotes from "./ImageNotes";
import { ImageDropArea, ImportImageButton } from "./ImageImport";
import { GalleryLightbox } from "./ImagesSection";
import { useImagePool } from "../hooks/useImagePool";
import { useImageUsage } from "../hooks/useImageUsage";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import type { ImageUse } from "../lib/imageUsage";
import { buildSearchText, countByType, filterImages, sortImages, type ImageScope, type ImageSort } from "../lib/imageFilter";
import { applyCullFilter, countCull, cullFilterActive, NO_CULL_FILTER, sortByCull, splitCullArchive, type CullFilter } from "../lib/cullFilter";
import { useCull } from "../hooks/useCull";
import CullFilterBar, { CullDetails } from "./CullFilterBar";
import { usePublishSidePanelTabs, type SidePanelTab } from "../lib/sidePanel";
import type { ChatImage } from "../lib/chatImageContext";
import type { CullUsageSync } from "../hooks/useCullUsageSync";

const SCOPE_KEY = "sweb.imagesPageScope";
const SORT_KEY = "sweb.imagesPageSort";

// "best" and "grade" use cull's ratings and are only offered while cull is on.
type PageSort = ImageSort | "best" | "grade";
const SORT_ORDER: readonly ImageSort[] = ["newest", "oldest", "name", "uses"];
const CULL_SORT_ORDER: readonly PageSort[] = ["best", "grade"];
const SCOPE_ORDER: readonly ImageScope[] = ["story", "unused", "pool"];

// Reihenfolge der Typ-Schalter.
const TYPE_ORDER = [
  ["character", "nav.characters"],
  ["location", "nav.locations"],
  ["event", "images.events"],
  ["scene", "nav.scenes"],
  ["concept", "nav.concepts"],
  ["chapter", "nav.chapters"],
  ["story", "nav.story"],
] as const;

function readStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = window.localStorage.getItem(key) as T | null;
    return value && allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Nur Komfort: ohne Speicher gelten beim nächsten Öffnen die Standardwerte.
  }
}

// Was beim Verlassen der Seite erhalten bleiben soll. Modul-Ebene statt
// localStorage: soll einen Seitenwechsel überleben, nicht einen Neustart.
interface PageMemory {
  types: string[];
  query: string;
  selectedHash: string | null;
  scrollTop: number;
  cullFilter: CullFilter;
  noteDrafts: Map<string, string>;
  noteWrites: Map<string, Promise<void>>;
}
const pageMemory = new Map<string, PageMemory>();

function memoryFor(storyPath: string): PageMemory {
  let memory = pageMemory.get(storyPath);
  if (!memory) {
    memory = { types: [], query: "", selectedHash: null, scrollTop: 0, cullFilter: NO_CULL_FILTER, noteDrafts: new Map(), noteWrites: new Map() };
    pageMemory.set(storyPath, memory);
  }
  return memory;
}

interface Props {
  imagePoolPath: string;
  storyPath: string;
  reloadSignal: number;
  onPickImagePool: () => Promise<void>;
  onImagePoolLoading: (msg: string | null) => void;
  onNavigate: (view: string) => void;
  onNavigateToEntity: (view: string, id: string) => void;
  focusRequestId?: string;
  onConsumeFocusRequest: () => void;
  entities: Entity[];
  onReload: () => Promise<void>;
  // The selected image as chat context (see lib/chatImageContext.ts); null
  // when nothing is selected or the page closes.
  onChatImageChange?: (image: ChatImage | null) => void;
  // Whether cull knows which images the story uses (see useCullUsageSync).
  cullUsage?: CullUsageSync;
}

export default function ImagesPage({ imagePoolPath, storyPath, reloadSignal, onPickImagePool, onImagePoolLoading, onNavigate, onNavigateToEntity, entities, onReload, focusRequestId, onConsumeFocusRequest, onChatImageChange, cullUsage }: Props) {
  const { t, i18n } = useTranslation();
  const number = useMemo(() => new Intl.NumberFormat(i18n.resolvedLanguage), [i18n.resolvedLanguage]);
  const { all, loaded, progress, error, reloadStoryImages } = useImagePool(imagePoolPath, storyPath, onImagePoolLoading);
  const usage = useImageUsage();
  const cull = useCull(imagePoolPath);
  const [scope, setScope] = useState<ImageScope>(() => readStored(SCOPE_KEY, SCOPE_ORDER, "story"));
  const [sort, setSort] = useState<PageSort>(() => readStored<PageSort>(SORT_KEY, [...SORT_ORDER, ...CULL_SORT_ORDER], "newest"));
  const memory = memoryFor(storyPath);
  const [types, setTypes] = useState<string[]>(memory.types);
  const [query, setQuery] = useState(memory.query);
  // The field follows every keystroke at once; filtering and the raster catch
  // up with the deferred value, so typing never waits for the grid.
  const searchQuery = useDeferredValue(query);
  const [selectedHash, setSelectedHash] = useState<string | null>(memory.selectedHash);
  const [cullFilter, setCullFilter] = useState<CullFilter>(memory.cullFilter);
  const [archivedOnly, setArchivedOnly] = useState(false);
  useEffect(() => {
    Object.assign(memoryFor(storyPath), { types, query, selectedHash, cullFilter });
  }, [storyPath, types, query, selectedHash, cullFilter]);
  // With cull off, its filters and sort orders don't exist.
  const activeCullFilter = cull.enabled ? cullFilter : NO_CULL_FILTER;
  const activeSort: PageSort = cull.enabled || !CULL_SORT_ORDER.includes(sort) ? sort : "newest";
  // While cull is on, the search also looks at each image's prompt.
  const promptOf = useMemo(
    () => (cull.enabled ? (img: PoolImage) => cull.byHash.get(img.hash)?.prompt : undefined),
    [cull.enabled, cull.byHash],
  );
  const archive = useMemo(() => splitCullArchive(all, cull.byHash), [all, cull.byHash]);
  const browsingPool = cull.enabled ? (archivedOnly ? archive.archived : archive.active) : all;
  const scopeImages = scope === "story" ? all : browsingPool;
  // Search text per candidate, prepared once instead of on every keystroke.
  const searchText = useMemo(() => buildSearchText(scopeImages, usage, promptOf), [scopeImages, usage, promptOf]);
  const [largeIndex, setLargeIndex] = useState<number | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  // Ein Bild, das man gerade zuordnet oder löst, bleibt sichtbar, auch wenn es
  // dadurch aus dem Filter fällt (z.B. unter "Nicht verwendet") — sonst wäre
  // es nach dem ersten Zuordnen sofort weg. Gilt, bis ein anderes Bild
  // ausgewählt wird.
  const [keptHash, setKeptHash] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!focusRequestId) return;
    setScope("story");
    store(SCOPE_KEY, "story");
    setTypes([]);
    setQuery("");
    setCullFilter(NO_CULL_FILTER);
    setKeptHash(null);
    setAssignOpen(false);
    setSelectedHash(focusRequestId);
    onConsumeFocusRequest();
  }, [focusRequestId, onConsumeFocusRequest]);

  useEffect(() => {
    setAssignOpen(false);
    setKeptHash((kept) => (kept === selectedHash ? kept : null));
  }, [selectedHash]);

  const scopeCounts = useMemo(() => {
    const used = all.filter((img) => usage.has(img.hash)).length;
    const usedInPool = browsingPool === all ? used : browsingPool.filter((img) => usage.has(img.hash)).length;
    return { story: used, unused: browsingPool.length - usedInPool, pool: browsingPool.length };
  }, [all, browsingPool, usage]);

  // Typ-Zahlen über den Umfang gerechnet, nicht über die Typ-Auswahl selbst —
  // sonst schrumpfen die Zahlen der anderen Schalter beim Anklicken.
  const inScope = useMemo(() => filterImages(scopeImages, usage, { scope, types: [], query: "" }), [scopeImages, usage, scope]);
  const typeCounts = useMemo(() => countByType(inScope, usage), [inScope, usage]);
  const availableTypes = TYPE_ORDER.filter(([type]) => typeCounts.has(type));
  // Bei "Nicht verwendet" hängt nichts an Einträgen — Typen ergeben dort keinen Sinn.
  const activeTypes = scope === "unused" ? [] : types.filter((type) => typeCounts.has(type));

  const shown = useMemo(
    () => {
      const filtered = applyCullFilter(filterImages(scopeImages, usage, { scope, types: activeTypes, query: searchQuery }, promptOf, searchText), cull.byHash, activeCullFilter);
      const kept = keptHash && !filtered.some((img) => img.hash === keptHash) ? scopeImages.find((img) => img.hash === keptHash) : undefined;
      const list = kept ? [...filtered, kept] : filtered;
      return activeSort === "best" || activeSort === "grade" ? sortByCull(list, cull.byHash, activeSort) : sortImages(list, usage, activeSort);
    },
    // activeTypes ist pro Render neu; der Schlüssel hält das Memo stabil.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scopeImages, usage, scope, activeTypes.join(","), searchQuery, activeSort, keptHash, cull.byHash, activeCullFilter, promptOf, searchText],
  );

  // Verknüpfte Hashes, zu denen weder im Pool noch im Story-Ordner eine Datei liegt.
  const missing = useMemo(() => {
    const known = new Set(all.map((img) => img.hash));
    return [...usage.keys()].filter((hash) => !known.has(hash)).length;
  }, [all, usage]);

  function changeScope(next: ImageScope) {
    setScope(next);
    store(SCOPE_KEY, next);
  }

  // Counts in the cull dropdowns follow scope, types, archive and search.
  const cullCounts = useMemo(
    () => countCull(filterImages(scopeImages, usage, { scope, types: activeTypes, query: searchQuery }, promptOf, searchText), cull.byHash),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scopeImages, usage, scope, activeTypes.join(","), searchQuery, cull.byHash, promptOf, searchText],
  );

  // Details of the selection (chat context, cull tab) follow in a deferred
  // render, so the click itself only has to move the frame in the raster.
  const detailHash = useDeferredValue(selectedHash);
  const selectedCull = detailHash ? cull.byHash.get(detailHash) : undefined;

  // Tell the chat which image is selected, with its file in the agent's view.
  const selectedImage = useMemo(() => (detailHash ? all.find((img) => img.hash === detailHash) : undefined), [all, detailHash]);
  const selectedUses = detailHash ? usage.get(detailHash) : undefined;
  useEffect(() => {
    if (!onChatImageChange) return;
    if (!selectedImage) {
      onChatImageChange(null);
      return;
    }
    let current = true;
    const report = (resolved: { path: string; mapped: boolean } | null) => {
      if (current) {
        onChatImageChange({
          hash: selectedImage.hash,
          filename: selectedImage.filename,
          agentPath: resolved?.path ?? null,
          agentPathUnmapped: resolved ? !resolved.mapped : undefined,
          uses: selectedUses ?? [],
          cull: selectedCull,
        });
      }
    };
    invoke<{ path: string; mapped: boolean }>("resolve_agent_path", { path: selectedImage.path })
      .then(report)
      .catch(() => report(null));
    return () => { current = false; };
  }, [onChatImageChange, selectedImage, selectedUses, selectedCull]);
  useEffect(() => () => onChatImageChange?.(null), [onChatImageChange]);
  const cullTabs = useMemo<SidePanelTab[]>(
    () => cull.enabled ? [{ id: "cull", label: "cull", icon: Aperture, render: () => <CullDetails info={selectedCull} hasSelection={!!detailHash} /> }] : [],
    [cull.enabled, selectedCull, detailHash],
  );
  usePublishSidePanelTabs("images-page", cullTabs);

  function changeSort(next: PageSort) {
    setSort(next);
    store(SORT_KEY, next);
  }

  function toggleType(type: string) {
    setTypes((prev) => (prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]));
  }

  function navigateToUse(use: ImageUse) {
    if (use.type === "story") {
      onNavigate("story");
      return;
    }
    const view = ENTITY_TYPE_META[use.type]?.view;
    if (view) onNavigateToEntity(view, use.entityId);
  }

  // Schreibt die Bildliste eines Eintrags (wie useEntityCrud.saveImages) und
  // lädt die Story neu; der Rückwärts-Index und damit "Verwendet bei" folgen.
  async function saveEntityImages(img: PoolImage, entity: Entity, next: string[]) {
    setKeptHash(img.hash);
    setSaving(true);
    setSaveError(null);
    setCopyError(null);
    try {
      await invoke("update_entity", { path: storyPath, entity: { ...entity, images: next }, base: entity });
      await onReload();
      return true;
    } catch (e) {
      setSaveError(String(e));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function assign(img: PoolImage, entity: Entity) {
    if (!await saveEntityImages(img, entity, attachImage(entity.images ?? [], img.hash))) return;
    try {
      if (await copyImageToStoryIfEnabled(storyPath, imagePoolPath, img.hash)) await reloadStoryImages();
    } catch (error) {
      setCopyError(String(error));
    }
  }

  // A freshly added image is selected and stays visible, even under a scope
  // it does not belong to (it is unused until it gets assigned).
  async function showImported(imported: PoolImage[]) {
    await reloadStoryImages();
    const last = imported[imported.length - 1];
    setArchivedOnly(false);
    setSelectedHash(last.hash);
    setKeptHash(last.hash);
  }

  function entityOf(use: ImageUse): Entity | undefined {
    return entities.find((e) => e.type === use.type && e.id === use.entityId);
  }

  function detach(img: PoolImage, use: ImageUse) {
    const entity = entityOf(use);
    if (entity) void saveEntityImages(img, entity, detachImage(entity.images ?? [], img.hash));
  }

  function makeCover(img: PoolImage, use: ImageUse) {
    const entity = entityOf(use);
    if (entity) void saveEntityImages(img, entity, makeCoverImage(entity.images ?? [], img.hash));
  }

  function openLarge(hash: string) {
    const index = shown.findIndex((img) => img.hash === hash);
    if (index >= 0) setLargeIndex(index);
  }

  if (!imagePoolPath && all.length === 0) {
    return (
      <div className="p-6 space-y-3">
        <p className="text-sm text-ink-muted">{t("images.noPoolSelected")}</p>
        <button
          onClick={() => void onPickImagePool()}
          className="inline-flex items-center gap-2 text-sm border border-line hover:border-line-strong rounded px-3 py-1.5 text-ink"
        >
          <FolderOpen size={14} /> {t("images.choosePoolFolder")}
        </button>
        <div>
          <ImportImageButton storyPath={storyPath} onImported={showImported} onError={setImportError} />
        </div>
        {importError && <p className="text-xs text-red-400">{importError}</p>}
      </div>
    );
  }

  const filtered = searchQuery.trim() !== "" || activeTypes.length > 0 || cullFilterActive(activeCullFilter);
  const emptyText = !loaded
    ? progress ?? t("images.loading")
    : filtered
      ? t("images.noMatches")
      : scope === "story"
        ? t("images.noStoryImages")
        : scope === "unused"
          ? t("images.noUnusedImages")
          : t("images.emptyPool");

  const chipClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 text-xs rounded-full border px-2.5 py-0.5 ${
      active ? "border-ink text-ink bg-surface-1" : "border-line text-ink-muted hover:text-ink hover:border-line-strong"
    }`;

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="shrink-0 border-b border-line px-4 py-2 space-y-2">
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="text-sm font-semibold text-ink">{t("nav.images")}</h1>
          <div className="inline-flex rounded-md border border-line p-0.5 text-xs">
            {SCOPE_ORDER.map((value) => (
              <button
                key={value}
                onClick={() => changeScope(value)}
                className={`px-2.5 py-1 rounded ${scope === value ? "bg-surface-1 text-ink" : "text-ink-muted hover:text-ink"}`}
              >
                {t("images.scopeCount", { label: t(`imageScope.${value}`), formatted: number.format(scopeCounts[value]) })}
              </button>
            ))}
          </div>

          <label className="relative flex-1 min-w-40 max-w-xs">
            <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-ink-faint pointer-events-none" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && query) {
                  e.preventDefault();
                  setQuery("");
                }
              }}
              placeholder={t(cull.enabled ? "images.searchPlaceholderCull" : "images.searchPlaceholder")}
              aria-label={t("images.search")}
              className="w-full text-xs bg-surface-1 border border-line rounded pl-7 pr-7 py-1.5 text-ink placeholder:text-ink-faint outline-none focus:border-line-strong"
            />
            {query && (
              <button
                onClick={() => setQuery("")}
                title={t("entryList.clearSearch")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink"
              >
                <X size={13} />
              </button>
            )}
          </label>

          <Dropdown
            value={activeSort}
            options={[...SORT_ORDER, ...(cull.enabled ? CULL_SORT_ORDER : [])].map((value) => ({ value, label: t(`imageSort.${value}`) }))}
            onChange={(value) => changeSort(value as PageSort)}
            aria-label={t("entryList.sortBy", { order: t(`imageSort.${activeSort}`) })}
            showEmptyOption={false}
            className="w-52 max-w-full"
          />

          <ImportImageButton storyPath={storyPath} onImported={showImported} onError={setImportError} />

          {loaded && !error && missing > 0 && (
            <span className="text-xs text-amber-500" title={t("images.missingTip")}>
              {t("images.missing", { count: missing, formatted: number.format(missing) })}
            </span>
          )}
          {error && <span className="text-xs text-red-400 truncate">{error}</span>}
          {copyError && <span role="status" className="text-xs text-red-400 truncate" title={copyError}>{t("images.copyWarning", { detail: copyError })}</span>}
          {saveError && <span className="text-xs text-red-400 truncate" title={saveError}>{t("images.saveError", { detail: saveError })}</span>}
          {importError && <span role="status" className="text-xs text-red-400 truncate" title={importError}>{importError}</span>}
        </div>

        {cull.enabled && (
          <CullFilterBar
            projects={cull.data?.projects ?? []}
            collections={cull.data?.collections ?? []}
            projectCounts={cullCounts.projects}
            collectionCounts={cullCounts.collections}
            filter={cullFilter}
            onChange={setCullFilter}
            archivedOnly={archivedOnly}
            onToggleArchive={scope === "story" ? undefined : () => {
              setKeptHash(null);
              setArchivedOnly((previous) => !previous);
            }}
            onRefresh={() => void cull.reload()}
            loading={cull.loading}
            error={cull.error}
            usage={cullUsage}
          />
        )}

        {/* Zweite Zeile ist immer da (auch ohne Typ-Schalter), damit die
            Trefferzahl rechts einen festen Platz hat und beim Filtern nichts
            springt. */}
        <div className="flex items-center gap-1.5 flex-wrap min-h-6">
          {scope !== "unused" && availableTypes.length > 0 && (
            <>
            <button onClick={() => setTypes([])} className={chipClass(activeTypes.length === 0)}>
              {t("images.allTypes")}
            </button>
            {availableTypes.map(([type, label]) => {
              const meta = ENTITY_TYPE_META[type];
              const Icon = meta?.icon ?? Home;
              return (
                <button key={type} onClick={() => toggleType(type)} className={chipClass(activeTypes.includes(type))}>
                  <Icon size={12} className={meta?.color ?? "text-ink-secondary"} />
                  {t(label)}
                  <span className="text-ink-faint">{number.format(typeCounts.get(type) ?? 0)}</span>
                </button>
              );
            })}
            </>
          )}
          <span className="ml-auto text-xs text-ink-muted tabular-nums">
            {!loaded
              ? "…"
              : filtered
                ? t("images.filteredCount", { count: scopeCounts[scope], shown: number.format(shown.length), total: number.format(scopeCounts[scope]) })
                : t("images.count", { count: shown.length, formatted: number.format(shown.length) })}
          </span>
        </div>
      </div>

      <div className="flex-1 min-h-0">
        <ImageDropArea storyPath={storyPath} onImported={showImported} onError={setImportError}>
        <ImageBrowser
          images={shown}
          usage={usage}
          selectedHash={selectedHash}
          onSelect={setSelectedHash}
          onOpenLarge={openLarge}
          onNavigateToUse={navigateToUse}
          onDetachUse={saving ? undefined : detach}
          onMakeCoverUse={saving ? undefined : makeCover}
          previewExpanded={assignOpen}
          previewExtra={(img, focusGrid) => {
            const closeAssign = () => {
              setAssignOpen(false);
              focusGrid();
            };
            return (
              <div className={assignOpen ? "flex-1 min-h-0 flex flex-col gap-2" : "space-y-3"}>
                <div hidden={assignOpen}>
                  <ImageNotes key={storyPath} storyPath={storyPath} hash={img.hash} drafts={memory.noteDrafts} writes={memory.noteWrites} reloadSignal={reloadSignal} />
                </div>
                {/* Umschalter: öffnet die Suche und schließt sie wieder. */}
                <button
                  type="button"
                  onClick={() => (assignOpen ? closeAssign() : setAssignOpen(true))}
                  aria-expanded={assignOpen}
                  className={`self-start shrink-0 text-xs border rounded px-2.5 py-1 inline-flex items-center gap-1.5 ${
                    assignOpen ? "border-line-strong bg-surface-1 text-ink" : "border-line hover:border-line-strong text-ink"
                  }`}
                >
                  {assignOpen ? <X size={12} /> : <Plus size={12} />}
                  {t(assignOpen ? "images.doneAssigning" : "images.assign")}
                </button>
                {assignOpen && (
                  <AssignSearch
                    entities={entities}
                    linked={new Set((usage.get(img.hash) ?? []).map((use) => linkKey(use.type, use.entityId)))}
                    busy={saving}
                    onAssign={(entity) => void assign(img, entity)}
                    onClose={closeAssign}
                  />
                )}
              </div>
            );
          }}
          emptyText={error ? null : emptyText}
          autoFocus
          initialScrollTop={memory.scrollTop}
          onScrollChange={(top) => {
            memoryFor(storyPath).scrollTop = top;
          }}
        />
        </ImageDropArea>
      </div>

      {largeIndex !== null && (
        <GalleryLightbox
          images={shown.map((img) => img.hash)}
          resolve={(hash) => shown.find((img) => img.hash === hash)}
          initialIndex={largeIndex}
          onIndexChange={(index) => setSelectedHash(shown[index]?.hash ?? null)}
          onClose={() => setLargeIndex(null)}
        />
      )}
    </div>
  );
}
