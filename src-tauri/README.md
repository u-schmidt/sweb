# src-tauri/ — Tauri-Hülle

Der Tauri-spezifische Rust-Code: Fenster + IPC-Brücke zur UI.

- `Cargo.toml` — Tauri-Abhängigkeiten + **Pfad-Dependency** auf `../` (die `sweb`-Backend-Logik)
- `tauri.conf.json` — Tauri-Konfiguration (Fenster, Frontend-Pfad, Identifier)
- `build.rs` — Tauri-Build-Skript (generiert Code aus der Config)
- `src/lib.rs` — App-Setup + IPC-Commands (z.B. `load_story`, `create_scene`, `git_checkpoint`, `git_restore`, ...)
- `src/main.rs` — Tauri-Einstiegspunkt (ruft `sweb_tauri_lib::run()`)
- `icons/` — App-Icons

Die eigentliche Backend-Logik (Parser, Graph, Watcher) bleibt in `../src/` — `src-tauri/` ist nur der Klebstoff, der die UI mit dem Backend verbindet (IPC).

## Warum Pfad-Dependency?

Das Root-Projekt (`../`) ist ein eigenes Cargo-Projekt. Damit Tauri die Backend-Logik nutzen kann, wird sie als Bibliothek (`lib.rs`) exportiert und hier per `sweb = { path = "../" }` importiert. So nutzen CLI (`cargo run` im Root) und Desktop-App dieselbe Logik.

## Bauen

```bash
# Im Root: cargo tauri dev  (braucht ein Display)
```
