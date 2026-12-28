/** readAloud — the app's one reader, and whether reading aloud is switched on. The
 *  reader lives outside the views, so that it goes on when the view changes. */

import { useSyncExternalStore } from "react";
import { invoke } from "../runtime/tauri";
import type { Settings, SpeechSettings } from "../types";
import { SETTINGS_SAVED_EVENT } from "./settingsEvents";
import { Reader, type Speak } from "./speech";

export const DEFAULT_SPEECH: SpeechSettings = {
  source: "service",
  service_url: "",
  service_voice: "default",
  ollama_url: "",
  ollama_model: "phonon:de",
  ollama_voice: "default",
};

/** Speaks as `speech` says; without it, as the saved settings do. */
export const speakWith = (speech?: SpeechSettings): Speak => (text) => invoke<ArrayBuffer>("speak", { text, speech });

export const reader = new Reader(speakWith());

export function useReading() {
  return useSyncExternalStore(reader.subscribe, reader.snapshot);
}

let enabled = false;
let watching = false;
const listeners = new Set<() => void>();

async function refresh() {
  const settings = await invoke<Settings>("load_settings").catch(() => null);
  const next = !!settings && (settings.speech ?? DEFAULT_SPEECH).source !== "off";
  if (next === enabled) return;
  enabled = next;
  if (!enabled) reader.stop();
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!watching) {
    watching = true;
    window.addEventListener(SETTINGS_SAVED_EVENT, () => void refresh());
    void refresh();
  }
  return () => { listeners.delete(listener); };
}

export function useReadAloudEnabled(): boolean {
  return useSyncExternalStore(subscribe, () => enabled);
}
