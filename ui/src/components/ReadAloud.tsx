/** Reading aloud: the button that starts it, and the bar that shows where it
 *  stands. The bar belongs to the window, not to a view (see App). */

import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, Loader2, Pause, Play, Square, Volume2, X } from "lucide-react";
import { reader, requestShow, useReadAloudEnabled, useReading } from "../lib/readAloud";
import { clock, type Section, type Speak } from "../lib/speech";

const ACTION = "inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-ink-faint hover:text-ink-secondary";

/** Reads `sections()` aloud; pressed while it does, it stops. */
export function ReadAloudButton({ what, sections, label, title, speak, always = false }: {
  // Names what is read, so that its button knows it.
  what: string;
  sections: () => Section[];
  label?: string;
  title?: string;
  speak?: Speak;
  // Also shown while reading aloud is switched off (the settings' sample).
  always?: boolean;
}) {
  const { t } = useTranslation();
  const enabled = useReadAloudEnabled();
  const mine = useReading().what === what;
  if (!enabled && !always) return null;
  return (
    <button
      type="button"
      // Keeps the cursor in the text.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        if (mine) return reader.stop();
        const texts = sections();
        reader.start(what, texts, speak);
        if (texts.some(({ scene }) => scene)) requestShow();
      }}
      title={mine ? undefined : title}
      className={ACTION}
    >
      {mine ? <Square size={11} /> : <Volume2 size={11} />} {mine ? t("readAloud.stop") : label ?? t("readAloud.start")}
    </button>
  );
}

const CONTROL = "w-7 h-7 shrink-0 rounded inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-2 disabled:opacity-40";
const STEP = 10;

export function ReadingBar({ onOpenScene }: {
  // Shows a scene's text, to see there what is being read.
  onOpenScene: (scene: string) => void;
}) {
  const { t } = useTranslation();
  const { what, label, place, at, total, exact, waiting, paused, problem } = useReading();
  if (problem) {
    return (
      <div role="alert" className="shrink-0 border-t border-line bg-surface-1 px-4 py-2 flex items-center gap-2 text-xs text-red-400">
        <AlertCircle size={13} className="shrink-0" />
        <span className="flex-1 min-w-0">{problem.kind === "source" ? problem.message : t(`readAloud.${problem.kind}`)}</span>
        <button type="button" onClick={() => reader.stop()} aria-label={t("app.close")} className={CONTROL}><X size={14} /></button>
      </div>
    );
  }
  if (!what) return null;
  const jump = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    reader.seek(((e.clientX - box.left) / box.width) * total);
    requestShow();
  };
  const time = `${clock(at)} / ${clock(total)}`;
  return (
    <div role="region" aria-label={t("readAloud.start")} className="shrink-0 border-t border-line bg-surface-1 px-4 py-1.5 flex items-center gap-2 text-xs text-ink-secondary">
      <button
        type="button"
        disabled={waiting}
        onClick={() => (paused ? reader.resume() : reader.pause())}
        title={t(paused ? "readAloud.resume" : "readAloud.pause")}
        aria-label={t(paused ? "readAloud.resume" : "readAloud.pause")}
        className={CONTROL}
      >
        {waiting ? <Loader2 size={14} className="animate-spin" /> : paused ? <Play size={14} /> : <Pause size={14} />}
      </button>
      <button type="button" onClick={() => reader.stop()} title={t("readAloud.stop")} aria-label={t("readAloud.stop")} className={CONTROL}>
        <Square size={13} />
      </button>
      {place ? (
        <button
          type="button"
          onClick={() => { if (!requestShow()) onOpenScene(place.scene); }}
          title={t("readAloud.show")}
          className="truncate max-w-[30%] hover:text-ink hover:underline underline-offset-4"
        >
          {label}
        </button>
      ) : <span className="truncate max-w-[30%]">{label}</span>}
      <div
        role="slider"
        tabIndex={0}
        aria-label={t("readAloud.position")}
        aria-valuemin={0}
        aria-valuemax={Math.round(total)}
        aria-valuenow={Math.round(at)}
        aria-valuetext={time}
        title={t("readAloud.jump")}
        onClick={jump}
        onKeyDown={(e) => {
          const step = e.key === "ArrowRight" ? STEP : e.key === "ArrowLeft" ? -STEP : 0;
          if (!step) return;
          e.preventDefault();
          reader.seek(at + step);
          requestShow();
        }}
        className="flex-1 min-w-16 py-2 cursor-pointer"
      >
        <div className="h-1 rounded bg-surface-2 overflow-hidden">
          <div className="h-full bg-ink-muted" style={{ width: `${total ? Math.min(100, (at / total) * 100) : 0}%` }} />
        </div>
      </div>
      <span className="tabular-nums text-ink-muted whitespace-nowrap">
        {exact ? time : t("readAloud.about", { at: clock(at), total: clock(total) })}
      </span>
    </div>
  );
}
