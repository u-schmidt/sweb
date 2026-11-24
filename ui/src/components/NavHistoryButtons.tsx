/** NavHistoryButtons — back and forward in the header, like a browser's.
 *  A click goes one station; a right-click or a long press opens the list of
 *  stations in that direction (nearest first) to jump straight to one. The
 *  tooltip names the next station. History itself lives in App.tsx
 *  (lib/navHistory.ts). */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight } from "lucide-react";

const LONG_PRESS_MS = 450;

export default function NavHistoryButtons({
  back,
  forward,
  onBack,
  onForward,
}: {
  // Station names, nearest first.
  back: string[];
  forward: string[];
  onBack: (steps: number) => void;
  onForward: (steps: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-0.5 shrink-0">
      <HistoryButton
        direction="back"
        stations={back}
        onGo={onBack}
        icon={<ArrowLeft size={14} />}
        label={t("app.back")}
        tooltip={back[0] ? t("app.backTo", { view: back[0] }) : t("app.back")}
      />
      <HistoryButton
        direction="forward"
        stations={forward}
        onGo={onForward}
        icon={<ArrowRight size={14} />}
        label={t("app.forward")}
        tooltip={forward[0] ? t("app.forwardTo", { view: forward[0] }) : t("app.forward")}
      />
    </div>
  );
}

function HistoryButton({
  direction,
  stations,
  onGo,
  icon,
  label,
  tooltip,
}: {
  direction: "back" | "forward";
  stations: string[];
  onGo: (steps: number) => void;
  icon: React.ReactNode;
  label: string;
  tooltip: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pressTimer = useRef<number | null>(null);
  // A long press opens the list; the click that ends it must not also go.
  const openedByPress = useRef(false);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  useEffect(() => {
    if (stations.length === 0) setOpen(false);
  }, [stations.length]);
  useEffect(() => () => { if (pressTimer.current !== null) window.clearTimeout(pressTimer.current); }, []);

  const empty = stations.length === 0;
  const clearPress = () => {
    if (pressTimer.current !== null) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        disabled={empty}
        title={tooltip}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className="w-7 h-7 rounded inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-1 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-ink-muted"
        onClick={() => {
          if (openedByPress.current) {
            openedByPress.current = false;
            return;
          }
          onGo(1);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          if (!empty) setOpen((o) => !o);
        }}
        onMouseDown={(e) => {
          if (e.button !== 0 || empty) return;
          clearPress();
          pressTimer.current = window.setTimeout(() => {
            pressTimer.current = null;
            openedByPress.current = true;
            setOpen(true);
          }, LONG_PRESS_MS);
        }}
        onMouseUp={clearPress}
        onMouseLeave={clearPress}
      >
        {icon}
      </button>
      {open && (
        <div
          role="menu"
          aria-label={direction === "back" ? t("app.backList") : t("app.forwardList")}
          className="absolute left-0 top-full mt-1 z-50 min-w-[14rem] max-w-[22rem] max-h-80 overflow-y-auto rounded-lg border border-line bg-surface-1 shadow-lg py-1"
        >
          {stations.map((name, i) => (
            <button
              key={i}
              type="button"
              role="menuitem"
              className="w-full text-left px-3 py-1.5 text-xs text-ink-secondary hover:bg-surface-2 hover:text-ink truncate"
              onClick={() => {
                setOpen(false);
                onGo(i + 1);
              }}
            >
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
