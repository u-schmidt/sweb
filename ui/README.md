# ui/ — Frontend (React/Vite/TypeScript)

Die Web-App, die im Tauri-Fenster läuft.

- `package.json` — React, Vite, TypeScript, @tauri-apps/api
- `vite.config.ts` — Vite-Konfiguration (Port 1420, Tauri-Plugin)
- `src/main.tsx` — React-Einstiegspunkt
- `src/App.tsx` — Test-UI, ruft den Rust-Command `greet` über IPC auf

## Wie die UI mit Rust spricht (IPC)

Die UI kann nicht direkt auf Rust-Funktionen zugreifen. Sie ruft sie über `invoke` auf:

```ts
import { invoke } from "@tauri-apps/api/core";
const result = await invoke<string>("greet", { name: "World" });
```

Das ruft den Rust-Command `greet` in `src-tauri/src/lib.rs` auf. Tauri serialisiert die Argumente (JSON) und den Rückgabewert automatisch.

## Bauen

```bash
npm install
npm run dev   # Vite-Dev-Server auf Port 1420 (Tauri erwartet das)
```
