# Sweb — Story-Web

Beziehungs-/Graph-Workbench über Markdown für Story-Organisation. Rust/Tauri-Lernprojekt.

## Verzeichnisstruktur (Tauri-Standard)

```
sweb/
├── Cargo.toml          # Rust-Backend (Root-Ebene — Tauri erwartet das hier)
├── src/                # Rust-Code (Backend-Logik: Parser, Graph, Watcher, ...)
│   ├── lib.rs          #   Exportiert die Logik als Bibliothek (für Tauri)
│   ├── main.rs         #   CLI-Einstiegspunkt (cargo run)
│   ├── model.rs        #   Alle Structs + Entity-Enum
│   ├── parser.rs       #   Markdown-Frontmatter-Parser
│   ├── writer.rs       #   Schreibt Entities zurück auf Disk (Frontmatter + Body)
│   ├── graph.rs        #   Typisierter Graph + Abfragen
│   ├── diff.rs         #   Entity-Diff zwischen zwei Git-Checkpoints (fürs Chat-Wiederherstellen)
│   ├── images.rs       #   Bild-Pool (content-hash-benannt) + Thumbnails
│   ├── versioning.rs   #   Unsichtbares Git-Sicherheitsnetz (Checkpoint-Commits, siehe unten)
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
│       ├── App.tsx          #   Navigation (Stack), lädt Story, ruft Rust-Commands über IPC auf
│       ├── mock/             #   Mock-Backend für Browser-Dev ohne Tauri-Shell
│       └── components/       #   Eine Seite/View pro Entitätstyp + Chat, Graph, Timeline, Editor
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

- [x] Parser: liest Markdown-Frontmatter, parst in `Entity`-Enum (9 Entitäten)
- [x] Writer: schreibt Entities zurück auf Disk (Frontmatter + Body, kanonische Unterordner)
- [x] Graph: typisierter Graph + Abfragen (Szenen, Chapters, Timeline, benannte Beziehungen)
- [x] Bild-Pool: content-hash-benannte Bilder + Thumbnails
- [x] Datei-Watcher: live auf .md-Änderungen reagierend
- [x] Tests: `cargo test` (Parser, Writer, Graph, Images, Versioning — wächst laufend, siehe Testlauf statt einer hier gepflegten Zahl)
- [x] Desktop-UI (Tauri + React): Sichten für alle Entitäten, Graph-View, Timeline, Markdown-Editor
- [x] Vereinheitlichter Navigations-Stack (ein "Zurück" über alle Sichten hinweg, nicht nur im Editor)
- [x] Chat-Panel: Anbindung an einen entfernten Coding-Agenten ("Hermes") zum Bearbeiten der Story per Chat
- [x] Git-Sicherheitsnetz: unsichtbares, eingebettetes Git-Repo pro Story (via `gix`, kein System-Git nötig),
      automatische Checkpoint-Commits vor/nach jedem Chat-Turn, mit In-App-Wiederherstellung (Button neben
      der jeweiligen Chat-Nachricht, siehe `git_restore`) — Diff-Ansicht siehe `src/diff.rs`

## Dokumentation

- [`docs/architecture.md`](docs/architecture.md): Wie Sweb heute aufgebaut ist
- [`docs/decisions.md`](docs/decisions.md): Warum es so gebaut ist

## Datenmodell

Siehe [`docs/agent-skills/sweb-story-authoring/SKILL.md`](docs/agent-skills/sweb-story-authoring/SKILL.md) (Story-Dateibaum, Entitäten, Frontmatter).

## Lizenz

Sweb steht unter der [MIT-Lizenz](LICENSE).
