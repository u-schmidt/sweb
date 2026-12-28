/** The words the voice says wrongly, and how to write them for it: the form, used in
 *  the editor and here, and the story's whole list. See lib/pronunciation.ts. */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { speakWith, useReadAloudEnabled } from "../lib/readAloud";
import { invoke } from "../runtime/tauri";
import type { Entity, Pronunciation } from "../types";
import { ReadAloudButton } from "./ReadAloud";

const INPUT = "min-w-32 flex-1 rounded border border-line bg-surface-0 px-2 py-1 text-ink";

function Listen({ id, text, label }: { id: string; text: string; label?: string }) {
  const { t } = useTranslation();
  // As written, without the list: this is what an entry is tried out with.
  return text.trim() ? (
    <ReadAloudButton what={`pronunciation:${id}`} label={label ?? t("pronunciation.listen")} sections={() => [{ label: text, text }]} speak={speakWith()} />
  ) : null;
}

export function PronunciationForm({ story, storyPath, word: initial, onReload, onClose }: {
  story: Entity;
  storyPath: string;
  // The word to start with; one from the list is edited.
  word: string;
  onReload: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const words = story.pronunciation ?? {};
  const known = Object.keys(words).includes(initial);
  const [word, setWord] = useState(initial);
  const [spoken, setSpoken] = useState(known ? words[initial] : initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = word.trim();
  const replaces = key !== initial && Object.keys(words).includes(key);
  const ready = /[\p{L}\p{N}]/u.test(key) && spoken.trim() !== "" && spoken.trim() !== key;

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const next = { ...words };
    if (known) delete next[initial];
    next[key] = spoken.trim();
    try {
      await savePronunciation(story, storyPath, next);
      await onReload();
      onClose();
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); void save(); }}
      onKeyDown={(e) => { if (e.key === "Escape" && !busy) { e.stopPropagation(); onClose(); } }}
      className="flex flex-wrap items-center gap-2 text-xs"
    >
      <input autoFocus={!initial} value={word} disabled={busy} onChange={(e) => setWord(e.target.value)} placeholder={t("pronunciation.word")} aria-label={t("pronunciation.word")} className={INPUT} />
      <Listen id="word" text={word} label={t("pronunciation.before")} />
      <span aria-hidden="true" className="text-ink-faint">→</span>
      <input autoFocus={!!initial} value={spoken} disabled={busy} onChange={(e) => setSpoken(e.target.value)} placeholder={t("pronunciation.spoken")} aria-label={t("pronunciation.spoken")} className={INPUT} />
      <Listen id="spoken" text={spoken} />
      <button type="submit" disabled={!ready || busy} className="rounded border border-line-strong px-2 py-1 text-ink disabled:opacity-40">{t("settings.save")}</button>
      <button type="button" onClick={onClose} disabled={busy} className="text-ink-muted hover:text-ink-secondary">{t("app.cancel")}</button>
      <p className="basis-full text-ink-muted">{replaces ? t("pronunciation.replaces", { word: key }) : t("pronunciation.hint")}</p>
      {error && <p role="alert" className="basis-full text-red-400">{error}</p>}
    </form>
  );
}

async function savePronunciation(story: Entity, path: string, pronunciation: Pronunciation) {
  await invoke("update_entity", { path, entity: { ...story, pronunciation }, base: story });
}

export function PronunciationSection({ story, storyPath, onReload }: {
  story: Entity;
  storyPath: string;
  onReload: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const enabled = useReadAloudEnabled();
  // The word being edited; "" for a new one.
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const words = story.pronunciation ?? {};
  const entries = Object.entries(words).sort(([a], [b]) => a.localeCompare(b, i18n.resolvedLanguage));
  if (!enabled && !entries.length) return null;

  async function remove(word: string) {
    setBusy(true);
    setError(null);
    const { [word]: _, ...rest } = words;
    try {
      await savePronunciation(story, storyPath, rest);
      await onReload();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const form = (word: string) => <PronunciationForm story={story} storyPath={storyPath} word={word} onReload={onReload} onClose={() => setEditing(null)} />;
  return (
    <section className="mt-8">
      <h2 className="text-xs font-semibold text-ink-secondary uppercase tracking-wide mb-2">{t("pronunciation.title")}</h2>
      <div className="border border-line rounded-lg bg-surface-1/30 divide-y divide-line">
        {entries.map(([word, spoken]) => (
          <div key={word} className="px-3 py-2">
            {editing === word ? form(word) : (
              <div className="flex items-center gap-3 text-sm">
                <span className="min-w-0 flex-1 break-words">
                  <span className="text-ink">{word}</span> <span className="text-ink-faint">→</span> <span className="text-ink-secondary">{spoken}</span>
                </span>
                <Listen id={`entry:${word}`} text={spoken} />
                <button type="button" onClick={() => setEditing(word)} disabled={busy} aria-label={t("pronunciation.edit", { word })} title={t("pronunciation.edit", { word })} className="text-ink-faint hover:text-ink"><Pencil size={13} /></button>
                <button type="button" onClick={() => void remove(word)} disabled={busy} aria-label={t("pronunciation.remove", { word })} title={t("pronunciation.remove", { word })} className="text-ink-faint hover:text-red-400"><Trash2 size={13} /></button>
              </div>
            )}
          </div>
        ))}
        <div className="px-3 py-2">
          {editing === "" ? form("") : (
            <button type="button" onClick={() => setEditing("")} className="inline-flex items-center gap-1 text-xs text-ink-muted hover:text-ink">
              <Plus size={13} /> {t("pronunciation.add")}
            </button>
          )}
        </div>
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-red-400">{error}</p>}
    </section>
  );
}
