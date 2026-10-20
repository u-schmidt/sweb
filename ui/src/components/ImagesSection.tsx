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

import { useEffect, useMemo, useState } from "react";
import { invoke, convertFileSrc, listen } from "../runtime/tauri";
import { Image as ImageIcon, Plus, X, FolderOpen, Star, ChevronLeft, ChevronRight } from "lucide-react";
import type { PoolImage } from "../types";
import { useEscapeKey } from "../hooks/useEscapeKey";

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
  // Hero-Variante: volle Breite, feste Banner-Höhe, Verlauf unten (Platz für
  // Titel-Overlay durch den Aufrufer) statt Raster daneben — für die
  // Story-Startseite. Schließt sich mit `compact` gegenseitig aus.
  hero?: boolean;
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

// Diagramme vollständig zeigen; Weiß hält dunkle Linien und transparente
// Flächen auch im dunklen Theme lesbar. Rasterbilder behalten ihren Beschnitt.
function imageAppearance(img: PoolImage, gallery = false): string {
  if (img.path.toLowerCase().endsWith(".svg")) {
    // SVGs mit reinem viewBox haben keine feste Pixelgröße. In der Galerie
    // brauchen sie deshalb eine explizite Fläche innerhalb des Flex-Containers.
    return gallery
      ? "w-[85vw] h-[80vh] object-contain bg-white"
      : "object-contain bg-white";
  }
  return gallery ? "object-contain" : "object-cover";
}

export default function ImagesSection({
  images,
  imagePoolPath,
  storyPath,
  onChange,
  onPickPool,
  onLoading,
  compact = false,
  hero = false,
}: Props) {
  const [pool, setPool] = useState<PoolImage[]>([]);
  const [storyImages, setStoryImages] = useState<PoolImage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Index innerhalb `images` (nicht Pool-Index!) — die Galerie zeigt nur die
  // dieser Entität zugeordneten Bilder, nicht den ganzen Pool.
  const [galleryIndex, setGalleryIndex] = useState<number | null>(null);

  useEscapeKey(() => setPickerOpen(false));

  async function loadPool() {
    if (!imagePoolPath) {
      setPool([]);
      setLoaded(true);
      return;
    }
    setLoaded(false);
    setError(null);
    onLoading("Lade Bild-Index…");
    try {
      const items = await invoke<PoolImage[]>("list_images", { poolPath: imagePoolPath });
      setPool(items);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoaded(true);
      onLoading(null);
    }
  }
  useEffect(() => {
    loadPool();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imagePoolPath, onLoading]);

  // Der Backend-Watcher beobachtet den Pool-Ordner live und feuert dieses
  // Event bei jeder Bild-Änderung (siehe watcher_loop in src-tauri/src/lib.rs)
  // — Pendant zu "story-changed" in App.tsx, nur eben pro ImagesSection-
  // Instanz statt zentral, weil der Pool-Index hier lokal gehalten wird.
  useEffect(() => {
    const unlisten = listen("image-pool-changed", () => {
      loadPool();
    });
    return () => {
      unlisten.then((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imagePoolPath]);

  // Story-lokale Kopien laden (siehe Datei-Kommentar oben). Unabhängig davon,
  // ob "automatisch kopieren" gerade an ist — vorhandene Kopien (z.B. aus
  // einer früheren Session) sollen immer bevorzugt aufgelöst werden.
  async function loadStoryImages() {
    if (!storyPath) {
      setStoryImages([]);
      return;
    }
    try {
      const items = await invoke<PoolImage[]>("list_story_images", { storyPath });
      setStoryImages(items);
    } catch {
      // Story-lokale Kopien sind ein Komfort-Feature — ein Fehler hier soll
      // die Pool-Auflösung nicht blockieren.
    }
  }
  useEffect(() => {
    loadStoryImages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storyPath]);

  // Neueste zuerst — Dateinamen im Pool sind oft Hashes, also keine sinnvolle
  // Sortierung von sich aus.
  const sortedPool = useMemo(
    () => [...pool].sort((a, b) => b.created_at - a.created_at),
    [pool]
  );

  // Story-lokale Kopie hat Vorrang vor dem Pool-Original (siehe Datei-Kommentar).
  function resolve(hash: string): PoolImage | undefined {
    return storyImages.find((p) => p.hash === hash) ?? pool.find((p) => p.hash === hash);
  }

  async function toggle(hash: string) {
    if (images.includes(hash)) {
      onChange(images.filter((h) => h !== hash));
      return;
    }
    onChange([...images, hash]);

    // "Bilder beim Import automatisch in den Story-Ordner kopieren": frisch
    // aus den Settings gelesen (nicht als Prop durchgereicht), damit eine
    // gerade erst im Settings-Screen geänderte Einstellung sofort greift,
    // ohne dass die App neu gestartet werden muss.
    if (!storyPath || !imagePoolPath) return;
    try {
      const settings = await invoke<{ auto_copy_images?: boolean }>("load_settings");
      if (settings.auto_copy_images) {
        await invoke("copy_image_to_story", { storyPath, poolPath: imagePoolPath, hash });
        await loadStoryImages();
      }
    } catch {
      // Kopieren ist ein Komfort-Feature — ein Fehler dabei soll das
      // Anhängen des Bilds (oben bereits passiert) nicht rückgängig machen.
    }
  }

  function makeCover(hash: string) {
    if (images[0] === hash) return;
    const rest = images.filter((h) => h !== hash);
    onChange([hash, ...rest]);
  }

  const coverHash = images[0] ?? null;
  const restHashes = images.slice(1);

  const pickerModal = pickerOpen && (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70"
      onClick={() => setPickerOpen(false)}
    >
      <div
        className="w-[40rem] max-w-[90vw] border border-line-strong bg-surface-1 rounded-lg shadow-xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-ink">Bild aus Pool wählen</h3>
          <button
            onClick={() => setPickerOpen(false)}
            className="text-ink-muted hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        {!loaded ? (
          <p className="text-sm text-ink-muted">Lade Pool…</p>
        ) : pool.length === 0 ? (
          <p className="text-sm text-ink-muted">
            Keine Bilder im Pool. Lege Bilder in den gewählten Ordner und öffne das Modal neu.
          </p>
        ) : (
          <div className="grid grid-cols-4 gap-3 max-h-[60vh] overflow-auto">
            {sortedPool.map((img) => {
              const selected = images.includes(img.hash);
              return (
                <button
                  key={img.hash}
                  type="button"
                  onClick={() => toggle(img.hash)}
                  className={`relative rounded-lg overflow-hidden border-2 transition-colors ${
                    selected
                      ? "border-ink"
                      : "border-line hover:border-ink-muted"
                  }`}
                  title={img.filename}
                >
                  <img
                    src={convertFileSrc(img.thumb_path)}
                    alt={img.filename}
                    className={`h-24 w-full ${imageAppearance(img)}`}
                  />
                  {selected && (
                    <span className="absolute inset-0 bg-surface-1/40 flex items-center justify-center">
                      <span className="text-[10px] uppercase bg-zinc-100 text-zinc-900 px-1.5 py-0.5 rounded font-medium">
                        Ausgewählt
                      </span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 mt-4">
          <button
            onClick={() => setPickerOpen(false)}
            className="text-xs text-ink-secondary hover:text-ink px-3 py-1.5 rounded"
          >
            Fertig
          </button>
        </div>
      </div>
    </div>
  );

  const galleryLightbox = galleryIndex !== null && (
    <GalleryLightbox
      images={images}
      resolve={resolve}
      initialIndex={galleryIndex}
      onClose={() => setGalleryIndex(null)}
      onMakeCover={makeCover}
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
              <img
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
            <span className="text-sm">Cover wählen</span>
          </button>
        )}

        {coverHash && (
          <>
            {/* Verlauf: Platz für ein Titel-Overlay, das der Aufrufer darüber legt. */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent pointer-events-none" />
            <button
              onClick={() => toggle(coverHash)}
              title="Bild entfernen"
              className="absolute top-2 right-2 bg-red-600 hover:bg-red-500 text-white rounded-full p-1.5 shadow opacity-0 group-hover:opacity-100 transition-opacity"
            >
              <X size={13} />
            </button>
            {imagePoolPath && (
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                title="Bild hinzufügen"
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
    return (
      <div className="shrink-0">
        <div className="flex items-start gap-2">
          {coverHash ? (
            <div className="relative group shrink-0">
              {(() => {
                const img = resolve(coverHash);
                return img ? (
                  <img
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
                title="Bild entfernen"
                className="absolute -top-1.5 -right-1.5 bg-red-600 hover:bg-red-500 text-white rounded-full p-1 shadow opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <X size={11} />
              </button>
              {imagePoolPath && (
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  title="Bild hinzufügen"
                  className="absolute -bottom-1.5 -right-1.5 bg-zinc-700 hover:bg-zinc-500 text-white rounded-full p-1.5 shadow transition-colors"
                >
                  <Plus size={13} />
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => (imagePoolPath ? setPickerOpen(true) : onPickPool())}
              title={imagePoolPath ? "Bild hinzufügen" : "Bild-Pool wählen"}
              style={coverStyle}
              className="w-48 shrink-0 flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-line-strong hover:border-ink-muted text-ink-faint hover:text-ink-secondary transition-colors"
            >
              {imagePoolPath ? <Plus size={22} /> : <FolderOpen size={22} />}
              <span className="text-xs">Cover wählen</span>
            </button>
          )}

          {(visibleRest.length > 0 || needsOverflowTile) && (
            <div className="grid grid-cols-2 gap-2 content-start">
              {visibleRest.map((hash, i) => {
                const img = resolve(hash);
                return (
                  <div key={hash} className="relative group">
                    {img ? (
                      <img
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
                      title="Bild entfernen"
                      className="absolute -top-1.5 -right-1.5 bg-red-600 hover:bg-red-500 text-white rounded-full p-1 shadow opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <X size={10} />
                    </button>
                    <button
                      onClick={() => makeCover(hash)}
                      title="Als Cover festlegen"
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
                  title={`${overflowCount} weitere ansehen`}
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
          Bilder ({images.length})
        </h2>
        {!imagePoolPath ? (
          <button
            onClick={onPickPool}
            className="text-[11px] text-ink-muted hover:text-ink-secondary inline-flex items-center gap-1"
          >
            <FolderOpen size={11} />
            Bild-Pool wählen
          </button>
        ) : (
          <button
            onClick={() => setPickerOpen(true)}
            className="text-[11px] text-ink-muted hover:text-ink-secondary inline-flex items-center gap-1"
          >
            <Plus size={11} />
            Hinzufügen
          </button>
        )}
      </div>

      {error && <p className="text-red-400 text-xs mb-2">{error}</p>}

      {images.length === 0 ? (
        <p className="text-sm text-ink-faint">Keine Bilder verknüpft.</p>
      ) : (
        <div className="space-y-3">
          {coverHash && (
            <div className="relative group">
              {(() => {
                const img = resolve(coverHash);
                return img ? (
                  <img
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
                title="Bild entfernen"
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
                      <img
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
                      title="Bild entfernen"
                      className="absolute -top-2 -right-2 bg-red-600 hover:bg-red-500 text-white rounded-full p-1 shadow opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <X size={12} />
                    </button>
                    <button
                      onClick={() => makeCover(hash)}
                      title="Als Cover festlegen"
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

// GalleryLightbox — großer Viewer NUR für die dieser Entität zugeordneten
// Bilder (nicht den ganzen Pool). Anderer Zweck als der Pool-Picker: der
// Picker verwaltet, welche Bilder verknüpft sind; die Lightbox zeigt einfach
// nur diese Bilder groß, mit Pfeiltasten/Klick durchblätterbar.
function GalleryLightbox({
  images,
  resolve,
  initialIndex,
  onClose,
  onMakeCover,
}: {
  images: string[];
  resolve: (hash: string) => PoolImage | undefined;
  initialIndex: number;
  onClose: () => void;
  onMakeCover: (hash: string) => void;
}) {
  const [index, setIndex] = useState(initialIndex);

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
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/90"
      onClick={onClose}
    >
      <button
        onClick={onClose}
        title="Schließen"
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
          title="Vorheriges Bild"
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

      {hash && index !== 0 && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onMakeCover(hash);
            setIndex(0);
          }}
          className="mt-2 text-xs border border-zinc-700 hover:border-zinc-500 text-zinc-300 hover:text-zinc-100 rounded px-2.5 py-1 inline-flex items-center gap-1.5"
        >
          <Star size={11} />
          Als Cover festlegen
        </button>
      )}

      {images.length > 1 && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            setIndex((i) => (i + 1) % images.length);
          }}
          title="Nächstes Bild"
          className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white bg-black/40 hover:bg-black/60 rounded-full p-2"
        >
          <ChevronRight size={22} />
        </button>
      )}
    </div>
  );
}
