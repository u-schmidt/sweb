// ============ Sweb-Bibliothek ============
// Exportiert die Backend-Logik als Bibliothek, damit `src-tauri/` sie über
// eine Pfad-Dependency importieren kann (siehe src-tauri/Cargo.toml).
//
// Vorher war das Root-Projekt nur ein Binary (main.rs). Damit Tauri die
// Backend-Logik nutzen kann, muss sie als `lib` verfügbar sein. main.rs bleibt
// als CLI-Einstiegspunkt erhalten (cargo run), nutzt aber jetzt diese Lib.

pub mod cache;
pub mod cull;
pub mod diff;
mod frontmatter_edit;
pub mod graph;
pub mod image_frames;
pub mod images;
pub mod model;
pub mod parser;
pub mod revision;
mod persistence;
pub mod scene_format;
pub mod tablet;
pub mod versioning;
pub mod watcher;
pub mod write_error;
pub mod writer;
