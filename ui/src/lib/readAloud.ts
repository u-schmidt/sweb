/** readAloud — the app's one reader, and whether reading aloud is switched on. The
 *  reader lives outside the views, so that it goes on when the view changes. */

import { useSyncExternalStore } from "react";
import { invoke } from "../runtime/tauri";
import type { Pronunciation, Settings, SpeechSettings } from "../types";
import { pronounce } from "./pronunciation";
import { SETTINGS_SAVED_EVENT } from "./settingsEvents";
import { Reader, type Place, type Speak } from "./speech";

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

// The open story's list. Taken when a piece is sent, so that a change holds for all
// that has not been prepared yet.
let words: Pronunciation = {};

export function setPronunciation(next: Pronunciation | undefined) {
  words = next ?? {};
}

export const reader = new Reader((text) => speakWith()(pronounce(text, words)));

export function useReading() {
  return useSyncExternalStore(reader.subscribe, reader.snapshot);
}

/** The paragraph of `scene` being read, if any. */
export function usePlace(scene: string | undefined): Place | null {
  return useSyncExternalStore(reader.subscribe, () => {
    const { place } = reader.snapshot();
    return place && place.scene === scene ? place : null;
  });
}

// Someone asked to see the paragraph being read. The view that has it takes the
// request; one opened for it does so once it is there.
let showRequested = false;
const showListeners = new Set<() => void>();

/** Whether an open view showed it. */
export function requestShow(): boolean {
  showRequested = true;
  showListeners.forEach((listener) => listener());
  return !showRequested;
}

export function takeShowRequest(): boolean {
  const requested = showRequested;
  showRequested = false;
  return requested;
}

/** Listens while `place` is being read. After a jump the view still has the old place
 *  for a moment; the request then waits for the new one. */
export function onShowRequest(place: Place, show: () => void): () => void {
  const listener = () => { if (reader.snapshot().place === place) show(); };
  showListeners.add(listener);
  return () => { showListeners.delete(listener); };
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
