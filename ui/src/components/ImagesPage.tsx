/** ImagesPage — eigene Bilder-Seite in der Navigation. Bisher war der Pool
 *  nur über das "+" an einer Entität erreichbar. Hier lässt er sich frei
 *  durchsehen: Raster, große Vorschau, und an jedem Bild, wo es in der Story
 *  verwendet wird (mit Sprung zum Eintrag).
 *
 *  Umfang: "In der Story" (nur Bilder, die irgendwo hängen) oder "Ganzer
 *  Pool". Die Wahl wird pro Rechner gemerkt. */

import { useMemo, useState } from "react";
import { FolderOpen } from "lucide-react";
import ImageBrowser from "./ImageBrowser";
import { GalleryLightbox } from "./ImagesSection";
import { useImagePool } from "../hooks/useImagePool";
import { useImageUsage } from "../hooks/useImageUsage";
import { ENTITY_TYPE_META } from "../lib/entityMeta";
import type { ImageUse } from "../lib/imageUsage";

type Scope = "story" | "pool";
const SCOPE_KEY = "sweb.imagesPageScope";

function readScope(): Scope {
  try {
    return window.localStorage.getItem(SCOPE_KEY) === "pool" ? "pool" : "story";
  } catch {
    return "story";
  }
}

interface Props {
  imagePoolPath: string;
  storyPath: string;
  onPickImagePool: () => Promise<void>;
  onImagePoolLoading: (msg: string | null) => void;
  onNavigate: (view: string) => void;
  onNavigateToEntity: (view: string, id: string) => void;
}

export default function ImagesPage({ imagePoolPath, storyPath, onPickImagePool, onImagePoolLoading, onNavigate, onNavigateToEntity }: Props) {
  const { all, loaded, error } = useImagePool(imagePoolPath, storyPath, onImagePoolLoading);
  const usage = useImageUsage();
  const [scope, setScope] = useState<Scope>(readScope);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [largeIndex, setLargeIndex] = useState<number | null>(null);

  function changeScope(next: Scope) {
    setScope(next);
    try {
      window.localStorage.setItem(SCOPE_KEY, next);
    } catch {
      // Nur Komfort: ohne Speicher gilt beim nächsten Öffnen wieder "In der Story".
    }
  }

  const usedImages = useMemo(() => all.filter((img) => usage.has(img.hash)), [all, usage]);
  const shown = scope === "story" ? usedImages : all;
  // Verknüpfte Hashes, zu denen weder im Pool noch im Story-Ordner eine Datei liegt.
  const missing = useMemo(() => {
    const known = new Set(all.map((img) => img.hash));
    return [...usage.keys()].filter((hash) => !known.has(hash)).length;
  }, [all, usage]);

  function navigateToUse(use: ImageUse) {
    if (use.type === "story") {
      onNavigate("story");
      return;
    }
    const view = ENTITY_TYPE_META[use.type]?.view;
    if (view) onNavigateToEntity(view, use.entityId);
  }

  function openLarge(hash: string) {
    const index = shown.findIndex((img) => img.hash === hash);
    if (index >= 0) setLargeIndex(index);
  }

  if (!imagePoolPath && all.length === 0) {
    return (
      <div className="p-6 space-y-3">
        <p className="text-sm text-ink-muted">Es ist noch kein Bild-Pool gewählt.</p>
        <button
          onClick={() => void onPickImagePool()}
          className="inline-flex items-center gap-2 text-sm border border-line hover:border-line-strong rounded px-3 py-1.5 text-ink"
        >
          <FolderOpen size={14} /> Pool-Ordner wählen
        </button>
      </div>
    );
  }

  const emptyText = !loaded
    ? "Lade Bilder…"
    : scope === "story"
      ? "In dieser Story hängt noch kein Bild. Unter „Ganzer Pool“ siehst du alle Bilder."
      : "Keine Bilder im Pool.";

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="shrink-0 flex items-center gap-3 px-4 h-11 border-b border-line">
        <h1 className="text-sm font-semibold text-ink">Bilder</h1>
        <div className="inline-flex rounded-md border border-line p-0.5 text-xs">
          {(
            [
              ["story", `In der Story · ${usedImages.length}`],
              ["pool", `Ganzer Pool · ${all.length}`],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              onClick={() => changeScope(value)}
              className={`px-2.5 py-1 rounded ${scope === value ? "bg-surface-1 text-ink" : "text-ink-muted hover:text-ink"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {loaded && missing > 0 && (
          <span className="text-xs text-amber-500" title="Diese Bilder sind an Einträgen verknüpft, aber weder im Pool noch im Story-Ordner zu finden.">
            {missing} verknüpfte{missing === 1 ? "s Bild fehlt" : " Bilder fehlen"}
          </span>
        )}
        {error && <span className="text-xs text-red-400 truncate">{error}</span>}
      </div>

      <div className="flex-1 min-h-0">
        <ImageBrowser
          images={shown}
          usage={usage}
          selectedHash={selectedHash}
          onSelect={setSelectedHash}
          onOpenLarge={openLarge}
          onNavigateToUse={navigateToUse}
          emptyText={emptyText}
          autoFocus
        />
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
