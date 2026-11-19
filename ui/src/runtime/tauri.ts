/** runtime/tauri — Ersatz für den direkten `@tauri-apps/api`-Import.
 *
 *  Läuft die App im echten Tauri-Fenster (Desktop), werden die echten
 *  Tauri-APIs durchgereicht. Läuft sie stattdessen in einem gewöhnlichen
 *  Browser-Tab (z.B. `npm run dev` ohne `cargo tauri dev`, für schnelles
 *  UI-Testen), gibt es dort kein `window.__TAURI_INTERNALS__` — dann springt
 *  ein In-Memory-Mock-Backend ein (siehe ../mock/mockBackend.ts), das dieselben
 *  Commands mit Fixture-Daten beantwortet. So bleibt die komplette App im
 *  Browser klickbar, ohne dass die Desktop-App irgendetwas davon merkt: die
 *  Weiche entscheidet zur Laufzeit, nicht beim Bauen.
 *
 *  Alle Komponenten importieren `invoke`/`listen`/`convertFileSrc` ab jetzt
 *  von HIER statt direkt von `@tauri-apps/api/*`. */

import * as realCore from "@tauri-apps/api/core";
import * as realEvent from "@tauri-apps/api/event";
import type { UnlistenFn } from "@tauri-apps/api/event";
import i18n from "i18next";
import { CommandError, commandErrorMessage, isCommandFailure } from "../lib/commandError";
import { mockInvoke, mockListen } from "../mock/mockBackend";

function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

// Nur im echten macOS-Tauri-Fenster stehen native Traffic-Light-Buttons über
// dem Inhalt (siehe trafficLightPosition in tauri.conf.json) — die Kopfzeile
// muss dafür Platz lassen. Im Browser-Dev-Modus oder auf anderen Plattformen
// gibt es keine, dort braucht es auch keinen Abstand.
export function isMacTauriWindow(): boolean {
  return inTauri() && typeof navigator !== "undefined" && navigator.platform.startsWith("Mac");
}

export function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const response = inTauri() ? realCore.invoke<T>(cmd, args) : mockInvoke(cmd, args ?? {}) as Promise<T>;
  return response.catch((error: unknown) => {
    if (!isCommandFailure(error)) throw error;
    if (error.detail) console.warn(`[sweb] ${cmd}: ${error.code}`, error.detail);
    throw new CommandError(error, commandErrorMessage(error, i18n.t));
  });
}

export function listen<T>(
  event: string,
  handler: (event: { payload: T }) => void
): Promise<UnlistenFn> {
  if (inTauri()) return realEvent.listen<T>(event, handler);
  return mockListen<T>(event, handler);
}

export function convertFileSrc(path: string, protocol = "asset"): string {
  if (inTauri()) return realCore.convertFileSrc(path, protocol);
  // Im Mock-Modus gibt es keinen echten Asset-Server — der rohe Pfad lädt im
  // Browser nicht, aber die Bild-Komponenten fallen dann sauber auf ihren
  // "Bild fehlt"-Zustand zurück (kein Crash).
  return path;
}
