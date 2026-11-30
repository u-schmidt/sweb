/** CullFilterBar — the one-line cull filter row on the Bilder page (only when
 *  cull is switched on): project and collection as tick lists, minimum stars,
 *  minimum AI grade, reset and refresh. Plus CullDetails, the content of the
 *  "cull" side panel tab for the selected image. */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Archive, ArrowLeftRight, Check, ChevronDown, Copy, FilterX, RefreshCw, Star } from "lucide-react";
import type { CullUsageSync } from "../hooks/useCullUsageSync";
import { commandErrorMessage, isCommandFailure } from "../lib/commandError";
import Dropdown from "./Dropdown";
import { cullFilterActive, NO_CULL_FILTER, type CullFilter, type CullImage } from "../lib/cullFilter";

interface BarProps {
  projects: string[];
  collections: string[];
  projectCounts: Map<string, number>;
  collectionCounts: Map<string, number>;
  filter: CullFilter;
  onChange: (filter: CullFilter) => void;
  archivedOnly: boolean;
  onToggleArchive?: () => void;
  onRefresh: () => void;
  loading: boolean;
  error: string | null;
  // Telling cull which images the story uses (see useCullUsageSync).
  usage?: CullUsageSync;
}

export default function CullFilterBar({ projects, collections, projectCounts, collectionCounts, filter, onChange, archivedOnly, onToggleArchive, onRefresh, loading, error, usage }: BarProps) {
  const { t } = useTranslation();
  const starOptions = [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: t(n === 5 ? "cull.starsExactly" : "cull.starsAtLeast", { stars: "★".repeat(n) }) }));
  const gradeOptions = [5, 6, 7, 8, 9].map((n) => ({ value: String(n), label: t("cull.gradeAtLeast", { grade: n }) }));
  const iconButton = "shrink-0 p-1.5 rounded border border-line hover:border-line-strong text-ink-muted hover:text-ink disabled:opacity-40";

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="text-[11px] uppercase tracking-wide text-ink-faint">cull</span>
      <MultiSelect
        label={t("cull.project")}
        options={projects}
        counts={projectCounts}
        selected={filter.projects}
        onChange={(next) => onChange({ ...filter, projects: next })}
      />
      <MultiSelect
        label={t("cull.collection")}
        options={collections}
        counts={collectionCounts}
        selected={filter.collections}
        onChange={(next) => onChange({ ...filter, collections: next })}
        emptyText={t("cull.noCollections")}
      />
      <Dropdown
        value={filter.minStars ? String(filter.minStars) : ""}
        options={starOptions}
        onChange={(v) => onChange({ ...filter, minStars: Number(v) || 0 })}
        placeholder={t("cull.starsAll")}
        aria-label={t("cull.stars")}
        className={`w-36 [&_button]:text-xs ${filter.minStars ? "[&>button]:border-ink-muted" : ""}`}
      />
      <Dropdown
        value={filter.minGrade ? String(filter.minGrade) : ""}
        options={gradeOptions}
        onChange={(v) => onChange({ ...filter, minGrade: Number(v) || 0 })}
        placeholder={t("cull.gradeAll")}
        aria-label={t("cull.grade")}
        className={`w-36 [&_button]:text-xs ${filter.minGrade ? "[&>button]:border-ink-muted" : ""}`}
      />
      {onToggleArchive && (
        <button
          type="button"
          aria-pressed={archivedOnly}
          onClick={onToggleArchive}
          className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-xs ${archivedOnly ? "border-ink-muted text-ink" : "border-line text-ink-muted hover:border-line-strong"}`}
        >
          <Archive size={14} /> {t("cull.archived")}
        </button>
      )}
      <button
        type="button"
        onClick={() => onChange(NO_CULL_FILTER)}
        disabled={!cullFilterActive(filter)}
        title={t("cull.reset")}
        aria-label={t("cull.reset")}
        className={iconButton}
      >
        <FilterX size={14} />
      </button>
      <button type="button" onClick={onRefresh} disabled={loading} title={t("cull.refresh")} aria-label={t("cull.refresh")} className={iconButton}>
        <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
      </button>
      {error && <span className="text-xs text-amber-500 truncate" title={error}>{error === "no_database" ? t("cull.noDatabase") : error}</span>}
      {usage?.enabled && <UsageStatus usage={usage} />}
    </div>
  );
}

// Whether cull knows which images the story uses, and a button to tell it now.
function UsageStatus({ usage }: { usage: CullUsageSync }) {
  const { t, i18n } = useTranslation();
  const time = usage.at?.toLocaleTimeString(i18n.resolvedLanguage, { hour: "2-digit", minute: "2-digit" });
  const text =
    usage.state === "syncing" ? t("cull.usageSyncing")
    : usage.state === "waiting" ? t("cull.usageWaiting")
    : usage.state === "error" ? t("cull.usageFailed")
    : usage.at ? t("cull.usageSynced", { time })
    : null;
  const title = usage.state === "error" && isCommandFailure(usage.error)
    ? commandErrorMessage(usage.error, t)
    : usage.at ? t("cull.usageMatched", { matched: usage.matched, images: usage.images }) : t("cull.usageHint");
  return (
    <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-ink-muted" title={title}>
      {text && <span className={usage.state === "waiting" || usage.state === "error" ? "text-amber-500" : ""}>{text}</span>}
      <button
        type="button"
        onClick={usage.syncNow}
        disabled={usage.state === "syncing"}
        title={t("cull.usageSyncNow")}
        aria-label={t("cull.usageSyncNow")}
        className="shrink-0 p-1.5 rounded border border-line hover:border-line-strong text-ink-muted hover:text-ink disabled:opacity-40"
      >
        <ArrowLeftRight size={14} className={usage.state === "syncing" ? "animate-pulse" : ""} />
      </button>
    </span>
  );
}

// A dropdown with a tick list: nothing ticked means "all".
function MultiSelect({ label, options, counts, selected, onChange, emptyText }: {
  label: string;
  options: string[];
  counts: Map<string, number>;
  selected: string[];
  onChange: (next: string[]) => void;
  emptyText?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  const summary = selected.length === 0
    ? t("cull.all", { label })
    : selected.length === 1
      ? `${label}: ${selected[0]}`
      : t("cull.severalSelected", { label, count: selected.length });
  const toggle = (name: string) => onChange(selected.includes(name) ? selected.filter((n) => n !== name) : [...selected, name]);
  const row = "w-full flex items-center gap-2 px-2 py-1.5 text-xs text-left hover:bg-surface-2";
  const box = (on: boolean) => (
    <span className={`shrink-0 w-3.5 h-3.5 rounded-sm border flex items-center justify-center ${on ? "border-ink bg-ink text-surface-0" : "border-line-strong"}`}>
      {on && <Check size={10} strokeWidth={3} />}
    </span>
  );

  return (
    <div
      ref={ref}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-2 max-w-52 bg-surface-0 border rounded px-2 py-1.5 text-xs text-left ${
          selected.length ? "border-ink-muted text-ink" : "border-line-strong text-ink-secondary hover:border-ink-muted"
        }`}
      >
        <span className="truncate">{summary}</span>
        <ChevronDown size={14} className={`shrink-0 text-ink-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute left-0 top-full mt-1 z-50 min-w-56 max-h-72 overflow-auto border border-line-strong bg-surface-1 rounded-md shadow-xl py-1">
          <button type="button" onClick={() => onChange([])} className={`${row} ${selected.length ? "text-ink-secondary" : "text-ink"}`}>
            {box(selected.length === 0)}
            {t("cull.allOption")}
          </button>
          {options.length === 0 && emptyText && <div className="px-2 py-1.5 text-xs text-ink-muted">{emptyText}</div>}
          {options.map((name) => (
            <button key={name} type="button" onClick={() => toggle(name)} className={`${row} ${selected.includes(name) ? "text-ink" : "text-ink-secondary"}`}>
              {box(selected.includes(name))}
              <span className="flex-1 truncate">{name}</span>
              <span className="shrink-0 text-ink-faint tabular-nums">{(counts.get(name) ?? 0).toLocaleString()}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// The clipboard API can be refused by the webview; the older copy command via
// a hidden text field still works there.
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      field.remove();
    }
  }
}

// Content of the "cull" side panel tab.
export function CullDetails({ info, hasSelection }: { info: CullImage | undefined; hasSelection: boolean }) {
  const { t } = useTranslation();
  if (!hasSelection) return <p className="p-4 text-sm text-ink-muted">{t("cull.selectImage")}</p>;
  if (!info) return <p className="p-4 text-sm text-ink-muted">{t("cull.notInCull")}</p>;
  const row = (label: string, value: React.ReactNode) => (
    <div className="flex justify-between gap-3 py-1 text-sm">
      <span className="text-ink-muted shrink-0">{label}</span>
      <span className="text-ink text-right min-w-0 break-words">{value}</span>
    </div>
  );
  const none = (text: string) => <span className="text-ink-faint">{text}</span>;
  // The aspects cull's AI grade is made of; the edit hint only exists for
  // images generated from one.
  const aspects = ([
    ["cull.gradePrompt", info.grade_prompt],
    ["cull.gradeQuality", info.grade_quality],
    ["cull.gradeCoherence", info.grade_coherence],
    ["cull.gradeGuidance", info.grade_guidance],
  ] as const).filter(([, value]) => value !== null && value !== undefined);
  return (
    <div className="flex-1 min-h-0 overflow-auto p-4 space-y-1">
      {info.archived && <p className="text-xs text-ink-muted">{t("cull.archived")}</p>}
      {row(t("cull.project"), info.project ?? none(t("cull.none")))}
      {row(t("cull.stars"), info.rating
        ? <span className="inline-flex items-center gap-0.5 text-amber-500">{Array.from({ length: 5 }, (_, i) => <Star key={i} size={13} fill={i < info.rating! ? "currentColor" : "none"} className={i < info.rating! ? "" : "text-ink-faint"} />)}</span>
        : none(t("cull.unrated")))}
      {row(t("cull.grade"), info.grade ? `${info.grade} / 10` : none(t("cull.none")))}
      {row(t("cull.collections"), info.collections.length ? info.collections.join(", ") : none(t("cull.none")))}
      {row(t("cull.model"), info.model ?? none(t("cull.none")))}
      <TextSection key={`p-${info.hash}`} label={t("cull.prompt")} text={info.prompt} copyLabel={t("cull.copyPrompt")} emptyText={t("cull.none")} />
      {(aspects.length > 0 || info.critique) && (
        <TextSection key={`c-${info.hash}`} label={t("cull.evaluation")} text={info.critique} copyLabel={t("cull.copyEvaluation")} emptyText="" collapsible>
          {aspects.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-1.5">
              {aspects.map(([key, value]) => (
                <span key={key} className="inline-flex items-center gap-1 text-xs rounded border border-line px-1.5 py-0.5">
                  <span className="text-ink-muted">{t(key)}</span>
                  <span className="text-ink tabular-nums">{value}</span>
                </span>
              ))}
            </div>
          )}
        </TextSection>
      )}
    </div>
  );
}

// A text block with a copy button; long texts can start folded to a few lines.
function TextSection({ label, text, copyLabel, emptyText, collapsible = false, children }: {
  label: string;
  text: string | null;
  copyLabel: string;
  emptyText: string;
  collapsible?: boolean;
  // Shown between the heading and the text (e.g. the AI's per-aspect scores).
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<"done" | "failed" | null>(null);
  const [open, setOpen] = useState(false);
  async function copy(value: string) {
    setCopied(await copyText(value) ? "done" : "failed");
    window.setTimeout(() => setCopied(null), 1600);
  }
  const long = collapsible && !!text && text.length > 280;
  return (
    <div className="pt-3">
      <div className="flex items-center gap-2 mb-1">
        <span className="text-[11px] uppercase tracking-wide text-ink-faint">{label}</span>
        {text && (
          <button
            type="button"
            onClick={() => void copy(text)}
            title={copyLabel}
            aria-label={copyLabel}
            className="p-1 rounded text-ink-faint hover:text-ink hover:bg-surface-2"
          >
            {copied === "done" ? <Check size={13} /> : <Copy size={13} />}
          </button>
        )}
        {copied && <span role="status" className={`text-xs ${copied === "done" ? "text-ink-muted" : "text-red-400"}`}>{t(copied === "done" ? "cull.promptCopied" : "cull.copyFailed")}</span>}
      </div>
      {children}
      {text ? (
        <>
          <p className={`text-sm text-ink-secondary whitespace-pre-wrap break-words select-text ${long && !open ? "line-clamp-5" : ""}`}>{text}</p>
          {long && (
            <button type="button" onClick={() => setOpen((o) => !o)} className="mt-0.5 text-xs text-ink-muted hover:text-ink">
              {t(open ? "cull.showLess" : "cull.showMore")}
            </button>
          )}
        </>
      ) : emptyText ? (
        <p className="text-sm text-ink-faint">{emptyText}</p>
      ) : null}
    </div>
  );
}
