# Sweb — Story-Web

Beziehungs-/Graph-Workbench über Markdown für Story-Organisation. Rust/Tauri-Lernprojekt.

## Verzeichnisstruktur (Tauri-Standard)

```
sweb/
├── Cargo.toml          # Rust-Backend (Root-Ebene — Tauri erwartet das hier)
├── src/                # Rust-Code (Backend-Logik: Parser, Graph, Watcher)
│   ├── lib.rs          #   Exportiert die Logik als Bibliothek (für Tauri)
│   ├── main.rs         #   CLI-Einstiegspunkt (cargo run)
│   ├── model.rs        #   Alle Structs + Entity-Enum
│   ├── parser.rs       #   Markdown-Frontmatter-Parser
│   ├── graph.rs        #   Typisierter Graph + Abfragen
│   └── watcher.rs      #   Datei-Watcher (live auf Änderungen)
├── src-tauri/          # Tauri-Hülle (Fenster + IPC zur UI)
│   ├── Cargo.toml      #   Tauri-Abhängigkeiten + Pfad-Dependency auf ../ (sweb)
│   ├── tauri.conf.json #   Tauri-Konfiguration (Fenster, Frontend-Pfad)
│   ├── build.rs        #   Tauri-Build-Skript
│   ├── icons/          #   App-Icons
│   └── src/
│       ├── lib.rs      #   App-Setup + IPC-Commands
│       └── main.rs     #   Tauri-Einstiegspunkt
├── ui/                 # Frontend (React/Vite/TypeScript)
│   ├── package.json
│   ├── vite.config.ts
│   └── src/
│       ├── main.tsx
│       └── App.tsx     #   Ruft Rust-Commands über IPC auf
└── README.md
```

## Warum diese Struktur?

- **Cargo.toml auf Root-Ebene**: Das Rust-Backend ist ein eigenes Cargo-Projekt. `src-tauri/` importiert es per **Pfad-Dependency** (`sweb = { path = "../" }`).
- **`src/lib.rs`**: Damit Tauri die Backend-Logik nutzen kann, muss sie als **Bibliothek** exportiert werden. `main.rs` (CLI) und `src-tauri` nutzen dieselbe Logik über `sweb::`.
- **`src-tauri/` = Tauri-Klebstoff**: Nur Fenster + IPC. Die eigentliche Logik bleibt in `src/`.
- **`ui/` = Frontend**: React/Vite/TypeScript, getrennt vom Rust. Tauri findet es über `frontendDist`/`devUrl`.

## Bauen & Testen

```bash
# Backend-Logik testen (ohne GUI)
cargo test

# CLI (Parser + Graph + Watcher im Terminal)
cargo run -- /pfad/zum/story-ordner

# Desktop-App (braucht ein Display — auf dem Mac)
cd ui && npm install
cd .. && cargo tauri dev
```

## Aktueller Stand

- [x] Rust-Projekt angelegt (Cargo.toml + src/main.rs)
- [x] Parser: liest Markdown-Frontmatter, parst in `Entity`-Enum (9 Entitäten)
- [x] Graph: typisierter Graph + Abfragen (Szenen, Chapters, Storylines, Timeline)
- [x] Tests: 31 Unit-Tests (Parser + Graph)
- [x] Datei-Watcher: live auf .md-Änderungen reagierend
- [x] Tauri-Gerüst: `src-tauri/` + `ui/` aufgesetzt, IPC-Command `greet` funktioniert
- [ ] UI: echte Sichten (Graph, Timeline, Filter) statt nur `greet`-Test

## Datenmodell

Siehe Obsidian: `/workspace/obsidian/stories/` (Entities.md, Frontmatter.md, _beispiel/).
