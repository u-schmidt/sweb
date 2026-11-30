import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "../runtime/tauri";

interface Props {
  storyPath: string;
  hash: string;
  drafts: Map<string, string>;
  writes: Map<string, Promise<void>>;
  reloadSignal: number;
}

export default function ImageNotes({ storyPath, hash, drafts, writes, reloadSignal }: Props) {
  const { t } = useTranslation();
  const id = useId();
  const [notes, setNotes] = useState<Record<string, string>>();
  const [error, setError] = useState<string | null>(null);
  const [failedSaves, setFailedSaves] = useState<Record<string, string>>({});
  const [, refreshDraft] = useState(0);
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const writeVersion = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const version = writeVersion.current;
    Promise.allSettled(writes.values())
      .then(() => invoke<Record<string, string>>("load_image_notes", { storyPath }))
      .then((loaded) => {
        if (cancelled || version !== writeVersion.current) return;
        setNotes(loaded);
        setError(null);
      })
      .catch((failure) => {
        if (!cancelled && version === writeVersion.current) setError(String(failure));
      });
    return () => { cancelled = true; };
  }, [storyPath, reloadSignal, writes]);

  const saved = notes?.[hash] ?? "";
  const draft = drafts.get(hash) ?? saved;
  const value = draft.trim() ? draft : "";
  const dirty = value !== saved;
  const busy = saving.has(hash);

  async function save() {
    if (!notes || !dirty || writes.has(hash)) return;
    const write = invoke<void>("set_image_note", { storyPath, hash, note: value });
    writes.set(hash, write);
    setSaving(new Set(writes.keys()));
    setFailedSaves((previous) => ({ ...previous, [hash]: "" }));
    try {
      await write;
      writeVersion.current++;
      if ((drafts.get(hash) ?? saved) === draft) drafts.delete(hash);
      setNotes((previous) => ({ ...previous, [hash]: value }));
    } catch (failure) {
      setFailedSaves((previous) => ({ ...previous, [hash]: String(failure) }));
    } finally {
      writes.delete(hash);
      setSaving(new Set(writes.keys()));
    }
  }

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[11px] uppercase tracking-wide text-ink-faint">{t("imageNote.label")}</label>
      <textarea
        id={id}
        rows={2}
        value={draft}
        disabled={!notes || !!error}
        placeholder={t("imageNote.placeholder")}
        onChange={(event) => {
          drafts.set(hash, event.target.value);
          refreshDraft((current) => current + 1);
        }}
        className="block w-full resize-y rounded border border-line bg-surface-0 px-2 py-1.5 text-xs text-ink placeholder:text-ink-faint disabled:opacity-50"
      />
      {(dirty || busy) && (
        <button
          type="button"
          disabled={!notes || !!error || !dirty || busy}
          onClick={() => void save()}
          className="rounded border border-line px-2 py-1 text-xs text-ink-secondary hover:border-line-strong hover:text-ink disabled:opacity-40"
        >
          {t(busy ? "draft.saving" : "imageNote.save")}
        </button>
      )}
      {(error || failedSaves[hash]) && <p role="alert" className="text-xs text-red-400">{error ?? failedSaves[hash]}</p>}
    </div>
  );
}
