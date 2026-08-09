// ============ Sweb-Tauri-App (Bibliothek) ============
// Enthält die App-Setup-Logik und die IPC-Commands. main.rs ruft run() auf.
// Die eigentliche Backend-Logik (Parser, Graph) kommt aus der `sweb`-Crate
// (Pfad-Dependency auf das Root-Projekt).

use serde::{Deserialize, Serialize};
use std::io::Read;
use sweb::graph::{Edge, TimelineItem};
use sweb::model::Entity;
use sweb::parser;
use sweb::watcher;
use tauri::{Emitter, Manager, State};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

// ============ App-Zustand ============
// Hält den aktuell geladenen Story-Ordner. Wird vom `open_story`-Command
// gesetzt, wenn der Nutzer einen Ordner wählt. Der Watcher liest ihn, um zu
// wissen, welchen Ordner er beobachten soll.
struct AppState {
    story_path: Mutex<Option<PathBuf>>,
    image_pool: Mutex<Option<(String, sweb::images::ImagePool)>>,
    watcher: Mutex<Option<watcher::ManagedWatcher>>,
    // Shutdown-Flag: wird beim Beenden auf false gesetzt, damit die
    // watcher_loop ihren letzten Watcher fallenlassen und sauber enden kann.
    running: AtomicBool,
}

// ============ Settings ============
// Persistente App-Einstellungen, gespeichert als JSON im App-Config-Verzeichnis
// (macOS: ~/Library/Application Support/com.sweb.app/settings.json).
// Aktuell: letzter Story-Pfad (Auto-Open) + Bild-Pool-Pfad (für images:[]-Hashes).
#[derive(Serialize, Deserialize, Default)]
struct Settings {
    #[serde(default)]
    last_story_path: Option<String>,
    #[serde(default)]
    image_pool_path: Option<String>,
    // Standard-Ordner, den der Story-Dialog beim Öffnen vorschlägt.
    #[serde(default)]
    default_story_folder: Option<String>,
    // Bilder beim Import automatisch in den Story-Ordner kopieren.
    #[serde(default)]
    auto_copy_images: bool,
    // Darstellung; aktuell nur "dark" (Sweb ist dunkel), als Feld vorbereitet.
    #[serde(default)]
    theme: String,
    // API-Key für den Hermes-API-Server (Port 8643), den das Chat-Sidepanel
    // nutzt. Wird NUR in der echten Settings-Datei (App-Config-Verzeichnis)
    // gespeichert — nie im Repo. Die eingecheckte settings.example.json ist
    // nur eine Vorlage ohne Key.
    #[serde(default)]
    api_key: Option<String>,
    // Basis-URL des Hermes-API-Servers (Standard: http://127.0.0.1:8643).
    #[serde(default)]
    api_base_url: Option<String>,
    // Ab wie vielen Nachrichten das Chat-Panel eine "Neue Session empfohlen"-
    // Warnung zeigt (gegen das Token-Window). Default: 20.
    #[serde(default)]
    chat_session_warning_threshold: Option<usize>,
}

// Der Pfad zur Settings-Datei im App-Config-Verzeichnis. Erstellt das
// Verzeichnis, falls es noch nicht existiert.
fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Config-Verzeichnis nicht gefunden: {e}"))?;
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Config-Verzeichnis konnte nicht erstellt werden: {e}"))?;
    Ok(dir.join("settings.json"))
}

// Liest die Settings aus der JSON-Datei. Gibt Defaults zurück, wenn die Datei
// nicht existiert oder kaputt ist (kein fataler Fehler — Settings sind optional).
#[tauri::command]
fn load_settings(app: tauri::AppHandle) -> Result<Settings, String> {
    let path = settings_path(&app)?;
    if !path.exists() {
        return Ok(Settings::default());
    }
    let raw = std::fs::read_to_string(&path)
        .map_err(|e| format!("Settings konnten nicht gelesen werden: {e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("Settings-Datei ist kaputt: {e}"))
}

// Schreibt die Settings als JSON in die Datei.
#[tauri::command]
fn save_settings(app: tauri::AppHandle, settings: Settings) -> Result<(), String> {
    let path = settings_path(&app)?;
    let raw = serde_json::to_string_pretty(&settings)
        .map_err(|e| format!("Settings konnten nicht serialisiert werden: {e}"))?;
    std::fs::write(&path, raw)
        .map_err(|e| format!("Settings konnten nicht geschrieben werden: {e}"))?;
    Ok(())
}

// ─── Chat-History-Persistenz (Stufe C) ───
// Der Chat-Verlauf wird als JSON im App-Config-Verzeichnis gespeichert, damit
// er App-Neustarts überlebt. Nutzt dieselbe ChatMessage-Struct wie der Chat.

// Der Pfad zur Chat-History-Datei im App-Config-Verzeichnis.
fn chat_history_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Config-Verzeichnis nicht gefunden: {e}"))?;
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Config-Verzeichnis konnte nicht erstellt werden: {e}"))?;
    Ok(dir.join("chat_history.json"))
}

// Liest den gespeicherten Chat-Verlauf. Gibt eine leere Liste zurück, wenn
// keine Datei existiert oder sie kaputt ist (kein fataler Fehler).
#[tauri::command]
fn load_chat_history(app: tauri::AppHandle) -> Result<Vec<ChatMessage>, String> {
    let path = chat_history_path(&app)?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = std::fs::read_to_string(&path)
        .map_err(|e| format!("Chat-Verlauf konnte nicht gelesen werden: {e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("Chat-Verlauf-Datei ist kaputt: {e}"))
}

// Speichert den Chat-Verlauf als JSON.
#[tauri::command]
fn save_chat_history(app: tauri::AppHandle, messages: Vec<ChatMessage>) -> Result<(), String> {
    let path = chat_history_path(&app)?;
    let raw = serde_json::to_string_pretty(&messages)
        .map_err(|e| format!("Chat-Verlauf konnte nicht serialisiert werden: {e}"))?;
    std::fs::write(&path, raw)
        .map_err(|e| format!("Chat-Verlauf konnte nicht geschrieben werden: {e}"))?;
    Ok(())
}

// Ein Chat-Nachrichtenpaar für den Hermes-API-Server.
#[derive(Serialize, Deserialize, Clone)]
struct ChatMessage {
    role: String,
    content: String,
}

// Sendet eine Nachricht an den Hermes-API-Server (OpenAI-kompatibel) und gibt
// die Antwort des Agenten zurück. Läuft im Rust-Backend, weil die Tauri-WebView
// `fetch` zu http://127.0.0.1:8643 per CORS blockiert. Nutzt die Settings
// (api_base_url + api_key) für die Verbindung.
//
// `session_id` wird als `X-Hermes-Session-Id`-Header gesendet, damit der Agent
// den Kontext über mehrere Nachrichten hinweg behält. Das ist wichtig, weil die
// sonst automatisch abgeleitete Session-ID (Hash aus System-Prompt + erster
// Nachricht) brechen würde, sobald wir Kontext injizieren (der System-Prompt
// ändert sich bei jedem View-Wechsel).
#[tauri::command]
fn chat_completion(
    app: tauri::AppHandle,
    messages: Vec<ChatMessage>,
    session_id: String,
) -> Result<String, String> {
    let settings = load_settings(app)?;
    let base_url = settings
        .api_base_url
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:8643".to_string());
    let api_key = settings.api_key.unwrap_or_default();

    let url = format!("{}/v1/chat/completions", base_url.trim_end_matches('/'));
    let body = serde_json::json!({
        "model": "deepseek-v4-flash:0731-cloud",
        "messages": messages,
    });

    let resp = ureq::post(&url)
        .header("Content-Type", "application/json")
        .header("Authorization", &format!("Bearer {api_key}"))
        .header("X-Hermes-Session-Id", &session_id)
        .config()
        .timeout_per_call(Some(std::time::Duration::from_secs(120)))
        .build()
        .send_json(body)
        .map_err(|e| format!("API-Anfrage fehlgeschlagen: {e}"))?;

    let body_str = resp
        .into_body()
        .read_to_string()
        .map_err(|e| format!("API-Antwort nicht lesbar: {e}"))?;
    let json: serde_json::Value =
        serde_json::from_str(&body_str).map_err(|e| format!("API-Antwort nicht parsebar: {e}"))?;

    let reply = json
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .ok_or_else(|| "Unerwartete Antwort vom API-Server".to_string())?;

    Ok(reply.to_string())
}

// ─── Stufe B: Asynchrones Streaming über /v1/runs ───
// Startet einen Agent-Run, gibt run_id sofort zurück und streamt die
// Live-Chunks (message.delta) per `chat-delta`-Tauri-Event an die UI. Der
// Client kann den Run mit `stop_chat` abbrechen.

// Strukturierter Fehler für den Chat: `kind` erlaubt der UI, gezielt zu
// reagieren (Auth-Fehler → Settings prüfen, Network → Server down, Timeout).
#[derive(Serialize)]
struct ChatError {
    kind: String,
    message: String,
}

// Ordnet einen ureq-Fehler einer ChatError-Kategorie zu.
fn map_ureq_error(e: ureq::Error) -> ChatError {
    use ureq::Error as U;
    let kind = match &e {
        U::StatusCode(code) if *code == 401 || *code == 403 => "auth",
        U::StatusCode(_) => "http",
        U::Timeout(_) => "timeout",
        U::ConnectionFailed | U::Io(_) | U::HostNotFound => "network",
        _ => "unknown",
    };
    ChatError {
        kind: kind.to_string(),
        message: format!("{e}"),
    }
}

#[tauri::command]
fn start_chat(
    app: tauri::AppHandle,
    messages: Vec<ChatMessage>,
    session_id: String,
) -> Result<String, ChatError> {
    let settings = load_settings(app.clone()).map_err(|e| ChatError {
        kind: "settings".to_string(),
        message: e,
    })?;
    let base_url = settings
        .api_base_url
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:8643".to_string());
    let api_key = settings.api_key.unwrap_or_default();
    let base = base_url.trim_end_matches('/').to_string();

    // System-Prompt extrahieren (letzte system-Nachricht) — wird als instructions übergeben.
    let mut instructions: Option<String> = None;
    let mut conversation: Vec<ChatMessage> = Vec::new();
    let mut last_user: Option<String> = None;
    for m in &messages {
        match m.role.as_str() {
            "system" => instructions = Some(m.content.clone()),
            "user" => {
                last_user = Some(m.content.clone());
            }
            _ => {}
        }
    }
    // conversation_history = alles vor der letzten user-Nachricht.
    if let Some(last) = &last_user {
        let mut found_last = false;
        for m in &messages {
            if m.role == "user" && !found_last {
                if &m.content == last {
                    found_last = true;
                    continue;
                }
            }
            if m.role != "system" {
                conversation.push(m.clone());
            }
        }
    }

    let user_message = last_user.unwrap_or_default();
    if user_message.is_empty() {
        return Err(ChatError {
            kind: "input".to_string(),
            message: "Keine User-Nachricht gefunden".to_string(),
        });
    }

    let url = format!("{base}/v1/runs");
    let body = serde_json::json!({
        "model": "deepseek-v4-flash:0731-cloud",
        "input": user_message,
        "instructions": instructions,
        "conversation_history": conversation,
    });

    let resp = ureq::post(&url)
        .header("Content-Type", "application/json")
        .header("Authorization", &format!("Bearer {api_key}"))
        .header("X-Hermes-Session-Id", &session_id)
        .config()
        .timeout_per_call(Some(std::time::Duration::from_secs(10)))
        .build()
        .send_json(body)
        .map_err(map_ureq_error)?;

    let body_str = resp
        .into_body()
        .read_to_string()
        .map_err(|e| ChatError {
            kind: "http".to_string(),
            message: format!("Run-Antwort nicht lesbar: {e}"),
        })?;
    let json: serde_json::Value =
        serde_json::from_str(&body_str).map_err(|e| ChatError {
            kind: "http".to_string(),
            message: format!("Run-Antwort nicht parsebar: {e}"),
        })?;
    let run_id = json
        .get("run_id")
        .and_then(|r| r.as_str())
        .ok_or_else(|| ChatError {
            kind: "http".to_string(),
            message: "Keine run_id in der Antwort".to_string(),
        })?;

    // SSE-Stream in einem Thread lesen und deltas als `chat-delta`-Event emittieren.
    let stream_url = format!("{base}/v1/runs/{run_id}/events");
    let api_key2 = api_key.clone();
    std::thread::spawn(move || {
        eprintln!("[sweb-chat] SSE-Thread gestartet für {stream_url}");
        let resp = match ureq::get(&stream_url)
            .header("Authorization", &format!("Bearer {api_key2}"))
            .config()
            .timeout_per_call(Some(std::time::Duration::from_secs(180)))
            .build()
            .call()
        {
            Ok(r) => r,
            Err(e) => {
                eprintln!("[sweb-chat] SSE-Stream-Fehler: {e}");
                return;
            }
        };
        eprintln!("[sweb-chat] SSE-Stream verbunden, lese Events…");
        let mut reader = resp.into_body().into_reader();
        let mut buf = [0u8; 4096];
        let mut acc = String::new();
        loop {
            let n = match reader.read(&mut buf) {
                Ok(n) if n > 0 => n,
                Ok(_) => {
                    eprintln!("[sweb-chat] SSE-Stream zu Ende (EOF)");
                    break;
                }
                Err(e) => {
                    eprintln!("[sweb-chat] SSE-Read-Fehler: {e}");
                    break;
                }
            };
            acc.push_str(&String::from_utf8_lossy(&buf[..n]));
            // Datenzeilen aus dem SSE-Stream extrahieren.
            while let Some(pos) = acc.find('\n') {
                let line = acc[..pos].trim().to_string();
                acc = acc[pos + 1..].to_string();
                if let Some(data) = line.strip_prefix("data: ") {
                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(data) {
                        if let Some(ev) = v.get("event").and_then(|e| e.as_str()) {
                            eprintln!("[sweb-chat] Event: {ev}");
                            if ev == "message.delta" {
                                if let Some(delta) = v.get("delta").and_then(|d| d.as_str()) {
                                    let _ = app.emit("chat-delta", delta.to_string());
                                }
                            }
                            if ev == "run.completed" {
                                let _ = app.emit("chat-done", ());
                            }
                            if ev == "run.cancelled" {
                                let _ = app.emit("chat-cancelled", ());
                            }
                        }
                    }
                }
            }
        }
    });

    Ok(run_id.to_string())
}

// Bricht einen laufenden Agent-Run ab.
#[tauri::command]
fn stop_chat(app: tauri::AppHandle, run_id: String) -> Result<(), String> {
    let settings = load_settings(app)?;
    let base_url = settings
        .api_base_url
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:8643".to_string());
    let api_key = settings.api_key.unwrap_or_default();
    let base = base_url.trim_end_matches('/').to_string();

    let url = format!("{base}/v1/runs/{run_id}/stop");
    ureq::post(&url)
        .header("Authorization", &format!("Bearer {api_key}"))
        .config()
        .timeout_per_call(Some(std::time::Duration::from_secs(10)))
        .build()
        .send_empty()
        .map_err(|e| format!("Stop fehlgeschlagen: {e}"))?;
    Ok(())
}

// Die Antwortform des `load_story`-Commands: alle Entitäten + alle Kanten.
// Das ist kein Duplikat des Modells — nur ein Container, der die beiden
// Listen zusammen als eine JSON-Antwort bündelt.
#[derive(Serialize)]
struct StoryData {
    entities: Vec<Entity>,
    edges: Vec<Edge>,
    // Bodies nach Entitäts-ID (der Inhalt nach dem Frontmatter), für Anzeige/Editing.
    bodies: HashMap<String, String>,
    // Zeitpunkt der letzten Dateiänderung pro Entitäts-ID (Unix-Timestamp als String).
    modified_at: HashMap<String, String>,
}

// ============ IPC-Commands ============
// Jeder Command wird von der Web-UI über `invoke("name", args)` aufgerufen.
// Tauri serialisiert Argumente (JSON) und Rückgabewert automatisch.

// Öffnet den nativen Ordner-Dialog. Gibt den gewählten Pfad zurück (oder None,
// wenn der Nutzer abgebrochen hat). Setzt den App-Zustand auf den neuen Pfad.
//
// WICHTIG: `blocking_pick_folder()` blockiert den Haupt-Thread (UI-Thread) und
// friert die App ein. `pick_folder` gibt es nur mit Callback (kein Future).
// Deshalb überbrücken wir mit einem oneshot-Channel: der Callback sendet das
// Ergebnis, die async-Funktion wartet darauf. So läuft der Dialog nicht auf dem
// UI-Thread, die App bleibt reaktionsfähig.
#[tauri::command]
async fn open_story(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    // Channel: der Dialog-Callback sendet das Ergebnis hierher.
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();

    // Den nativen macOS-Ordner-Dialog öffnen. Der Callback wird aufgerufen,
    // wenn der Nutzer einen Ordner wählt (oder abbricht). Startet im
    // Standard-Ordner (default_story_folder), falls gesetzt.
    let default_folder = load_settings(app.clone())
        .ok()
        .and_then(|s| s.default_story_folder)
        .filter(|p| !p.is_empty());
    let mut dialog = app.dialog().file();
    if let Some(dir) = default_folder {
        dialog = dialog.set_directory(dir);
    }
    dialog.pick_folder(move |picked| {
        let _ = tx.send(picked.map(|p| p.to_string()));
    });

    // Auf das Ergebnis warten (ohne den UI-Thread zu blockieren).
    let picked = rx.await.map_err(|e| format!("Dialog-Fehler: {e}"))?;

    // Wenn ein Ordner gewählt wurde, im Zustand speichern UND in den Settings
    // persistieren (damit die App beim nächsten Start automatisch öffnet).
    // Bestehende Settings laden und nur last_story_path ändern (image_pool_path
    // bleibt erhalten, sonst würde es beim Story-Wechsel gelöscht).
    if let Some(path) = &picked {
        *state.story_path.lock().unwrap() = Some(PathBuf::from(path));
        let mut settings = load_settings(app.clone()).unwrap_or_default();
        settings.last_story_path = Some(path.clone());
        let _ = save_settings(app, settings);
    }
    Ok(picked)
}

// Legt eine neue Story an. Flow: Ordner-Dialog öffnen -> im gewählten Ordner
// eine Story-Datei (type: story) mit dem übergebenen Titel erzeugen -> State +
// Settings setzen. Gibt den Story-Ordnerpfad zurück (None = abgebrochen).
// Gleiches oneshot-Muster wie `open_story`.
#[tauri::command]
async fn create_story(app: tauri::AppHandle, state: State<'_, AppState>, title: String) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    let default_folder = load_settings(app.clone())
        .ok()
        .and_then(|s| s.default_story_folder)
        .filter(|p| !p.is_empty());
    let mut dialog = app.dialog().file();
    if let Some(dir) = default_folder {
        dialog = dialog.set_directory(dir);
    }
    dialog.pick_folder(move |picked| {
        let _ = tx.send(picked.map(|p| p.to_string()));
    });

    let picked = rx.await.map_err(|e| format!("Dialog-Fehler: {e}"))?;
    if let Some(dir) = &picked {
        let root = PathBuf::from(dir);
        sweb::writer::create_story(&root, &title)?;
        // State + Settings setzen (wie open_story).
        *state.story_path.lock().unwrap() = Some(root.clone());
        let mut settings = load_settings(app.clone()).unwrap_or_default();
        settings.last_story_path = Some(root.display().to_string());
        let _ = save_settings(app, settings);
    }
    Ok(picked)
}

// Öffnet den nativen Ordner-Dialog für den Bild-Pool und speichert den gewählten
// Pfad in den Settings. Gleiches Muster wie `open_story` (oneshot-Channel,
// damit der Dialog nicht den UI-Thread blockiert).
#[tauri::command]
async fn pick_image_pool(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    app.dialog().file().pick_folder(move |picked| {
        let _ = tx.send(picked.map(|p| p.to_string()));
    });
    let picked = rx.await.map_err(|e| format!("Dialog-Fehler: {e}"))?;

    if let Some(path) = &picked {
        let mut settings = load_settings(app.clone()).unwrap_or_default();
        settings.image_pool_path = Some(path.clone());
        let _ = save_settings(app, settings);
        // Pool-Pfad hat sich geändert -> Cache invalidieren, damit beim nächsten
        // list_images der neue Pool gescannt wird.
        *state.image_pool.lock().unwrap() = None;
    }
    Ok(picked)
}

// Öffnet den nativen Ordner-Dialog und gibt den gewählten Pfad zurück, OHNE ihn
// in den Settings zu speichern. Wird vom Settings-Screen für die Pfad-Felder
// (Standard-Ordner, Bild-Pool) genutzt — dort entscheidet die UI, was gespeichert
// wird. Gleiches oneshot-Muster wie `open_story`.
#[tauri::command]
async fn pick_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    app.dialog().file().pick_folder(move |picked| {
        let _ = tx.send(picked.map(|p| p.to_string()));
    });
    rx.await.map_err(|e| format!("Dialog-Fehler: {e}"))
}

// Lädt einen Story-Ordner, baut den Graph und gibt alle Entitäten + Kanten zurück.
// Die UI ruft das nach der Ordnerwahl auf, um den Graph anzuzeigen.
// Setzt gleichzeitig den Story-Pfad im AppState, damit der Watcher den Ordner
// beobachtet — auch beim Auto-Open über die Settings.
#[tauri::command]
fn load_story(state: State<'_, AppState>, path: String) -> Result<StoryData, String> {
    // Zustand aktualisieren, damit der Watcher den Ordner sieht.
    *state.story_path.lock().unwrap() = Some(PathBuf::from(&path));

    let root = PathBuf::from(&path);
    let loaded = parser::load_entities(&root);
    // Bodies keyed nach ID. Für Scene-Versionen NICHT die reine ID nutzen
    // (Versions-IDs wie "v1" kollidieren über Szenen hinweg), sondern einen
    // zusammengesetzten Key "<scene-id>::<version-id>". So findet die UI den
    // Body der richtigen Version jeder Szene zuverlässig.
    let mut bodies: HashMap<String, String> = HashMap::new();
    let mut modified_at: HashMap<String, String> = HashMap::new();
    for le in &loaded {
        let key = match &le.entity {
            Entity::SceneVersion(v) => format!("{}::{}", v.scene, v.common.id),
            _ => le.entity.id().to_string(),
        };
        bodies.insert(key.clone(), le.body.clone());
        modified_at.insert(key, le.modified_at.clone());
    }
    let entities: Vec<Entity> = loaded.into_iter().map(|le| le.entity).collect();
    let graph = sweb::graph::build_graph(entities);
    Ok(StoryData {
        entities: graph.entities,
        edges: graph.edges,
        bodies,
        modified_at,
    })
}

// Gibt alle Szenen zurück, in denen ein Character vorkommt (Fokus oder anwesend).
// Nutzt die Graph-Abfrage `scenes_with_character`.
#[tauri::command]
fn scenes_with_character(path: String, character_id: String) -> Result<Vec<String>, String> {
    let root = PathBuf::from(&path);
    let loaded = parser::load_entities(&root);
    let entities: Vec<Entity> = loaded.into_iter().map(|le| le.entity).collect();
    let graph = sweb::graph::build_graph(entities);
    let scenes = graph.scenes_with_character(&character_id);
    Ok(scenes.iter().map(|s| s.common.id.clone()).collect())
}

// Gibt die gemischte Timeline zurück: alle Events + Szenen, in der Reihenfolge,
// die die `after:`-Ketten respektiert. `date` bleibt als Label erhalten.
#[tauri::command]
fn full_timeline(path: String) -> Result<Vec<TimelineItem>, String> {
    let root = PathBuf::from(&path);
    let loaded = parser::load_entities(&root);
    let entities: Vec<Entity> = loaded.into_iter().map(|le| le.entity).collect();
    let graph = sweb::graph::build_graph(entities);
    Ok(graph.full_timeline())
}

// Legt eine neue Event-Datei an (event-<id>.md im Story-Root).
#[tauri::command]
fn create_event(path: String, id: String, story: String, title: String, description: String, after: String, date: String) -> Result<String, String> {
    let root = PathBuf::from(&path);
    let p = sweb::writer::create_event(&root, &id, &story, &title, &description, &after, &date)?;
    Ok(p.display().to_string())
}

// Aktualisiert das Frontmatter eines bestehenden Events (Body bleibt erhalten).
// Findet die Event-Datei über ihre ID im Story-Root.
#[tauri::command]
fn update_event(path: String, id: String, title: String, description: String, after: String, date: String) -> Result<(), String> {
    let root = PathBuf::from(&path);
    let loaded = parser::load_entities(&root);
    let event_path = loaded
        .into_iter()
        .find(|le| matches!(&le.entity, Entity::Event(ev) if ev.common.id == id))
        .map(|le| le.path)
        .ok_or_else(|| format!("Event '{id}' nicht gefunden"))?;
    sweb::writer::update_event(&root, &event_path, &title, &description, &after, &date)
}

// Löscht eine Event-Datei. Der Nachfolger wird auf den Vorgänger umgehängt.
#[tauri::command]
fn delete_event(path: String, id: String) -> Result<(), String> {
    let root = PathBuf::from(&path);
    sweb::writer::delete_event(&root, &id)
}

// Erstellt eine neue Entität (Character/Location) als `<prefix>-<id>.md`.
// `prefix` = Datei-Präfix ("char"/"loc"), `entity_type` = YAML-`type`-Wert.
// WICHTIG: Parameter NICHT `type_` nennen — Tauri strippt trailing Underscores
// beim JSON-Argument-Namen, sodass `type_` als `type` erwartet würde (Bug
// "missing required key type"). `entity_type` ist eindeutig.
#[tauri::command]
fn create_entity(path: String, prefix: String, entity_type: String, id: String, story: String, title: String) -> Result<String, String> {
    let root = PathBuf::from(&path);
    let p = sweb::writer::create_entity(&root, &prefix, &entity_type, &id, &story, &title)?;
    Ok(p.display().to_string())
}

// Löscht eine Entitäts-Datei (Character/Location) über ihre ID.
#[tauri::command]
fn delete_entity(path: String, id: String) -> Result<(), String> {
    let root = PathBuf::from(&path);
    sweb::writer::delete_entity(&root, &id)
}

// Legt eine neue Scene-Version an (Datei <scene-id>_<version-id>.md).
#[tauri::command]
fn create_scene_version(path: String, scene_id: String, version_id: String, label: String, status: String) -> Result<String, String> {
    let root = PathBuf::from(&path);
    let p = sweb::writer::create_scene_version(&root, &scene_id, &version_id, &label, &status)?;
    Ok(p.display().to_string())
}

// Löscht eine Scene-Version-Datei über Scene-ID + Versions-ID.
#[tauri::command]
fn delete_scene_version(path: String, scene_id: String, version_id: String) -> Result<(), String> {
    let root = PathBuf::from(&path);
    sweb::writer::delete_scene_version(&root, &scene_id, &version_id)
}

// Legt eine neue Szene an.
#[tauri::command]
fn create_scene(
    path: String,
    scene_id: String,
    story: String,
    title: String,
    focus: String,
    location: String,
    characters: Vec<String>,
) -> Result<String, String> {
    let root = PathBuf::from(&path);
    let p = sweb::writer::create_scene(
        &root,
        &scene_id,
        &story,
        &title,
        &focus,
        &location,
        &characters,
    )?;
    Ok(p.display().to_string())
}

// Löscht eine Szene inkl. aller ihrer Versionen.
#[tauri::command]
fn delete_scene(path: String, scene_id: String) -> Result<(), String> {
    let root = PathBuf::from(&path);
    sweb::writer::delete_scene(&root, &scene_id)
}

// Listet alle Bilder im Pool-Ordner mit ihrem Content-Hash auf. Baut den
// flüchtigen In-Memory-Index (Hash -> Pfad) und gibt ihn als Liste zurück.
// WICHTIG: `async` — der Scan+Hash großer Bilder dauert Sekunden und darf
// NICHT den Haupt-Thread blockieren (sonst friert die UI ein). Läuft auf dem
// Tokio-Thread-Pool. Außerdem wird der Index gecacht: Nur bei einem geänderten
// Pool-Pfad wird neu gescannt, nicht bei jedem View-Wechsel. Zusätzlich wird ein
// serialisierter Cache-Index auf der Platte genutzt, damit beim App-Start nicht
// alle Bilder neu gehasht werden müssen (nur geänderte/neue Dateien).
#[tauri::command]
async fn list_images(
    app: tauri::AppHandle,
    pool_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<sweb::images::PoolImage>, String> {
    // Cache-Hit: gleicher Pool-Pfad wie zuletzt -> gescannten Index wiederverwenden.
    {
        let guard = state.image_pool.lock().unwrap();
        if let Some((cached_path, cached)) = &*guard {
            if cached_path == &pool_path {
                let mut items: Vec<_> = cached.index.values().cloned().collect();
                items.sort_by(|a, b| a.filename.cmp(&b.filename));
                return Ok(items);
            }
        }
    }

    // Cache-Miss: neu bauen. Nutzt den serialisierten Cache-Index, damit nur
    // geänderte/neue Dateien neu gehasht werden. Das dauert beim ersten Mal
    // (Hashen) — deshalb async (nicht Haupt-Thread).
    let cache_path = image_cache_path(&app, &pool_path);
    let pool = sweb::images::ImagePool::new_cached(
        &PathBuf::from(&pool_path),
        cache_path.as_deref(),
    );

    let mut items: Vec<_> = pool.index.values().cloned().collect();
    items.sort_by(|a, b| a.filename.cmp(&b.filename));

    // Cache aktualisieren, damit der nächste Aufruf (View-Wechsel) sofort geht.
    {
        let mut guard = state.image_pool.lock().unwrap();
        *guard = Some((pool_path, pool));
    }

    Ok(items)
}

// Löst einen einzelnen Content-Hash zu einem Bildpfad auf. Nutzt den gecachten
// Pool-Index (baut ihn nur bei Bedarf neu). Deutlich schlanker als `list_images`
// für den Fall, dass die UI nur einen Hash anzeigen will (z.B. Cover-Bild).
#[tauri::command]
async fn resolve_image(
    app: tauri::AppHandle,
    pool_path: String,
    hash: String,
    state: State<'_, AppState>,
) -> Result<Option<sweb::images::PoolImage>, String> {
    // Cache-Hit: gleicher Pool-Pfad -> im gecachten Index nachschlagen.
    {
        let guard = state.image_pool.lock().unwrap();
        if let Some((cached_path, cached)) = &*guard {
            if cached_path == &pool_path {
                return Ok(cached.get(&hash).cloned());
            }
        }
    }

    // Cache-Miss: Pool bauen (nutzt den serialisierten Cache-Index) und suchen.
    let cache_path = image_cache_path(&app, &pool_path);
    let pool = sweb::images::ImagePool::new_cached(
        &PathBuf::from(&pool_path),
        cache_path.as_deref(),
    );
    let result = pool.get(&hash).cloned();

    // Cache aktualisieren, damit der nächste Aufruf sofort geht.
    {
        let mut guard = state.image_pool.lock().unwrap();
        *guard = Some((pool_path, pool));
    }

    Ok(result)
}

// Liefert den Pfad zur serialisierten Cache-Datei für einen Pool-Ordner.
// Die Datei liegt im App-Config-Verzeichnis und ist pro Pool-Pfad eindeutig
// (Hash des Pfads im Dateinamen), damit verschiedene Pools nicht kollidieren.
fn image_cache_path(app: &tauri::AppHandle, pool_path: &str) -> Option<PathBuf> {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};

    let dir = app.path().app_config_dir().ok()?;
    let mut hasher = DefaultHasher::new();
    pool_path.hash(&mut hasher);
    let name = format!("image-pool-{:016x}.json", hasher.finish());
    Some(dir.join(name))
}

// Generisches Schreiben einer Entität (Frontmatter + Body).
// Für Scene-Versionen muss der Frontend `type: "scene-version"` im Entity setzen;
// das Backend wählt automatisch `write_scene_version`, da die reine ID kollidiert.
#[tauri::command]
fn update_entity(path: String, entity: Entity, body: String) -> Result<(), String> {
    let root = PathBuf::from(&path);
    match &entity {
        Entity::SceneVersion(_) => sweb::writer::write_scene_version(&root, &entity, &body)?,
        _ => sweb::writer::write_entity(&root, &entity, &body)?,
    };
    Ok(())
}

// Baut die Tauri-App. `run()` ist der Einstiegspunkt, den main.rs aufruft.
pub fn run() {
    tauri::Builder::default()
        // Das Dialog-Plugin registrieren (für den nativen Ordner-Dialog).
        .plugin(tauri_plugin_dialog::init())
        // Den App-Zustand bereitstellen (anfangs kein Story-Ordner gewählt).
        .manage(AppState {
            story_path: Mutex::new(None),
            image_pool: Mutex::new(None),
            watcher: Mutex::new(None),
            running: AtomicBool::new(true),
        })
        // Die Commands registrieren, damit die Web-UI sie aufrufen kann.
        .invoke_handler(tauri::generate_handler![
            open_story,
            create_story,
            load_story,
            scenes_with_character,
            full_timeline,
            create_event,
            update_event,
            delete_event,
            update_entity,
            create_entity,
            delete_entity,
            create_scene,
            delete_scene,
            create_scene_version,
            delete_scene_version,
            list_images,
            resolve_image,
            pick_image_pool,
            pick_folder,
            load_settings,
            save_settings,
            load_chat_history,
            save_chat_history,
            chat_completion,
            start_chat,
            stop_chat
        ])
        // Beim Schließen wird der Prozess im `.run()`-Callback hart beendet.
        // Dort ist der AppHandle verfügbar, um das running-Flag zu setzen und
        // den Watcher sauber zu stoppen. Kein on_window_event-Listener: ein
        // exit() dort kann mit der Tauri-Event-Loop kollidieren und hängen.
        .setup(|app| {
            // Den Datei-Watcher starten. Er beobachtet den Story-Ordner, sobald
            // einer gewählt wurde (AppState.story_path). Bei jeder .md-Änderung
            // feuert er ein "story-changed"-Event an die Web-UI.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                watcher_loop(handle);
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Fehler beim Erstellen der Tauri-App")
        .run(|app_handle, event| {
            // Shutdown ausschließlich hier: Fenster schließen (CloseRequested),
            // ExitRequested oder Exit. running-Flag setzen, Watcher fallenlassen,
            // dann hart beenden. Das stoppt die watcher_loop und ihren Thread.
            let should_exit = matches!(
                event,
                tauri::RunEvent::ExitRequested { .. }
                    | tauri::RunEvent::Exit
                    | tauri::RunEvent::WindowEvent {
                        event: tauri::WindowEvent::CloseRequested { .. },
                        ..
                    }
            );

            if should_exit {
                eprintln!("Shutdown angefordert ({event:?}) — stoppe Watcher und beende Prozess");
                let state = app_handle.state::<AppState>();
                state.running.store(false, Ordering::Relaxed);
                {
                    let _old = state.watcher.lock().unwrap().take();
                }
                std::process::exit(0);
            }
        });
}

// Die Watcher-Schleife. Beobachtet den aktuellen Story-Ordner und zieht um,
// wenn sich der gewählte Ordner ändert. Der aktuelle Watcher lebt im AppState
// (`state.watcher`); beim Ordnerwechsel wird der alte Watcher gedroppt und ein
// neuer gestartet. So gibt es keine akkumulierenden Watcher-Threads.
fn watcher_loop(handle: tauri::AppHandle) {
    let mut current: Option<PathBuf> = None;

    loop {
        let state = handle.state::<AppState>();
        // Shutdown-Flag prüfen: Wenn die App beendet wird, den letzten Watcher
        // fallenlassen (beendet dessen Thread) und die Schleife verlassen.
        if !state.running.load(Ordering::Relaxed) {
            break;
        }
        let wanted = state.story_path.lock().unwrap().clone();

        if wanted != current {
            {
                let _old = state.watcher.lock().unwrap().take();
            }

            if let Some(path) = &wanted {
                let h = handle.clone();
                match watcher::spawn_watcher(path.clone(), move |_p| {
                    let _ = h.emit("story-changed", "story files changed");
                }) {
                    Ok(w) => {
                        *state.watcher.lock().unwrap() = Some(w);
                    }
                    Err(err) => {
                        eprintln!("Watcher konnte nicht starten: {err}");
                    }
                }
            }
            current = wanted;
        }

        std::thread::sleep(std::time::Duration::from_millis(500));
    }

    // Aufräumen: letzten Watcher fallenlassen, damit sein Thread beendet wird.
    let state = handle.state::<AppState>();
    {
        let _old = state.watcher.lock().unwrap().take();
    }
}
