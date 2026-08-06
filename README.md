# Sweb — Story-Web

Beziehungs-/Graph-Workbench über Markdown für Story-Organisation. Rust/Tauri-Lernprojekt.

## Verzeichnisstruktur (Tauri-Standard)

```
sweb/
├── Cargo.toml          # Rust-Backend (Root-Ebene — Tauri erwartet das hier)
├── src/                # Rust-Code (Backend-Logik: Parser, Graph, Views)
│   └── main.rs
├── src-tauri/          # Tauri-spezifischer Rust-Code (KOMMT SPÄTER)
│   ├── Cargo.toml      #   Tauri-Abhängigkeiten
│   ├── tauri.conf.json #   Tauri-Konfiguration
│   └── icons/          #   App-Icons
├── ui/                 # Frontend (React/Vite/Tailwind) — KOMMT SPÄTER
│   ├── package.json
│   ├── vite.config.ts
│   └── src/
└── README.md
```

## Warum diese Struktur?

- **Cargo.toml auf Root-Ebene**: Tauri erwartet das Rust-Projekt an der Wurzel. So bleibt es kompatibel, wenn `src-tauri/` dazukommt.
- **`src/` = Backend-Logik**: Der reine Rust-Code (Markdown-Parser, Frontmatter-Schema, Graph). Das ist das, was wir JETZT bauen.
- **`src-tauri/` = Tauri-Klebstoff**: Nur die Tauri-spezifischen Teile (Fenster, IPC-Brücke zur UI). Kommt später, wenn wir die UI anbinden.
- **`ui/` = Frontend**: React/Vite/Tailwind, getrennt vom Rust. Tauri findet es automatisch.

## Aktueller Stand

- [x] Rust-Projekt angelegt (Cargo.toml + src/main.rs)
- [x] Erster Parser-Baustein: liest `_beispiel/scene-104.md`, parst Frontmatter in `Entity`-Enum
- [ ] `src-tauri/` (wenn UI dazukommt)
- [ ] `ui/` (wenn UI dazukommt)

## Bauen & Testen

```bash
cargo run   # baut und führt den Parser aus
```

## Datenmodell

Siehe Obsidian: `/workspace/obsidian/stories/` (Entities.md, Frontmatter.md, _beispiel/).
