// Tauri-Build-Skript. Wird von Cargo vor dem Kompilieren ausgeführt.
// `tauri_build::build()` generiert den Code, der die tauri.conf.json einliest
// (Fenster, Identifier, Frontend-Pfad) und in die Binary einbettet.
fn main() {
    tauri_build::build()
}
