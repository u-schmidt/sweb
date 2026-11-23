/** Images from outside the pool: a file picked in the dialog or dropped from
 *  the Finder is copied into the story's images folder under its content hash
 *  (see sweb::images::import_bytes_to_story) and from then on behaves like any
 *  other story image. */

import { invoke } from "../runtime/tauri";
import type { PoolImage } from "../types";

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|svg)$/i;

// Opens the file dialog. Null when it was cancelled.
export function pickAndImportImage(storyPath: string): Promise<PoolImage | null> {
  return invoke<PoolImage | null>("pick_and_import_image", { storyPath });
}

// True while something from outside the window (Finder) is dragged over it.
export function isFileDrag(dataTransfer: DataTransfer | null): boolean {
  return !!dataTransfer && Array.from(dataTransfer.types).includes("Files");
}

// Imports every image among the dropped files, in order. Files that are not
// images are reported by name instead of being sent to the backend.
export async function importDroppedImages(
  storyPath: string,
  files: File[],
): Promise<{ imported: PoolImage[]; skipped: string[] }> {
  const imported: PoolImage[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    if (!IMAGE_EXTENSIONS.test(file.name)) {
      skipped.push(file.name);
      continue;
    }
    const data = Array.from(new Uint8Array(await file.arrayBuffer()));
    imported.push(await invoke<PoolImage>("import_image_bytes", { storyPath, name: file.name, data }));
  }
  return { imported, skipped };
}
