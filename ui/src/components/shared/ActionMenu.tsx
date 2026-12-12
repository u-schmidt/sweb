/** ActionMenu — a small context menu for a row: opened by its "⋯" button or a
 *  right-click, at the place that opened it. Rendered into the body, so a
 *  scrolling list neither clips it nor grows for it. */

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";

export interface MenuAction {
  label: string;
  icon?: LucideIcon;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
  // The menu stays open, e.g. because the action replaces its entries.
  keepOpen?: boolean;
}

// Top right corner for a button, top left for a right-click.
export interface MenuAnchor {
  x: number;
  y: number;
  align: "left" | "right";
  // Space to keep free above `y` when the menu opens upwards.
  height?: number;
  // Takes the focus back when the menu is closed with the keyboard.
  trigger?: HTMLElement;
}

const MARGIN = 8;

export default function ActionMenu({ label, anchor, groups, onClose }: {
  label: string;
  anchor: MenuAnchor;
  // Separated by lines; empty groups are left out.
  groups: MenuAction[][];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    const left = anchor.align === "right" ? anchor.x - width : anchor.x;
    const fitsBelow = anchor.y + height + MARGIN <= window.innerHeight;
    const top = fitsBelow ? anchor.y : anchor.y - height - (anchor.height ?? 0);
    setPosition({
      left: Math.max(MARGIN, Math.min(left, window.innerWidth - width - MARGIN)),
      top: Math.max(MARGIN, Math.min(top, window.innerHeight - height - MARGIN)),
    });
  }, [anchor, groups]);

  useEffect(() => { ref.current?.focus(); }, [anchor]);

  useEffect(() => {
    const close = () => onCloseRef.current();
    const closeOutside = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("mousedown", closeOutside);
    // Captures the scrolling of any list underneath.
    document.addEventListener("scroll", closeOutside, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("scroll", closeOutside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, []);

  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      onClose();
      anchor.trigger?.focus();
      return;
    }
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? (current + 1) % items.length
      : event.key === "ArrowUp" ? (current <= 0 ? items.length : current) - 1
      : event.key === "Home" ? 0
      : event.key === "End" ? items.length - 1 : -1;
    if (next === -1) return;
    event.preventDefault();
    items[next].focus();
  }

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
      style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: position ? undefined : "hidden" }}
      className="fixed z-50 min-w-44 max-w-72 max-h-80 overflow-y-auto rounded-md border border-line-strong bg-surface-1 py-1 text-xs shadow-xl outline-none"
    >
      {groups.filter((group) => group.length > 0).map((group, index) => (
        <div key={index} role="group" className={index > 0 ? "mt-1 border-t border-line pt-1" : ""}>
          {group.map(({ label, icon: Icon, onSelect, disabled, danger, keepOpen }, item) => (
            <button
              key={item}
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                if (keepOpen) ref.current?.focus();
                else onClose();
                onSelect();
              }}
              className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left outline-none enabled:hover:bg-surface-2 focus-visible:bg-surface-2 disabled:opacity-35 ${
                danger ? "text-red-400" : "text-ink-secondary enabled:hover:text-ink"
              }`}
            >
              {Icon && <Icon size={12} className="shrink-0" aria-hidden="true" />}
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>
      ))}
    </div>,
    document.body,
  );
}
