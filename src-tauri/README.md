# src-tauri/ — Tauri-spezifischer Rust-Code

Dieser Ordner wird angelegt, wenn wir die UI anbinden. Er enthält dann:

- `Cargo.toml` — Tauri-Abhängigkeiten (tauri, tauri-build)
- `tauri.conf.json` — Tauri-Konfiguration (Fenster, Frontend-Pfad, Identifier)
- `src/main.rs` — Tauri-Einstiegspunkt (ruft die Backend-Logik aus `../src/` auf)
- `icons/` — App-Icons

Die eigentliche Backend-Logik (Parser, Graph, Views) bleibt in `../src/` — `src-tauri/` ist nur der Klebstoff, der die UI mit dem Backend verbindet (IPC).
