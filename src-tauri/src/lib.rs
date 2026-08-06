// ============ Sweb-Tauri-App (Bibliothek) ============
// Enthält die App-Setup-Logik und die IPC-Commands. main.rs ruft run() auf.
// Die eigentliche Backend-Logik (Parser, Graph) kommt aus der `sweb`-Crate
// (Pfad-Dependency auf das Root-Projekt).

use serde::Serialize;
use sweb::graph::Edge;
use sweb::model::Entity;
use sweb::parser;
use sweb::watcher;
use tauri::{Emitter, Manager};
use std::path::PathBuf;

// Die Antwortform des `load_story`-Commands: alle Entitäten + alle Kanten.
// Das ist kein Duplikat des Modells — nur ein Container, der die beiden
// Listen zusammen als eine JSON-Antwort bündelt.
#[derive(Serialize)]
struct StoryData {
    entities: Vec<Entity>,
    edges: Vec<Edge>,
}

// ============ IPC-Commands ============
// Jeder Command wird von der Web-UI über `invoke("name", args)` aufgerufen.
// Tauri serialisiert Argumente (JSON) und Rückgabewert automatisch.

// Lädt einen Story-Ordner, baut den Graph und gibt alle Entitäten + Kanten zurück.
// Die UI ruft das beim Start auf, um den Graph anzuzeigen.
#[tauri::command]
fn load_story(path: String) -> Result<StoryData, String> {
    let root = PathBuf::from(&path);
    let loaded = parser::load_entities(&root);
    let entities: Vec<Entity> = loaded.into_iter().map(|(_p, e)| e).collect();
    let graph = sweb::graph::build_graph(entities);
    Ok(StoryData {
        entities: graph.entities,
        edges: graph.edges,
    })
}

// Gibt alle Szenen zurück, in denen ein Character vorkommt (Fokus oder anwesend).
// Nutzt die Graph-Abfrage `scenes_with_character`.
#[tauri::command]
fn scenes_with_character(path: String, character_id: String) -> Result<Vec<String>, String> {
    let root = PathBuf::from(&path);
    let loaded = parser::load_entities(&root);
    let entities: Vec<Entity> = loaded.into_iter().map(|(_p, e)| e).collect();
    let graph = sweb::graph::build_graph(entities);
    let scenes = graph.scenes_with_character(&character_id);
    Ok(scenes.iter().map(|s| s.common.id.clone()).collect())
}

// Der Story-Ordner, den die App beobachtet. (Später: vom Nutzer wählbar.)
const STORY_PATH: &str = "/path/to/story";

// Baut die Tauri-App. `run()` ist der Einstiegspunkt, den main.rs aufruft.
pub fn run() {
    tauri::Builder::default()
        // Die Commands registrieren, damit die Web-UI sie aufrufen kann.
        .invoke_handler(tauri::generate_handler![load_story, scenes_with_character])
        // Wenn das Fenster geschlossen wird, die App beenden. Sonst bleibt der
        // Prozess (mit dem Watcher-Thread) im Hintergrund weiterlaufen.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                window.app_handle().exit(0);
            }
        })
        .setup(|app| {
            // Beim Start: das Hauptfenster holen (für spätere Updates).
            let _window = app.get_webview_window("main");

            // Den Datei-Watcher starten. Bei jeder .md-Änderung feuert er ein
            // "story-changed"-Event an die Web-UI, die dann den Graph neu lädt.
            // `app.handle().clone()`: das AppHandle ist Send + 'static, passt
            // also in den Watcher-Callback (der bis Prozessende lebt).
            let handle = app.handle().clone();
            let root = PathBuf::from(STORY_PATH);
            std::thread::spawn(move || {
                if let Err(err) = watcher::watch(&root, move |_path| {
                    // Event an die UI senden. Die UI hört mit `listen` darauf.
                    let _ = handle.emit("story-changed", "story files changed");
                }) {
                    eprintln!("Watcher konnte nicht starten: {err}");
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten der Tauri-App");
}
