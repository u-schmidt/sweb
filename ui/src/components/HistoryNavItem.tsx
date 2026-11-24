/** HistoryNavItem — der Eintrag "Verlauf" in der Seitenleiste.
 *
 *  Öffnet die Verlauf-Seite (HistoryPage.tsx: ungesicherte Änderungen,
 *  Sichern, Sicherungspunkte, Wiederherstellen). Ein Punkt zeigt, ob es seit
 *  dem letzten Sicherungspunkt Änderungen gibt. Ist die Git-Versionierung in
 *  den Einstellungen aus, blendet sich der Eintrag aus.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { History } from "lucide-react";
import { invoke } from "../runtime/tauri";

// Die Verlauf-Seite meldet hierüber, dass sich der Git-Stand geändert hat
// (gesichert, wiederhergestellt), damit der Punkt nicht bis zum nächsten
// Story-Reload veraltet.
export const GIT_CHANGED_EVENT = "sweb:git-changed";

interface Props {
  active: boolean;
  onOpen: () => void;
  storyPath: string | null;
  // Ändert sich bei jedem Neuladen der Story — Anlass, den Status neu zu prüfen.
  refreshKey: unknown;
}

export default function HistoryNavItem({ active, onOpen, storyPath, refreshKey }: Props) {
  const { t } = useTranslation();
  // null = Versionierung aus oder noch unbekannt
  const [hasChanges, setHasChanges] = useState<boolean | null>(null);
  const currentPath = useRef(storyPath);
  currentPath.current = storyPath;
  const checking = useRef(false);
  const checkAgain = useRef(false);
  const [checkRevision, setCheckRevision] = useState(0);

  const check = useCallback(async () => {
    // A slow hash must not queue more hashes on every save/focus event.
    // Remember one trailing refresh so changes during a check are still seen.
    if (checking.current) {
      checkAgain.current = true;
      return;
    }
    if (!storyPath) return setHasChanges(null);
    checking.current = true;
    try {
      const result = await invoke<boolean | null>("git_has_changes", { path: storyPath });
      if (currentPath.current === storyPath) setHasChanges(result);
    } catch {
      if (currentPath.current === storyPath) setHasChanges(null);
    } finally {
      checking.current = false;
      if (checkAgain.current) {
        checkAgain.current = false;
        setCheckRevision((revision) => revision + 1);
      }
    }
  }, [storyPath]);

  // Beim Story-Wechsel gilt der alte Status nicht mehr: lieber kurz nichts
  // anzeigen als den Stand der vorherigen Story.
  useEffect(() => setHasChanges(null), [storyPath]);

  // Entprellt: beim Tippen/Speichern kommen Reloads in schneller Folge.
  useEffect(() => {
    const t = window.setTimeout(check, 600);
    return () => window.clearTimeout(t);
  }, [check, refreshKey, checkRevision]);
  useEffect(() => {
    window.addEventListener("focus", check);
    window.addEventListener(GIT_CHANGED_EVENT, check);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener(GIT_CHANGED_EVENT, check);
    };
  }, [check]);

  if (!storyPath || hasChanges === null) return null;

  return (
    <button
      onClick={onOpen}
      aria-current={active ? "page" : undefined}
      title={t(hasChanges ? "checkpoint.dirtyTip" : "checkpoint.cleanTip")}
      className={`w-full flex items-center gap-3 px-4 py-2 text-sm transition-colors cursor-pointer border-l-2 ${
        active
          ? "text-ink border-ink-secondary bg-surface-1"
          : "text-ink-muted hover:text-ink-secondary border-transparent hover:bg-surface-1/50"
      }`}
    >
      <History size={16} className="shrink-0" />
      <span className="flex-1 text-left truncate">{t("nav.history")}</span>
      {hasChanges && <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" aria-label={t("checkpoint.dirty")} />}
    </button>
  );
}
