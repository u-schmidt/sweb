import { useTranslation } from "react-i18next";
/** ImageBrowser — Raster links, große Vorschau rechts. Gemeinsam genutzt von
 *  der Bilder-Seite (ImagesPage) und dem Bild-Picker an einer Entität
 *  (ImagesSection): ein Klick wählt ein Bild nur aus und zeigt es groß, ohne
 *  es anzuhängen — so lassen sich ähnliche Bilder vor dem Anhängen
 *  unterscheiden. Die Vorschau zeigt außerdem, wo das Bild schon verwendet
 *  wird.
 *
 *  Tastatur (Fokus im Raster): Pfeiltasten wählen, Enter/Leertaste öffnet die
 *  Vollbildansicht. */

import { memo, useCallback, useMemo, useDeferredValue, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Crop, FolderSearch, Home, Image as ImageIcon, Maximize2, Star, X } from "lucide-react";
import { convertFileSrc, invoke } from "../runtime/tauri";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import type { ImageUse } from "../lib/imageUsage";
import type { PoolImage } from "../types";
import { useImageFrames } from "../hooks/useImageFrames";
import { DEFAULT_FRAME, focusFromClick } from "../lib/imageFrames";
import { FrameEditor } from "./ImageFrame";

// Diagramme vollständig zeigen; Weiß hält dunkle Linien und transparente
// Flächen auch im dunklen Theme lesbar. Rasterbilder behalten ihren Beschnitt.
export function imageAppearance(img: PoolImage, gallery = false): string {
  if (img.path.toLowerCase().endsWith(".svg")) {
    // SVGs mit reinem viewBox haben keine feste Pixelgröße. In der Galerie
    // brauchen sie deshalb eine explizite Fläche innerhalb des Flex-Containers.
    return gallery ? "w-[85vw] h-[80vh] object-contain bg-white" : "object-contain bg-white";
  }
  return gallery ? "object-contain" : "object-cover";
}

interface Props {
  images: PoolImage[];
  usage: Map<string, ImageUse[]>;
  selectedHash: string | null;
  onSelect: (hash: string) => void;
  onOpenLarge: (hash: string) => void;
  // Fehlt im Picker: dort führen die Einträge nirgendwohin (der Dialog
  // würde sonst mitten im Anhängen verlassen).
  onNavigateToUse?: (use: ImageUse) => void;
  // Zusätzliche Knöpfe unter der Vorschau, z.B. "Anhängen" im Picker. Nach
  // einem Klick geht der Fokus zurück ins Raster.
  actions?: (img: PoolImage) => ReactNode;
  // Weiterer Bereich unter den Knöpfen, der den Fokus selbst verwaltet (z.B.
  // die Zuordnen-Suche mit eigenem Eingabefeld). `focusGrid` gibt den Fokus
  // ans Raster zurück, wenn der Bereich fertig ist.
  previewExtra?: (img: PoolImage, focusGrid: () => void) => ReactNode;
  // Feste Aufteilung der Vorschau, solange `previewExtra` viel Platz braucht
  // (Zuordnen-Suche): Bild oben in fester Höhe, darunter füllt der Bereich den
  // Rest, "Verwendet bei" bekommt eine feste Höhe. So hängt keine Größe vom
  // Inhalt ab, und beim Tippen in die Suche verschiebt sich nichts.
  previewExpanded?: boolean;
  // Aktionen je Zeile in "Verwendet bei" (Bilder-Seite). Fehlen sie, ist die
  // Liste nur zum Lesen (Picker).
  onDetachUse?: (img: PoolImage, use: ImageUse) => void;
  onMakeCoverUse?: (img: PoolImage, use: ImageUse) => void;
  // Markierung auf einer Kachel, z.B. "Angehängt" im Picker.
  isMarked?: (img: PoolImage) => boolean;
  markLabel?: string;
  emptyText: ReactNode;
  autoFocus?: boolean;
  // Scrollposition des Rasters über einen Seitenwechsel hinweg (Bilder-Seite):
  // wird einmal wiederhergestellt, sobald Bilder da sind.
  initialScrollTop?: number;
  onScrollChange?: (top: number) => void;
}

export default function ImageBrowser({
  images,
  usage,
  selectedHash,
  onSelect,
  onOpenLarge,
  onNavigateToUse,
  actions,
  previewExtra,
  previewExpanded = false,
  onDetachUse,
  onMakeCoverUse,
  isMarked,
  markLabel,
  emptyText,
  autoFocus = false,
  initialScrollTop,
  onScrollChange,
}: Props) {
  const { t } = useTranslation();
  const gridRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollRestored = useRef(false);
  const hasImages = images.length > 0;
  const selectedIndex = images.findIndex((img) => img.hash === selectedHash);
  // The frame on the tile follows a click at once; the large preview (full
  // image, details, "Verwendet bei") catches up in a second, interruptible
  // render, so the click never waits for it.
  const previewHash = useDeferredValue(selectedHash);
  const selected = images.find((img) => img.hash === previewHash) ?? null;

  // Fokus erst setzen, wenn das Raster existiert — beim Öffnen lädt der
  // Pool oft noch, dann gibt es zunächst nur den Ladehinweis.
  useEffect(() => {
    if (autoFocus && hasImages) gridRef.current?.focus({ preventScroll: true });
  }, [autoFocus, hasImages]);

  useLayoutEffect(() => {
    if (scrollRestored.current || !hasImages) return;
    scrollRestored.current = true;
    if (initialScrollTop && scrollRef.current) scrollRef.current.scrollTop = initialScrollTop;
  }, [hasImages, initialScrollTop]);

  // Ausgewählte Kachel sichtbar halten (Tastaturnavigation, Rückkehr aus
  // der Vollbildansicht). Nach einem Mausklick ist sie schon sichtbar — und
  // scrollIntoView kostet in WebKit bei großen Rastern über 100 ms.
  const clickedHash = useRef<string | null>(null);
  useEffect(() => {
    if (selectedIndex < 0 || !selectedHash) return;
    if (clickedHash.current === selectedHash) {
      clickedHash.current = null;
      return;
    }
    const tile = gridRef.current?.querySelector<HTMLElement>(`[data-hash="${CSS.escape(selectedHash)}"]`);
    tile?.scrollIntoView({ block: "nearest" });
  }, [selectedHash, selectedIndex]);

  // The raster is rebuilt only when what it shows changes, not on every
  // render of the page around it (e.g. each keystroke in the search field);
  // within it, each tile re-renders only when its own props change, so a new
  // selection touches two tiles instead of the whole raster.
  const selectedHashRef = useRef(selectedHash);
  selectedHashRef.current = selectedHash;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onOpenLargeRef = useRef(onOpenLarge);
  onOpenLargeRef.current = onOpenLarge;
  const selectTile = useCallback((hash: string) => {
    // Only a real change runs the effect that would clear the mark.
    clickedHash.current = hash === selectedHashRef.current ? null : hash;
    onSelectRef.current(hash);
    gridRef.current?.focus({ preventScroll: true });
  }, []);
  const openTile = useCallback((hash: string) => onOpenLargeRef.current(hash), []);
  const usedTitle = useCallback((count: number) => t("imageBrowser.usedCount", { count }), [t]);
  const tiles = useMemo(
    () =>
      images.map((img) => (
        <Tile
          key={img.hash}
          img={img}
          selected={img.hash === selectedHash}
          marked={isMarked?.(img) ?? false}
          markLabel={markLabel}
          uses={usage.get(img.hash)?.length ?? 0}
          usedTitle={usedTitle}
          onSelect={selectTile}
          onOpenLarge={openTile}
        />
      )),
    [images, usage, selectedHash, isMarked, markLabel, usedTitle, selectTile, openTile],
  );

  function columns(): number {
    const grid = gridRef.current;
    if (!grid) return 1;
    return Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (images.length === 0) return;
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns(), ArrowUp: -columns() };
    if (e.key in step) {
      e.preventDefault();
      const from = selectedIndex < 0 ? 0 : selectedIndex + step[e.key];
      const next = Math.min(images.length - 1, Math.max(0, from));
      onSelect(images[next].hash);
    } else if ((e.key === "Enter" || e.key === " ") && selected) {
      e.preventDefault();
      onOpenLarge(selected.hash);
    }
  }

  return (
    <div className="flex h-full min-h-0">
      <div
        ref={scrollRef}
        onScroll={onScrollChange ? (e) => onScrollChange(e.currentTarget.scrollTop) : undefined}
        className="flex-1 min-w-0 min-h-0 overflow-auto p-3"
      >
        {images.length === 0 ? (
          <div className="p-3 text-sm text-ink-muted">{emptyText}</div>
        ) : (
          <div
            ref={gridRef}
            tabIndex={0}
            onKeyDown={onKeyDown}
            className="grid gap-2 outline-none"
            style={{ gridTemplateColumns: "repeat(auto-fill, minmax(104px, 1fr))" }}
          >
            {tiles}
          </div>
        )}
      </div>

      <aside className="w-[min(46%,560px)] shrink-0 border-l border-line flex flex-col min-h-0">
        {selected ? (
          <Preview
            img={selected}
            uses={usage.get(selected.hash) ?? []}
            onOpenLarge={() => onOpenLarge(selected.hash)}
            onNavigateToUse={onNavigateToUse}
            actions={actions?.(selected)}
            extra={previewExtra?.(selected, () => gridRef.current?.focus({ preventScroll: true }))}
            expanded={previewExpanded}
            onDetachUse={onDetachUse ? (use) => onDetachUse(selected, use) : undefined}
            onMakeCoverUse={onMakeCoverUse ? (use) => onMakeCoverUse(selected, use) : undefined}
            // Nach einem Knopf (Anhängen, Entfernen …) zurück ins Raster —
            // sonst löst die nächste Enter-Taste denselben Knopf noch einmal aus.
            onActionDone={() => gridRef.current?.focus({ preventScroll: true })}
          />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-ink-faint text-sm p-6 text-center">
            <ImageIcon size={28} />
            {t("imageBrowser.selectImage")}
          </div>
        )}
      </aside>
    </div>
  );
}

const Tile = memo(function Tile({
  img,
  selected,
  marked,
  markLabel,
  uses,
  usedTitle,
  onSelect,
  onOpenLarge,
}: {
  img: PoolImage;
  selected: boolean;
  marked: boolean;
  markLabel?: string;
  uses: number;
  usedTitle: (count: number) => string;
  onSelect: (hash: string) => void;
  onOpenLarge: (hash: string) => void;
}) {
  return (
    <button
      data-hash={img.hash}
      type="button"
      tabIndex={-1}
      onClick={() => onSelect(img.hash)}
      onDoubleClick={() => onOpenLarge(img.hash)}
      title={img.filename}
      // No colour transition: the frame should switch with the click, on the
      // new tile and the old one alike.
      className={`relative aspect-square rounded-md overflow-hidden border-2 ${
        selected ? "border-ink" : marked ? "border-ink-muted" : "border-transparent hover:border-line-strong"
      }`}
    >
      <img
        src={convertFileSrc(img.thumb_path)}
        alt={img.filename}
        loading="lazy"
        decoding="async"
        className={`h-full w-full ${imageAppearance(img)}`}
      />
      {marked && markLabel && (
        <span className="absolute top-1 left-1 text-[10px] uppercase bg-zinc-100 text-zinc-900 px-1.5 py-0.5 rounded font-medium">
          {markLabel}
        </span>
      )}
      {uses > 0 && (
        <span
          className="absolute bottom-1 right-1 min-w-5 h-5 px-1 rounded-full bg-black/65 text-white text-[10px] font-medium inline-flex items-center justify-center"
          title={usedTitle(uses)}
        >
          {uses}
        </span>
      )}
    </button>
  );
});

function Preview({
  img,
  uses,
  onOpenLarge,
  onNavigateToUse,
  actions,
  onActionDone,
  extra,
  onDetachUse,
  onMakeCoverUse,
  expanded,
}: {
  expanded: boolean;
  img: PoolImage;
  uses: ImageUse[];
  onOpenLarge: () => void;
  onNavigateToUse?: (use: ImageUse) => void;
  actions?: ReactNode;
  onActionDone: () => void;
  extra?: ReactNode;
  onDetachUse?: (use: ImageUse) => void;
  onMakeCoverUse?: (use: ImageUse) => void;
}) {
  const { t, i18n } = useTranslation();
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [revealError, setRevealError] = useState<string | null>(null);
  useEffect(() => {
    setSize(null);
    setRevealError(null);
  }, [img.hash]);

  // Framing: while on, a click into the image sets its focus point instead of
  // opening the full-screen view. Stays on while browsing to the next image.
  const { frames, setFrame } = useImageFrames();
  const isSvg = img.path.toLowerCase().endsWith(".svg");
  const canFrame = setFrame !== null && !isSvg;
  const [framing, setFraming] = useState(false);
  const frame = frames.get(img.hash) ?? DEFAULT_FRAME;
  const imgRef = useRef<HTMLImageElement>(null);
  // Where the image sits inside the preview, for the focus marker.
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = imgRef.current;
    if (!el || !framing) return;
    const measure = () => setBox({ left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [framing, img.hash, size]);

  function setFocusAt(e: ReactMouseEvent<HTMLImageElement>) {
    if (!setFrame) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const focus = focusFromClick(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
    setFrame(img.hash, { focus, zoom: frame.zoom }).catch((error) => setRevealError(String(error)));
  }

  async function reveal() {
    setRevealError(null);
    try {
      await invoke("reveal_image", { path: img.path });
    } catch (error) {
      setRevealError(String(error));
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={framing && canFrame ? undefined : onOpenLarge}
        title={framing && canFrame ? t("imageFrame.clickToSetFocus") : t("imageBrowser.openFullScreen")}
        className={`group relative ${expanded ? "h-[32%] shrink-0" : "flex-1 min-h-0"} flex items-center justify-center bg-surface-1 p-3 ${framing && canFrame ? "cursor-crosshair" : "cursor-zoom-in"}`}
      >
        <img
          key={img.hash}
          ref={imgRef}
          src={convertFileSrc(img.path)}
          alt={img.filename}
          decoding="async"
          onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          onClick={framing && canFrame ? setFocusAt : undefined}
          className={`max-w-full max-h-full object-contain rounded ${isSvg ? "bg-white w-full h-full" : ""}`}
        />
        {framing && canFrame && box && (
          <span
            aria-hidden
            className="absolute w-5 h-5 -ml-2.5 -mt-2.5 rounded-full border-2 border-white ring-1 ring-black/70 pointer-events-none"
            style={{ left: box.left + (box.width * frame.focus[0]) / 100, top: box.top + (box.height * frame.focus[1]) / 100 }}
          />
        )}
        {!(framing && canFrame) && (
          <span className="absolute top-2 right-2 rounded bg-black/50 text-white p-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
            <Maximize2 size={14} />
          </span>
        )}
      </button>

      <div
        className={`border-t border-line p-4 ${
          expanded ? "flex-1 min-h-0 flex flex-col gap-3" : "shrink-0 space-y-3 max-h-[45%] overflow-auto"
        }`}
      >
        <div className="shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-sm text-ink truncate" title={img.filename}>
              {img.filename}
            </span>
            <button
              type="button"
              onClick={() => void reveal()}
              title={t("imageBrowser.revealInFinder")}
              aria-label={t("imageBrowser.revealInFinder")}
              className="shrink-0 p-1 rounded text-ink-faint hover:text-ink hover:bg-surface-2"
            >
              <FolderSearch size={13} />
            </button>
            {canFrame && (
              <button
                type="button"
                onClick={() => setFraming((on) => !on)}
                title={t("imageFrame.toggle")}
                aria-label={t("imageFrame.toggle")}
                aria-pressed={framing}
                className={`shrink-0 p-1 rounded hover:bg-surface-2 ${framing ? "text-sky-400" : frames.has(img.hash) ? "text-ink-secondary" : "text-ink-faint hover:text-ink"}`}
              >
                <Crop size={13} />
              </button>
            )}
          </div>
          {revealError && <div role="status" className="text-xs text-red-400 truncate" title={revealError}>{revealError}</div>}
          <div className="text-xs text-ink-muted">
            {new Date(img.created_at * 1000).toLocaleString(i18n.resolvedLanguage, { dateStyle: "medium", timeStyle: "short" })}
            {size ? ` · ${size.w} × ${size.h}` : ""}
          </div>
        </div>

        {framing && canFrame && <FrameEditor hash={img.hash} src={convertFileSrc(img.thumb_path)} />}

        {actions && (
          <div className="shrink-0 flex flex-wrap gap-2" onClick={onActionDone}>
            {actions}
          </div>
        )}

        {expanded ? <div className="flex-1 min-h-0 flex flex-col">{extra}</div> : extra}

        <div className={expanded ? "shrink-0 h-28 overflow-auto" : ""}>
          <div className="text-[11px] uppercase tracking-wide text-ink-faint mb-1.5">{t("imageBrowser.usedBy")}</div>
          {uses.length === 0 ? (
            <div className="text-sm text-ink-muted">{t("imageBrowser.unused")}</div>
          ) : (
            <ul className="space-y-0.5">
              {uses.map((use) => (
                <li key={`${use.type}:${use.entityId}`}>
                  <UseRow use={use} onNavigate={onNavigateToUse} onDetach={onDetachUse} onMakeCover={onMakeCoverUse} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}

function UseRow({
  use,
  onNavigate,
  onDetach,
  onMakeCover,
}: {
  use: ImageUse;
  onNavigate?: (use: ImageUse) => void;
  onDetach?: (use: ImageUse) => void;
  onMakeCover?: (use: ImageUse) => void;
}) {
  const { t } = useTranslation();
  const meta = ENTITY_TYPE_META[use.type];
  const Icon = meta?.icon ?? Home;
  const typeLabel = t(use.type === "story" ? "nav.story" : `entity.${use.type}`, { defaultValue: use.type });
  const content = (
    <>
      <Icon size={13} className={`shrink-0 ${meta?.color ?? "text-ink-secondary"}`} />
      <span className="truncate text-ink">{use.title}</span>
      <span className="shrink-0 text-xs text-ink-faint">{typeLabel}</span>
      {use.cover && (
        <span className="shrink-0 inline-flex items-center gap-0.5 text-[10px] uppercase text-amber-500" title={t("imageBrowser.coverTip")}>
          <Star size={10} /> Cover
        </span>
      )}
    </>
  );
  const iconButton = "shrink-0 p-1 rounded text-ink-faint hover:text-ink hover:bg-surface-2 opacity-0 group-hover:opacity-100 focus:opacity-100";
  return (
    <div className="group flex items-center gap-1 rounded hover:bg-surface-1">
      {onNavigate ? (
        <button
          type="button"
          onClick={() => onNavigate(use)}
          title={t("imageBrowser.openEntry")}
          className="flex-1 min-w-0 flex items-center gap-2 text-sm text-left py-1 px-1.5"
        >
          {content}
        </button>
      ) : (
        <div className="flex-1 min-w-0 flex items-center gap-2 text-sm py-1 px-1.5">{content}</div>
      )}
      {onMakeCover && !use.cover && (
        <button type="button" onClick={() => onMakeCover(use)} title={t("imageBrowser.setEntryCover")} className={iconButton}>
          <Star size={13} />
        </button>
      )}
      {onDetach && (
        <button type="button" onClick={() => onDetach(use)} title={t("imageBrowser.detachFromEntry")} className={`${iconButton} hover:text-red-400`}>
          <X size={13} />
        </button>
      )}
    </div>
  );
}
