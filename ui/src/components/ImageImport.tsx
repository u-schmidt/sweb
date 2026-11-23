/** Adding images from outside the pool: a button that opens the file dialog,
 *  and a drop area for files dragged in from the Finder. Both end in the same
 *  callback with the imported images, so the Bilder page and the picker can
 *  select what just arrived. */

import { useState, type DragEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FilePlus2, Upload } from "lucide-react";
import { importDroppedImages, isFileDrag, pickAndImportImage } from "../lib/imageImport";
import type { PoolImage } from "../types";

interface ImportProps {
  storyPath: string;
  onImported: (images: PoolImage[]) => void | Promise<void>;
  onError: (message: string | null) => void;
}

export function ImportImageButton({ storyPath, onImported, onError }: ImportProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);

  async function pick() {
    onError(null);
    setBusy(true);
    try {
      const img = await pickAndImportImage(storyPath);
      if (img) await onImported([img]);
    } catch (error) {
      onError(String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void pick()}
      disabled={busy || !storyPath}
      title={t("imageImport.buttonTip")}
      className="inline-flex items-center gap-1.5 text-xs border border-line hover:border-line-strong text-ink rounded px-2.5 py-1 disabled:opacity-50"
    >
      <FilePlus2 size={13} /> {t("imageImport.button")}
    </button>
  );
}

// Wraps an area so that image files dropped anywhere on it are imported.
export function ImageDropArea({ storyPath, onImported, onError, children }: ImportProps & { children: ReactNode }) {
  const { t } = useTranslation();
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);

  function onDragOver(e: DragEvent) {
    if (!storyPath || !isFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setOver(true);
  }

  function onDragLeave(e: DragEvent) {
    // Leaving into a child element is not leaving the area.
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setOver(false);
  }

  async function onDrop(e: DragEvent) {
    if (!storyPath || !isFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    setOver(false);
    const files = Array.from(e.dataTransfer.files);
    onError(null);
    setBusy(true);
    try {
      const { imported, skipped } = await importDroppedImages(storyPath, files);
      if (imported.length > 0) await onImported(imported);
      if (skipped.length > 0) onError(t("imageImport.skipped", { names: skipped.join(", "), count: skipped.length }));
    } catch (error) {
      onError(String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative h-full min-h-0" onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={(e) => void onDrop(e)}>
      {children}
      {(over || busy) && (
        <div className="pointer-events-none absolute inset-2 z-10 rounded-lg border-2 border-dashed border-ink-muted bg-surface-0/80 flex flex-col items-center justify-center gap-2 text-sm text-ink">
          <Upload size={24} />
          {busy ? t("imageImport.importing") : t("imageImport.dropHere")}
        </div>
      )}
    </div>
  );
}
