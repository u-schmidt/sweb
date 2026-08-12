/** useEscapeKey — schließt einen Dialog/Modal per Escape-Taste. War in
 *  MarkdownEditor, TimelinePage (Event-/Szenen-Vorschau) und der
 *  Bild-Lightbox jeweils als eigener useEffect dupliziert; jetzt ein
 *  gemeinsamer Hook, den auch die bisher ohne Escape-Handling implementierten
 *  Modals (EntityModal, DocumentModal, EventModal, Szene/Version anlegen,
 *  Bild-Pool-Picker) nutzen. */

import { useEffect } from "react";

export function useEscapeKey(onEscape: () => void) {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onEscape();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onEscape]);
}
