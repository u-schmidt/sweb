import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { applyLanguage, i18nReady } from "./i18n";
import { applyTheme, initTheme } from "./lib/theme";
import { applyEditorFont, initEditorFont } from "./lib/editorFont";
import { invoke } from "./runtime/tauri";
import type { Settings } from "./types";
import "./styles.css";

// Vor dem ersten Render anwenden — sonst blitzt kurz das dunkle Standard-
// Theme auf, bevor die async geladenen Settings eintreffen (siehe theme.ts).
initTheme();
initEditorFont();

async function start() {
  const [startupSettings] = await Promise.all([
    invoke<Settings>("load_settings").catch((error: unknown) => {
      console.warn("Could not load settings:", error);
      return null;
    }),
    i18nReady,
  ]);
  if (startupSettings) {
    applyTheme(startupSettings.theme);
    applyEditorFont(startupSettings.editor_font);
    await applyLanguage(startupSettings.language);
  }
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App startupSettings={startupSettings} />
    </React.StrictMode>
  );
}

void start();
