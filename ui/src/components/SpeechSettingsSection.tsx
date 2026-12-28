/** The settings for reading aloud: who speaks, where it answers, and the voice, as
 *  the source itself lists them. */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw, Volume2 } from "lucide-react";
import { speakWith } from "../lib/readAloud";
import { invoke } from "../runtime/tauri";
import type { SpeechModel, SpeechSettings } from "../types";
import Dropdown from "./Dropdown";
import { ReadAloudButton } from "./ReadAloud";

const isThisComputer = (url: string) => !url.trim() || /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(url.trim());

export default function SpeechSettingsSection({ value, onChange }: {
  value: SpeechSettings;
  onChange: (value: SpeechSettings) => void;
}) {
  const { t } = useTranslation();
  const [models, setModels] = useState<SpeechModel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState(0);
  const { source } = value;
  const ollama = source === "ollama";
  const url = ollama ? value.ollama_url : value.service_url;
  const set = (change: Partial<SpeechSettings>) => onChange({ ...value, ...change });

  // Asks once the address has been typed.
  useEffect(() => {
    setModels(null);
    setError(null);
    if (source === "off") return;
    let current = true;
    const timer = setTimeout(() => {
      invoke<SpeechModel[]>("speech_models", { speech: value })
        .then((found) => { if (current) setModels(found); })
        .catch((e) => { if (current) setError(String(e)); });
    }, 400);
    return () => { current = false; clearTimeout(timer); };
    // Voice and model do not change what there is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, url, asked]);

  const voice = ollama ? value.ollama_voice : value.service_voice;
  const voices = (ollama ? models?.find((m) => m.name === value.ollama_model) : models?.[0])?.voices ?? [];
  // What is set stays visible, also when the source does not list it.
  const options = (names: string[], chosen: string) => [...new Set([...names, chosen].filter(Boolean))].map((name) => ({
    value: name,
    label: name === "default" ? t("readAloud.defaultVoice") : models && !names.includes(name) ? t("readAloud.notThere", { name }) : name,
  }));

  return (
    <section>
      <h2 className="text-xs font-medium text-ink-secondary uppercase tracking-wide mb-3 flex items-center gap-2">
        <Volume2 size={13} /> {t("readAloud.start")}
      </h2>
      <div className="space-y-3">
        <div>
          <label htmlFor="speech-source" className="text-ink-muted text-xs">{t("readAloud.source")}</label>
          <Dropdown
            id="speech-source"
            className="mt-1 w-full"
            value={source}
            showEmptyOption={false}
            options={(["off", "service", "ollama"] as const).map((name) => ({ value: name, label: t(`readAloud.sources.${name}`) }))}
            onChange={(name) => set({ source: name as SpeechSettings["source"] })}
          />
        </div>
        {source !== "off" && (
          <>
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">{t("readAloud.address")}</span>
              <input
                value={url}
                onChange={(e) => set(ollama ? { ollama_url: e.target.value } : { service_url: e.target.value })}
                placeholder={ollama ? "http://127.0.0.1:11434" : "http://127.0.0.1:8880"}
                className="mt-1 w-full bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
              />
              <span className={`block mt-1 text-xs ${ollama && !isThisComputer(url) ? "text-amber-500" : "text-ink-muted"}`}>
                {t(!ollama ? "readAloud.serviceHint" : isThisComputer(url) ? "readAloud.ollamaHint" : "readAloud.ollamaElsewhere")}
              </span>
            </label>
            {ollama && (
              <div>
                <label htmlFor="speech-model" className="text-ink-muted text-xs">{t("readAloud.model")}</label>
                <Dropdown
                  id="speech-model"
                  className="mt-1 w-full"
                  value={value.ollama_model}
                  showEmptyOption={false}
                  options={options(models?.map((m) => m.name) ?? [], value.ollama_model)}
                  onChange={(name) => {
                    const has = models?.find((m) => m.name === name)?.voices ?? [];
                    const usual = !has.length || has.includes("default") ? "default" : has[0];
                    set({ ollama_model: name, ollama_voice: has.includes(voice) ? voice : usual });
                  }}
                />
              </div>
            )}
            <div>
              <label htmlFor="speech-voice" className="text-ink-muted text-xs">{t("readAloud.voice")}</label>
              <Dropdown
                id="speech-voice"
                className="mt-1 w-full"
                value={voice || "default"}
                showEmptyOption={false}
                options={options(["default", ...voices], voice)}
                onChange={(name) => set(ollama ? { ollama_voice: name } : { service_voice: name })}
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <ReadAloudButton
                always
                what="settings:sample"
                label={t("readAloud.sample")}
                sections={() => [{ label: t("readAloud.sample"), text: t("readAloud.sampleText") }]}
                speak={speakWith(value)}
              />
              <button type="button" onClick={() => setAsked((n) => n + 1)} className="inline-flex items-center gap-1 text-[11px] text-ink-faint hover:text-ink-secondary">
                <RefreshCw size={11} /> {t("readAloud.askAgain")}
              </button>
              {!models && !error && <span className="text-xs text-ink-muted">{t("readAloud.asking")}</span>}
              {ollama && models?.length === 0 && <span className="text-xs text-ink-muted">{t("readAloud.noModels")}</span>}
              {error && <span role="alert" className="basis-full text-xs text-red-400">{error}</span>}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
