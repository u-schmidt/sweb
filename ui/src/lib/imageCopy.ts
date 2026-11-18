/** Story-lokale Kopie beim Anhängen: Ist "Bilder beim Import automatisch in den
 *  Story-Ordner kopieren" aktiv, landet eine Kopie unter <story>/images/, damit
 *  die Story auch ohne den externen Pool nutzbar bleibt. Die Einstellung wird
 *  frisch gelesen, damit eine gerade geänderte Einstellung sofort greift.
 *  Gibt zurück, ob kopiert wurde. Fehler werden geschluckt: Kopieren ist ein
 *  Komfort-Feature und soll das Anhängen nicht rückgängig machen. */

import { invoke } from "../runtime/tauri";

export async function copyImageToStoryIfEnabled(storyPath: string, poolPath: string, hash: string): Promise<boolean> {
  if (!storyPath || !poolPath) return false;
  try {
    const settings = await invoke<{ auto_copy_images?: boolean }>("load_settings");
    if (!settings.auto_copy_images) return false;
    await invoke("copy_image_to_story", { storyPath, poolPath, hash });
    return true;
  } catch {
    return false;
  }
}
