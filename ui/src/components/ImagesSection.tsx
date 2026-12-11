import { useTranslation } from "react-i18next";
/** ImagesSection — zeigt verknüpfte Bilder einer Entität (über Content-Hashes in
 *  `images: []`), erlaubt das Hinzufügen aus dem Bild-Pool und das Entfernen.
 *  Wiederverwendbar für Character + Location + Story.
 *
 *  Bild-Anzeige: Der Pool-Pfad kommt aus den Settings. Ein lokaler Dateipfad
 *  wird per `convertFileSrc` in eine Tauri-Asset-URL gewandelt, damit die
 *  Webview das Bild laden kann. Hash -> Pfad wird über `list_images` aufgelöst.
 *  Kleine Anzeigegrößen (Raster, Picker) nutzen `thumb_path` statt `path` —
 *  sonst würde jede noch so kleine Vorschau das volle Originalbild laden.
 *
 *  Story-lokale Kopien: Ist "Bilder beim Import automatisch in den
 *  Story-Ordner kopieren" aktiv, landet beim Anhängen zusätzlich eine Kopie
 *  unter <story>/images/. `resolve()` bevorzugt diese Kopie vor dem
 *  Pool-Original — so bleibt die Story auch nutzbar, wenn der externe Pool
 *  später verschoben/entfernt wird.
 */

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { convertFileSrc } from "../runtime/tauri";
import { Image as ImageIcon, Plus, X, FolderOpen, Star, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import type { PoolImage } from "../types";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { OpenImageInBilderContext } from "../hooks/imagePoolContext";
import { useImagePool } from "../hooks/useImagePool";
import { copyImageToStoryIfEnabled } from "../lib/imageCopy";
import { useImageUsage } from "../hooks/useImageUsage";
import { ImageDropArea, ImportImageButton } from "./ImageImport";
import ImageBrowser, { imageAppearance } from "./ImageBrowser";
import { FramedImage } from "./ImageFrame";

interface Props {
  images: string[];
  imagePoolPath: string;
  storyPath: string;
  onChange: (hashes: string[]) => Promise<void> | void;
  onPickPool: () => Promise<void>;
  onLoading: (msg: string | null) => void;
  // Kompakte Variante: großes Portrait-Cover + kleines Thumbnail-Raster
  // daneben (Rest über "+N", öffnet die Galerie statt des Pickers) statt
  // eigener Überschrift + volle Breite — für die Platzierung direkt neben
  // dem Seitenkopf.
  compact?: boolean;
  placeCover?: string | null;
  inheritedEventImages?: string[];
  // Hero-Variante: volle Breite, feste Banner-Höhe, Verlauf unten (Platz für
  // Titel-Overlay durch den Aufrufer) statt Raster daneben — für die
  // Story-Startseite. Schließt sich mit `compact` gegenseitig aus.
  hero?: boolean;
  // Kontext-Panel: the cover framed by the image's focus point -- a portrait
  // beside `aside` (a character's name and fields), or a wide strip for
  // everything else -- then up to four small thumbnails and a "+" that opens
  // the picker, where images are also removed or made the cover.
  panel?: "portrait" | "wide";
  // panel="portrait": shown to the right of the cover.
  aside?: ReactNode;
}

// Kompaktes Thumbnail-Raster: 4 Reihen x 2 Spalten (8 Zellen). Das Cover
// bekommt exakt dieselbe Höhe wie das volle Raster (4 Thumbnails + 3 Lücken)
// — sonst ist die Cover-Höhe willkürlich und passt optisch nicht zum Raster
// daneben. Erst wenn mehr Rest-Bilder da sind, als reinpassen, wird die
// letzte Zelle zur dedizierten "+N"-Kachel (öffnet die Galerie, nicht den
// Picker — so lässt sich auch ein Bild hinter "+N" noch als Cover festlegen).
const THUMB_PX = 64; // h-16/w-16
const GAP_PX = 8; // gap-2
const GRID_ROWS = 4;
const GRID_COLS = 2;
const COMPACT_GRID_CAP = GRID_ROWS * GRID_COLS;
const COVER_HEIGHT_PX = GRID_ROWS * THUMB_PX + (GRID_ROWS - 1) * GAP_PX;

export default function ImagesSection({
  images,
  imagePoolPath,
  storyPath,
  onChange,
  onPickPool,
  onLoading,
  compact = false,
  placeCover,
  inheritedEventImages,
  hero = false,
  panel,
  aside,
}: Props) {
  const { t } = useTranslation();
  const openInBilder = useContext(OpenImageInBilderContext);
  const { all, loaded, progress, error: loadError, resolve, reloadStoryImages } = useImagePool(imagePoolPath, storyPath, onLoading);
  const usage = useImageUsage();
  const [copyError, setCopyError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const error = copyError ? t("images.copyWarning", { detail: copyError }) : loadError;
  const [pickerOpen, setPickerOpen] = useState(false);
  // Im Picker ausgewähltes Bild (nur Vorschau, noch nicht angehängt).
  const [pickerHash, setPickerHash] = useState<string | null>(null);
  // Vollbild aus dem Picker heraus: Index in `all`.
  const [pickerLargeIndex, setPickerLargeIndex] = useState<number | null>(null);
  // Index innerhalb `images` (nicht Pool-Index!) — die Galerie zeigt nur die
  // dieser Entität zugeordneten Bilder, nicht den ganzen Pool.
  const [galleryIndex, setGalleryIndex] = useState<number | null>(null);

  // Escape schließt zuerst das Vollbild (das hat einen eigenen Handler),
  // erst danach den Picker.
  useEscapeKey(() => {
    if (pickerLargeIndex === null) setPickerOpen(false);
  });

  async function toggle(hash: string) {
    setCopyError(null);
    if (images.includes(hash)) {
      onChange(images.filter((h) => h !== hash));
      return;
    }
    onChange([...images, hash]);
    try {
      if (await copyImageToStoryIfEnabled(storyPath, imagePoolPath, hash)) await reloadStoryImages();
    } catch (error) {
      setCopyError(String(error));
    }
  }

  // A freshly added image is selected in the picker, ready to attach.
  async function showImported(imported: PoolImage[]) {
    await reloadStoryImages();
    setPickerHash(imported[imported.length - 1].hash);
  }

  function makeCover(hash: string) {
    if (images[0] === hash) return;
    const rest = images.filter((h) => h !== hash);
    onChange([hash, ...rest]);
  }

  const coverHash = images[0] ?? null;
  const restHashes = images.slice(1);

  const actionClass = "text-xs border border-line hover:border-line-strong text-ink rounded px-2.5 py-1 inline-flex items-center gap-1.5";
  // Fragment statt Verschachtelung: das Vollbild liegt NEBEN dem Picker-
  // Hintergrund, sonst würde ein Klick auf seinen Hintergrund bis zum
  // Picker-Hintergrund durchblubbern und auch den Picker schließen.
  const pickerModal = pickerOpen && (
    <>
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70"
      onClick={() => setPickerOpen(false)}
    >
      <div
        className="w-[min(1100px,92vw)] h-[85vh] border border-line-strong bg-surface-0 rounded-lg shadow-xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 flex items-center justify-between px-4 h-11 border-b border-line">
          <h3 className="text-sm font-semibold text-ink">{t("imagePicker.chooseFromPool")}</h3>
          <div className="flex items-center gap-2 min-w-0">
            {importError && <span role="status" className="text-xs text-red-400 truncate" title={importError}>{importError}</span>}
            <ImportImageButton storyPath={storyPath} onImported={showImported} onError={setImportError} />
            <button
              onClick={() => setPickerOpen(false)}
              className="text-xs text-ink-secondary hover:text-ink px-3 py-1.5 rounded"
            >
              {t("imagePicker.done")}
            </button>
            <button onClick={() => setPickerOpen(false)} className="text-ink-muted hover:text-ink" title={t("app.close")}>
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="flex-1 min-h-0">
          <ImageDropArea storyPath={storyPath} onImported={showImported} onError={setImportError}>
          <ImageBrowser
            images={all}
            usage={usage}
            selectedHash={pickerHash}
            onSelect={setPickerHash}
            onOpenLarge={(hash) => {
              const index = all.findIndex((img) => img.hash === hash);
              if (index >= 0) setPickerLargeIndex(index);
            }}
            isMarked={(img) => images.includes(img.hash)}
            markLabel={t("imagePicker.attached")}
            emptyText={
              !loaded
                ? progress ?? t("imagePicker.loading")
                : error
                  ? t("imagePicker.loadError", { detail: error })
                  : t("imagePicker.emptyPool")
            }
            actions={(img) =>
              images.includes(img.hash) ? (
                <>
                  <button onClick={() => toggle(img.hash)} className={actionClass}>
                    <X size={12} /> {t("imagePicker.remove")}
                  </button>
                  {images[0] !== img.hash && (
                    <button onClick={() => makeCover(img.hash)} className={actionClass}>
                      <Star size={12} /> {t("imagePicker.makeCover")}
                    </button>
                  )}
                </>
              ) : (
                <button
                  onClick={() => toggle(img.hash)}
                  className="text-xs bg-ink text-surface-0 hover:opacity-90 rounded px-2.5 py-1 inline-flex items-center gap-1.5 font-medium"
                >
                  <Plus size={12} /> {t("imagePicker.attach")}
                </button>
              )
            }
            autoFocus
          />
          </ImageDropArea>
        </div>
      </div>
    </div>
      {pickerLargeIndex !== null && (
        <GalleryLightbox
          images={all.map((img) => img.hash)}
          resolve={resolve}
          initialIndex={pickerLargeIndex}
          onIndexChange={(index) => setPickerHash(all[index]?.hash ?? null)}
          onClose={() => setPickerLargeIndex(null)}
        />
      )}
    </>
  );

  const galleryLightbox = galleryIndex !== null && (
    <GalleryLightbox
      images={images}
      resolve={resolve}
      initialIndex={galleryIndex}
      onClose={() => setGalleryIndex(null)}
      onMakeCover={makeCover}
      onOpenInBilder={openInBilder ?? undefined}
    />
  );

  if (hero) {
    return (
      <div className="relative w-full h-48 sm:h-64 rounded-xl overflow-hidden border border-line group bg-zinc-900">
        {/* Fester dunkler Hintergrund (nicht theme-abhängig) — der Titel von
            StoryPage wird als text-white über dieses Banner gelegt, egal ob
            gerade ein Cover-Foto, der "Bild fehlt"-Fallback oder (hier) noch
            gar kein Cover gewählt ist. Ohne festen Hintergrund würde der
            weiße Titel im Hell-Theme auf der leeren Fläche unsichtbar. */}
        {coverHash ? (
          (() => {
            const img = resolve(coverHash);
            return img ? (
              <FramedImage
                hash={img.hash}
                src={convertFileSrc(img.path)}
                alt={img.filename}
                onClick={() => setGalleryIndex(0)}
                className={`w-full h-full ${imageAppearance(img)} cursor-pointer`}
              />
            ) : (
              <div
                onClick={() => setGalleryIndex(0)}
                className="w-full h-full flex items-center justify-center text-zinc-600 cursor-pointer"
              >
                <ImageIcon size={32} />
              </div>
            );
          })()
        ) : (
          <button
            type="button"
            onClick={() => (imagePoolPath ? setPickerOpen(true) : onPickPool())}
            className="w-full h-full flex flex-col items-center justify-center gap-2 text-zinc-600 hover:text-zinc-400 transition-colors"
          >
            {imagePoolPath ? <Plus size={28} /> : <FolderOpen size={28} />}
            <span className="text-sm">{t("imagePicker.chooseCover")}</span>
          </button>
        )}

        {coverHash && (
          <>
            {/* Verlauf: Platz für ein Titel-Overlay, das der Aufrufer darüber legt. */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent pointer-events-none" />
            <button
              onClick={() => toggle(coverHash)}
              title={t("imagePicker.removeImage")}
              className="absolute top-2 right-2 bg-red-600 hover:bg-red-500 text-white rounded-full p-1.5 shadow opacity-0 group-hover:opacity-100 transition-opacity"
            >
              <X size={13} />
            </button>
            {imagePoolPath && (
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                title={t("imagePicker.addImage")}
                className="absolute top-2 right-11 bg-zinc-700 hover:bg-zinc-500 text-white rounded-full p-1.5 shadow opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <Plus size={13} />
              </button>
            )}
          </>
        )}

        {error && (
          <p className="absolute bottom-1 right-2 text-red-400 text-[10px]">{error}</p>
        )}
        {pickerModal}
        {galleryLightbox}
      </div>
    );
  }

  if (panel) {
    const shown = restHashes.slice(0, 4);
    const more = restHashes.length - shown.length;
    const add = () => (imagePoolPath ? setPickerOpen(true) : onPickPool());
    const addButton = (
      <button
        type="button"
        onClick={add}
        title={t(imagePoolPath ? "imagePicker.addImage" : "imagePicker.choosePool")}
        aria-label={t(imagePoolPath ? "imagePicker.addImage" : "imagePicker.choosePool")}
        className="h-8 w-8 shrink-0 flex items-center justify-center rounded-md border border-dashed border-line hover:border-ink-muted text-ink-faint hover:text-ink-secondary"
      >
        {imagePoolPath ? <Plus size={12} /> : <FolderOpen size={12} />}
      </button>
    );
    const thumb = (hash: string, index: number) => {
      const img = resolve(hash);
      return img ? (
        <FramedImage
          key={hash}
          hash={img.hash}
          src={convertFileSrc(img.thumb_path)}
          alt={img.filename}
          onClick={() => setGalleryIndex(index)}
          className={`h-8 w-8 shrink-0 ${imageAppearance(img)} rounded-md border border-line hover:border-ink-muted cursor-pointer`}
        />
      ) : (
        <div key={hash} onClick={() => setGalleryIndex(index)} className="h-8 w-8 shrink-0 flex items-center justify-center rounded-md border border-line text-ink-faint cursor-pointer">
          <ImageIcon size={11} />
        </div>
      );
    };
    const coverImg = coverHash ? resolve(coverHash) : undefined;
    const inheritedEventImage = !coverHash && inheritedEventImages?.map(resolve).find(Boolean);
    const cover = coverHash && (
      coverImg ? (
        panel === "portrait" ? (
          <FramedImage
            hash={coverImg.hash}
            src={convertFileSrc(coverImg.path)}
            alt={coverImg.filename}
            onClick={() => setGalleryIndex(0)}
            className="h-32 w-24 shrink-0 object-cover rounded-md border border-line hover:border-ink-muted cursor-pointer"
          />
        ) : (
          <FramedImage
            hash={coverImg.hash}
            src={convertFileSrc(coverImg.path)}
            alt={coverImg.filename}
            onClick={() => setGalleryIndex(0)}
            className="block h-28 w-full object-cover rounded-md border border-line hover:border-ink-muted cursor-pointer"
          />
        )
      ) : (
        <div onClick={() => setGalleryIndex(0)} className={`${panel === "portrait" ? "h-32 w-24" : "h-28 w-full"} rounded-md shrink-0 flex items-center justify-center border border-line text-ink-faint cursor-pointer`}>
          <ImageIcon size={16} />
        </div>
      )
    );
    const row = (
      <div className="flex items-center gap-1.5 flex-wrap">
        {shown.map((hash, i) => thumb(hash, i + 1))}
        {more > 0 && (
          <button
            type="button"
            onClick={() => setGalleryIndex(1 + shown.length)}
            title={t("imagePicker.moreImages", { count: more })}
            className="h-8 px-1.5 shrink-0 rounded-md border border-line hover:border-ink-muted text-[11px] text-ink-muted hover:text-ink"
          >
            +{more}
          </button>
        )}
        {addButton}
      </div>
    );
    return (
      <div className="space-y-1.5">
        {panel === "wide" && (inheritedEventImage ? (
          <figure className="space-y-1">
            <FramedImage hash={inheritedEventImage.hash} src={convertFileSrc(inheritedEventImage.thumb_path)} className="block h-28 w-full rounded-md border border-line object-cover" />
            <figcaption className="text-[10px] text-ink-muted">{t("imagePicker.inheritedFromScenes")}</figcaption>
          </figure>
        ) : cover)}
        {panel === "portrait" && (
          <div className="flex items-start gap-3">
            {cover}
            <div className="flex-1 min-w-0">{aside}</div>
          </div>
        )}
        {row}
        {error && <p className="text-red-400 text-[10px] break-words">{error}</p>}
        {pickerModal}
        {galleryLightbox}
      </div>
    );
  }

  if (compact) {
    // Zellen im Raster reichen nicht für alle Rest-Bilder -> die letzte Zelle
    // wird zur dedizierten "+N"-Kachel; sonst füllt sich das Raster einfach
    // mit so vielen echten Thumbnails, wie vorhanden sind (kein Leerlauf-Slot
    // erzwungen).
    const needsOverflowTile = restHashes.length > COMPACT_GRID_CAP;
    const realCount = needsOverflowTile ? COMPACT_GRID_CAP - 1 : restHashes.length;
    const visibleRest = restHashes.slice(0, realCount);
    const overflowCount = restHashes.length - realCount;
    const coverStyle = { height: COVER_HEIGHT_PX };
    const inherited = !coverHash && placeCover ? resolve(placeCover) : undefined;
    return (
      <div className="shrink-0">
        <div className="flex items-start gap-2">
          {coverHash ? (
            <div className="relative group shrink-0">
              {(() => {
                const img = resolve(coverHash);
                return img ? (
                  <FramedImage
                    hash={img.hash}
                    src={convertFileSrc(img.path)}
                    alt={img.filename}
                    onClick={() => setGalleryIndex(0)}
                    style={coverStyle}
                    className={`w-48 ${imageAppearance(img)} rounded-lg border border-line group-hover:border-ink-muted transition-colors cursor-pointer`}
                  />
                ) : (
                  <div
                    onClick={() => setGalleryIndex(0)}
                    style={coverStyle}
                    className="w-48 flex items-center justify-center rounded-lg border border-line bg-surface-1 text-ink-faint cursor-pointer"
                  >
                    <ImageIcon size={28} />
                  </div>
                );
              })()}
              <span className="absolute bottom-1.5 left-1.5 text-[10px] uppercase tracking-wide bg-zinc-900/80 text-zinc-300 px-1.5 py-0.5 rounded pointer-events-none">
                Cover
              </span>
              <button
                onClick={() => toggle(coverHash)}
                title={t("imagePicker.removeImage")}
                className="absolute -top-1.5 -right-1.5 bg-red-600 hover:bg-red-500 text-white rounded-full p-1 shadow opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <X size={11} />
              </button>
              {imagePoolPath && (
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  title={t("imagePicker.addImage")}
                  className="absolute -bottom-1.5 -right-1.5 bg-zinc-700 hover:bg-zinc-500 text-white rounded-full p-1.5 shadow transition-colors"
                >
                  <Plus size={13} />
                </button>
              )}
            </div>
          ) : (
            <div className="shrink-0 space-y-2">
              {inherited && (
                <figure className="w-48 space-y-1">
                  <FramedImage hash={inherited.hash} src={convertFileSrc(inherited.thumb_path)} className="h-32 w-full rounded-lg border border-line object-cover" />
                  <figcaption className="text-xs text-ink-muted">{t("imagePicker.inheritedFromPlace")}</figcaption>
                </figure>
              )}
              <button
                type="button"
                onClick={() => (imagePoolPath ? setPickerOpen(true) : onPickPool())}
                title={t(imagePoolPath ? "imagePicker.addImage" : "imagePicker.choosePool")}
                style={inherited ? undefined : coverStyle}
                className={`w-48 flex items-center justify-center gap-1.5 ${inherited ? "py-2" : "flex-col"} rounded-lg border border-dashed border-line-strong hover:border-ink-muted text-ink-faint hover:text-ink-secondary transition-colors`}
              >
                {imagePoolPath ? <Plus size={inherited ? 14 : 22} /> : <FolderOpen size={inherited ? 14 : 22} />}
                <span className="text-xs">{t("imagePicker.chooseCover")}</span>
              </button>
            </div>
          )}

          {(visibleRest.length > 0 || needsOverflowTile) && (
            <div className="grid grid-cols-2 gap-2 content-start">
              {visibleRest.map((hash, i) => {
                const img = resolve(hash);
                return (
                  <div key={hash} className="relative group">
                    {img ? (
                      <FramedImage
                        hash={img.hash}
                        src={convertFileSrc(img.thumb_path)}
                        alt={img.filename}
                        onClick={() => setGalleryIndex(1 + i)}
                        className={`h-16 w-16 ${imageAppearance(img)} rounded-lg border border-line group-hover:border-ink-muted transition-colors cursor-pointer`}
                      />
                    ) : (
                      <div
                        onClick={() => setGalleryIndex(1 + i)}
                        className="h-16 w-16 flex items-center justify-center rounded-lg border border-line bg-surface-1 text-ink-faint cursor-pointer"
                      >
                        <ImageIcon size={13} />
                      </div>
                    )}
                    <button
                      onClick={() => toggle(hash)}
                      title={t("imagePicker.removeImage")}
                      className="absolute -top-1.5 -right-1.5 bg-red-600 hover:bg-red-500 text-white rounded-full p-1 shadow opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <X size={10} />
                    </button>
                    <button
                      onClick={() => makeCover(hash)}
                      title={t("imagePicker.makeCover")}
                      className="absolute -bottom-1.5 -right-1.5 bg-zinc-700 hover:bg-zinc-500 text-white rounded-full p-1 shadow opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <Star size={10} />
                    </button>
                  </div>
                );
              })}

              {needsOverflowTile && (
                <button
                  type="button"
                  onClick={() => setGalleryIndex(1 + realCount)}
                  title={t("imagePicker.moreImages", { count: overflowCount })}
                  className="h-16 w-16 flex items-center justify-center rounded-lg border border-line hover:border-ink-muted text-ink-muted hover:text-ink-secondary text-xs transition-colors"
                >
                  +{overflowCount}
                </button>
              )}
            </div>
          )}
        </div>
        {error && <p className="text-red-400 text-xs mt-1.5 max-w-xs break-words">{error}</p>}
        {pickerModal}
        {galleryLightbox}
      </div>
    );
  }

  return (
    <div className="mt-6 relative z-10">
      <div className="flex items-center gap-2 mb-2">
        <h2 className="text-sm font-semibold text-ink-secondary uppercase tracking-wide">
          {t("imagePicker.imageCount", { count: images.length })}
        </h2>
        {!imagePoolPath ? (
          <button
            onClick={onPickPool}
            className="text-[11px] text-ink-muted hover:text-ink-secondary inline-flex items-center gap-1"
          >
            <FolderOpen size={11} />
            {t("imagePicker.choosePool")}
          </button>
        ) : (
          <button
            onClick={() => setPickerOpen(true)}
            className="text-[11px] text-ink-muted hover:text-ink-secondary inline-flex items-center gap-1"
          >
            <Plus size={11} />
            {t("imagePicker.add")}
          </button>
        )}
      </div>

      {error && <p className="text-red-400 text-xs mb-2">{error}</p>}

      {images.length === 0 ? (
        <p className="text-sm text-ink-faint">{t("imagePicker.noImages")}</p>
      ) : (
        <div className="space-y-3">
          {coverHash && (
            <div className="relative group">
              {(() => {
                const img = resolve(coverHash);
                return img ? (
                  <FramedImage
                    hash={img.hash}
                    src={convertFileSrc(img.path)}
                    alt={img.filename}
                    onClick={() => setGalleryIndex(0)}
                    className={`w-full max-h-72 ${imageAppearance(img)} rounded-lg border border-line group-hover:border-ink-muted transition-colors cursor-pointer`}
                  />
                ) : (
                  <div
                    onClick={() => setGalleryIndex(0)}
                    className="w-full h-48 flex items-center justify-center rounded-lg border border-line bg-surface-1 text-ink-faint cursor-pointer"
                  >
                    <ImageIcon size={20} />
                  </div>
                );
              })()}
              <div className="absolute bottom-2 left-2 flex items-center gap-1">
                <span className="text-[10px] uppercase tracking-wide bg-zinc-900/80 text-zinc-300 px-2 py-0.5 rounded">
                  Cover
                </span>
              </div>
              <button
                onClick={() => toggle(coverHash)}
                title={t("imagePicker.removeImage")}
                className="absolute top-2 right-2 bg-red-600 hover:bg-red-500 text-white rounded-full p-1.5 shadow opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {restHashes.length > 0 && (
            <div className="flex flex-wrap gap-3">
              {restHashes.map((hash, i) => {
                const img = resolve(hash);
                return (
                  <div key={hash} className="relative group">
                    {img ? (
                      <FramedImage
                        hash={img.hash}
                        src={convertFileSrc(img.thumb_path)}
                        alt={img.filename}
                        onClick={() => setGalleryIndex(1 + i)}
                        className={`h-20 w-20 ${imageAppearance(img)} rounded-lg border border-line group-hover:border-ink-muted transition-colors cursor-pointer`}
                      />
                    ) : (
                      <div
                        onClick={() => setGalleryIndex(1 + i)}
                        className="h-20 w-20 flex items-center justify-center rounded-lg border border-line bg-surface-1 text-ink-faint cursor-pointer"
                      >
                        <ImageIcon size={16} />
                      </div>
                    )}
                    <button
                      onClick={() => toggle(hash)}
                      title={t("imagePicker.removeImage")}
                      className="absolute -top-2 -right-2 bg-red-600 hover:bg-red-500 text-white rounded-full p-1 shadow opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <X size={12} />
                    </button>
                    <button
                      onClick={() => makeCover(hash)}
                      title={t("imagePicker.makeCover")}
                      className="absolute -bottom-2 -right-2 bg-zinc-700 hover:bg-zinc-500 text-white rounded-full p-1 shadow opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <Star size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {pickerModal}
      {galleryLightbox}
    </div>
  );
}

// GalleryLightbox — Vollbild-Viewer für eine Liste von Bildern, mit
// Pfeiltasten/Klick durchblätterbar. An einer Entität: nur deren Bilder (mit
// "Als Cover festlegen"). Auf der Bilder-Seite und im Picker: die gerade
// gezeigte Liste; `onIndexChange` hält dort die Auswahl im Raster mit.
//
// Nimmt beim Öffnen den Tastaturfokus und gibt ihn beim Schließen zurück —
// sonst würde das Raster dahinter (ImageBrowser) dieselben Pfeiltasten
// ebenfalls auswerten.
export function GalleryLightbox({
  images,
  resolve,
  initialIndex,
  onClose,
  onMakeCover,
  onOpenInBilder,
  onIndexChange,
}: {
  images: string[];
  resolve: (hash: string) => PoolImage | undefined;
  initialIndex: number;
  onClose: () => void;
  onMakeCover?: (hash: string) => void;
  onOpenInBilder?: (hash: string) => void;
  onIndexChange?: (index: number) => void;
}) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(initialIndex);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    rootRef.current?.focus({ preventScroll: true });
    return () => previous?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    onIndexChange?.(index);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setIndex((i) => (i + 1) % images.length);
      if (e.key === "ArrowLeft") setIndex((i) => (i - 1 + images.length) % images.length);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [images.length, onClose]);

  const hash = images[index];
  const img = hash ? resolve(hash) : undefined;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/90 outline-none"
      onClick={onClose}
    >
      <button
        onClick={onClose}
        title={t("app.close")}
        className="absolute top-4 right-4 text-zinc-400 hover:text-white"
      >
        <X size={24} />
      </button>

      {images.length > 1 && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            setIndex((i) => (i - 1 + images.length) % images.length);
          }}
          title={t("imagePicker.previousImage")}
          className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white bg-black/40 hover:bg-black/60 rounded-full p-2"
        >
          <ChevronLeft size={22} />
        </button>
      )}

      <div className="max-w-[85vw] max-h-[80vh] flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
        {img ? (
          <img
            src={convertFileSrc(img.path)}
            alt={img.filename}
            className={`max-w-[85vw] max-h-[80vh] ${imageAppearance(img, true)} rounded-lg`}
          />
        ) : (
          <div className="w-96 h-64 flex items-center justify-center rounded-lg bg-zinc-900 text-zinc-600">
            <ImageIcon size={32} />
          </div>
        )}
      </div>

      <div className="mt-3 text-xs text-zinc-400">
        {index + 1} / {images.length}
        {img ? ` · ${img.filename}` : ""}
      </div>

      <div className="flex items-center gap-2">
        {img && onOpenInBilder && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
              onOpenInBilder(img.hash);
            }}
            className="mt-2 text-xs border border-zinc-700 hover:border-zinc-500 text-zinc-300 hover:text-zinc-100 rounded px-2.5 py-1 inline-flex items-center gap-1.5"
          >
            <ExternalLink size={11} />
            {t("imagePicker.openInBilder")}
          </button>
        )}
        {hash && index !== 0 && onMakeCover && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onMakeCover(hash);
              setIndex(0);
            }}
            className="mt-2 text-xs border border-zinc-700 hover:border-zinc-500 text-zinc-300 hover:text-zinc-100 rounded px-2.5 py-1 inline-flex items-center gap-1.5"
          >
            <Star size={11} />
            {t("imagePicker.makeCover")}
          </button>
        )}
      </div>

      {images.length > 1 && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            setIndex((i) => (i + 1) % images.length);
          }}
          title={t("imagePicker.nextImage")}
          className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white bg-black/40 hover:bg-black/60 rounded-full p-2"
        >
          <ChevronRight size={22} />
        </button>
      )}
    </div>
  );
}
