/** FramedImage — an `object-cover` image cropped around the image's focus
 *  point (see lib/imageFrames.ts); `zoomed` frames (small circles) also zoom
 *  in. FrameEditor — the "Ausschnitt" part of the image details: zoom slider,
 *  live previews of every frame shape, reset. The focus itself is set by
 *  clicking into the large preview (ImageBrowser). */

import { useEffect, useRef, useState, type CSSProperties, type MouseEventHandler } from "react";
import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import { useImageFrames } from "../hooks/useImageFrames";
import { DEFAULT_FRAME, MAX_ZOOM, frameStyle, isDefaultFrame, type ImageFrame } from "../lib/imageFrames";

export function FramedImage({
  hash,
  src,
  alt = "",
  className = "",
  zoomed = false,
  loading,
  onClick,
  style,
}: {
  hash: string;
  src: string;
  alt?: string;
  className?: string;
  // Small round frames: zoom in around the focus. The class then goes on a
  // clipping wrapper, so size and rounding belong in `className`.
  zoomed?: boolean;
  loading?: "lazy" | "eager";
  onClick?: MouseEventHandler<HTMLElement>;
  style?: CSSProperties;
}) {
  const frame = useImageFrames().frames.get(hash);
  if (zoomed) {
    return (
      <span className={`block overflow-hidden ${className}`} style={style} onClick={onClick}>
        <img src={src} alt={alt} loading={loading} className="block w-full h-full object-cover" style={frameStyle(frame, true)} />
      </span>
    );
  }
  return <img src={src} alt={alt} loading={loading} className={className} onClick={onClick} style={{ ...style, ...frameStyle(frame) }} />;
}

// Preview frames: the shapes Sweb shows images in.
const PREVIEWS: { key: string; w: number; h: number; round?: boolean }[] = [
  { key: "timeline", w: 32, h: 32, round: true },
  { key: "circle", w: 56, h: 56, round: true },
  { key: "square", w: 64, h: 64 },
  { key: "landscape", w: 96, h: 64 },
  { key: "portrait", w: 48, h: 72 },
];

export function FrameEditor({ hash, src }: { hash: string; src: string }) {
  const { t } = useTranslation();
  const { frames, setFrame } = useImageFrames();
  const saved = frames.get(hash) ?? DEFAULT_FRAME;
  const [error, setError] = useState<string | null>(null);
  // The slider moves freely; the value is saved shortly after it stops.
  const [zoom, setZoom] = useState(saved.zoom);
  const timer = useRef<number | null>(null);
  useEffect(() => setZoom(saved.zoom), [hash, saved.zoom]);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  useEffect(() => setError(null), [hash]);

  function save(frame: ImageFrame | null) {
    if (!setFrame) return;
    setError(null);
    setFrame(hash, frame).catch((e) => setError(String(e)));
  }

  function changeZoom(value: number) {
    setZoom(value);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      save({ focus: saved.focus, zoom: value });
    }, 250);
  }

  const shown: ImageFrame = { focus: saved.focus, zoom };
  return (
    <div className="shrink-0 space-y-2">
      <div className="flex items-center justify-between">
        <div className="text-[11px] uppercase tracking-wide text-ink-faint">{t("imageFrame.title")}</div>
        <button
          type="button"
          onClick={() => { setZoom(1); save(null); }}
          disabled={isDefaultFrame(shown)}
          className="text-xs text-ink-muted hover:text-ink disabled:opacity-40 disabled:hover:text-ink-muted inline-flex items-center gap-1"
        >
          <RotateCcw size={11} /> {t("imageFrame.reset")}
        </button>
      </div>
      <p className="text-xs text-ink-muted">{t("imageFrame.hint")}</p>
      <div className="flex items-end gap-3 flex-wrap">
        {PREVIEWS.map((p) => (
          <div key={p.key} className="flex flex-col items-center gap-1">
            <span
              className={`block overflow-hidden border border-line bg-surface-1 ${p.round ? "rounded-full" : "rounded"}`}
              style={{ width: p.w, height: p.h }}
            >
              <img src={src} alt="" className="block w-full h-full object-cover" style={frameStyle(shown, p.round)} />
            </span>
            <span className="text-[10px] text-ink-faint">{t(`imageFrame.preview.${p.key}`)}</span>
          </div>
        ))}
      </div>
      <label className="flex items-center gap-2 text-xs text-ink-secondary">
        <span className="shrink-0">{t("imageFrame.zoom")}</span>
        <input
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.1}
          value={zoom}
          onChange={(e) => changeZoom(Number(e.target.value))}
          className="flex-1 min-w-0"
        />
        <span className="w-9 text-right tabular-nums">{zoom.toFixed(1)}×</span>
      </label>
      {error && <div role="status" className="text-xs text-red-400 break-words">{error}</div>}
    </div>
  );
}
