// ============ Sweb-Tauri-App (Bibliothek) ============
// Enthält die App-Setup-Logik und die IPC-Commands. main.rs ruft run() auf.
// Die eigentliche Backend-Logik (Parser, Graph) kommt aus der `sweb`-Crate
// (Pfad-Dependency auf das Root-Projekt).

use tauri::Manager;

// Ein IPC-Command: wird von der Web-UI über `invoke("greet", ...)` aufgerufen.
// Tauri serialisiert die Argumente (JSON) und den Rückgabewert automatisch.
// Das ist der Kanal zwischen Web-App (im Fenster) und Rust-Backend.
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hallo, {name}! Das ist Sweb.")
}

// Baut die Tauri-App. `run()` ist der Einstiegspunkt, den main.rs aufruft.
pub fn run() {
    tauri::Builder::default()
        // Die Commands registrieren, damit die Web-UI sie aufrufen kann.
        .invoke_handler(tauri::generate_handler![greet])
        .setup(|app| {
            // Beim Start: das Hauptfenster holen (für spätere Updates).
            let _window = app.get_webview_window("main");
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten der Tauri-App");
}
