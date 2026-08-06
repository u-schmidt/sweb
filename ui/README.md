# ui/ — Frontend (React/Vite/Tailwind)

Dieser Ordner wird angelegt, wenn wir die UI bauen. Er enthält dann:

- `package.json` — React, Vite, Tailwind, TypeScript
- `vite.config.ts` — Vite-Konfiguration (Tauri-Plugin)
- `src/` — React-Komponenten (Graph, Timeline, Filter)

Die UI kommuniziert über Tauri-IPC mit dem Rust-Backend in `../src/` — sie ruft Funktionen auf wie "gib alle Szenen mit Felix" und bekommt die Daten zurück.
