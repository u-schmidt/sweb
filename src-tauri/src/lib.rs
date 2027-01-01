// ============ Sweb-Tauri-App (Bibliothek) ============
// Enthält die App-Setup-Logik und die IPC-Commands. main.rs ruft run() auf.
// Die eigentliche Backend-Logik (Parser, Graph) kommt aus der `sweb`-Crate
// (Pfad-Dependency auf das Root-Projekt).

mod speech;
mod tablet;

use serde::{Deserialize, Serialize};
use std::io::Read;
use sweb::graph::{Edge, TimelineIssue, TimelineItem};
use sweb::images::{ImageError, ImagePool, PoolImage};
use sweb::model::Entity;
use sweb::versioning::GitError;
use sweb::watcher;
use sweb::write_error::WriteError;
use tauri::{Emitter, Manager, State};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

// ============ App-Zustand ============
// Hält den aktuell geladenen Story-Ordner. Wird vom `open_story`-Command
// gesetzt, wenn der Nutzer einen Ordner wählt. Der Watcher liest ihn, um zu
// wissen, welchen Ordner er beobachten soll.
struct AppState {
    story_path: Mutex<Option<PathBuf>>,
    image_pools: Mutex<HashMap<PathBuf, Arc<PoolSlot>>>,
    // Gecachter Parse-Stand des aktuellen Story-Ordners (siehe read_entities/
    // patch_entity_cache unten). Jeder Read-Command (load_story,
    // full_timeline, ...) las früher bei JEDEM Aufruf den kompletten Ordner
    // neu von der Platte, selbst wenn sich zwischen zwei Aufrufen nichts
    // geändert hatte (z.B. beim Wechseln zwischen ScenesView/CharactersPage/
    // ChaptersPage/TimelinePage, die alle unabhängig voneinander
    // full_timeline aufrufen) -- und jede Mutation (create/update/delete)
    // verwarf zusätzlich den gesamten Cache statt nur den einen geänderten
    // Eintrag zu patchen. sweb::cache::EntityCache (getestet in src/cache.rs)
    // kann beides: `get_or_load` cached ganze Reads, `patch_path` liest genau
    // EINE Datei neu ein (Aufrufer kennt den Pfad -- writer.rs-Funktionen
    // geben ihn zurück, der Watcher liefert ihn im Dateiereignis). Nur für
    // seltene "viele Dateien auf einmal"-Fälle (git_restore, ein
    // fehlgeschlagenes write_entities_metadata_batch-Rollback) bleibt `invalidate` --
    // Präzision lohnt sich dort nicht, siehe die jeweiligen Aufrufstellen.
    entity_cache: Mutex<sweb::cache::EntityCache>,
    watcher: Mutex<Option<watcher::ManagedWatcher>>,
    // Aktuell bekannter Bild-Pool-Pfad, live gesetzt von jedem Command, der
    // einen pool_path von der UI bekommt (list_images, resolve_image, ...).
    // Die watcher_loop liest ihn, um zu wissen, welchen Ordner sie zusätzlich
    // zum Story-Ordner beobachten soll.
    image_pool_path: Mutex<Option<PathBuf>>,
    image_watcher: Mutex<Option<watcher::ManagedWatcher>>,
    // Shutdown-Flag: wird beim Beenden auf false gesetzt, damit die
    // watcher_loop ihren letzten Watcher fallenlassen und sauber enden kann.
    running: AtomicBool,
    // Serialisiert git_init_story/git_checkpoint gegen dasselbe Repo: ein
    // Checkpoint feuert vor UND nach jedem Chat-Turn, und ein verspätetes
    // chat-done kann mit einem Stall-Timeout überlappen. Ohne Sperre könnte
    // ein verschränktes HEAD-lesen/Ref-schreiben einen Commit stillschweigend
    // verwaisen lassen (Objekt bleibt in .git/objects, fällt aber aus der
    // Historie) — genau die Art von leisem Datenverlust, die dieses
    // Sicherheitsnetz verhindern soll.
    git_lock: Mutex<()>,
    git_status_cache: Mutex<sweb::versioning::StatusCache>,
    // Serialisiert list_chat_sessions/save_chat_session/delete_chat_session
    // gegen dieselbe chat-<hash>.json: ein Chat-Turn feuert mehrere
    // überlappende save_chat_session-Aufrufe (checkpoint_before, Streaming-
    // Deltas, checkpoint_after, entity_changes — siehe ChatPanel.tsx), jeder
    // macht sein eigenes Read-Modify-Write auf dieselbe Datei. Ohne Sperre
    // gewinnt schlicht, wer zuletzt schreibt, und verwirft dabei still den
    // Inhalt eines noch laufenden, aus einem älteren Stand lesenden Aufrufs
    // — beobachtet als Felder wie checkpoint_before, die trotz erfolgreichem
    // Checkpoint nie in der persistierten Session ankamen.
    chat_sessions_lock: Mutex<()>,
    // Ob gerade ein Chat-Turn streamt (siehe start_chat) — git_restore lehnt
    // ab, solange das gesetzt ist, weil eine Wiederherstellung mitten in
    // einem laufenden Turn mit dessen Dateischreibungen kollidieren und der
    // nachfolgende "Nach Agent-Antwort"-Checkpoint die Wiederherstellung
    // wieder stillschweigend überschreiben würde.
    chat_running: AtomicBool,
    // Der aktuell laufende Chat-Run: lokal (nicht von Hermes) vergebene
    // run_id + Stop-Flag, siehe start_chat/stop_chat. Ein Slot reicht — das
    // ChatPanel gated Senden über `busy` und lässt nie zwei Runs gleichzeitig
    // laufen. Ein neuer Run ersetzt einfach den alten Eintrag.
    active_chat_run: Mutex<Option<(String, Arc<AtomicBool>)>>,
}

// Liest die Entitäten von `root`, cache-first — dünner Wrapper um
// sweb::cache::EntityCache::get_or_load (siehe AppState.entity_cache).
fn read_entities(state: &State<'_, AppState>, root: &Path) -> Vec<sweb::parser::LoadedEntity> {
    state.entity_cache.lock().unwrap().get_or_load(root)
}

// Eine Story mit Szenendateien im früheren Format wird gelesen, aber nicht
// beschrieben, bis sie umgestellt ist (siehe sweb::scene_format).
fn ensure_writable(state: &State<'_, AppState>, root: &Path) -> Result<(), WriteError> {
    sweb::scene_format::ensure_current(read_entities(state, root).iter().map(|le| &le.entity))
}

// Liest jeden der `touched`-Pfade neu ein und patcht ihn in den Cache (siehe
// sweb::cache::EntityCache::patch_path) — für den Normalfall nach einer
// Mutation: writer.rs-Funktionen geben jetzt zurück, welche Dateien sie
// tatsächlich angefasst haben, kein voller Rescan des Story-Ordners nötig.
fn patch_entity_cache(state: &State<'_, AppState>, root: &Path, touched: &[PathBuf]) {
    let mut cache = state.entity_cache.lock().unwrap();
    for path in touched {
        cache.patch_path(root, path);
    }
}

// Verwirft den gesamten Entity-Cache. Nur für Fälle, in denen ein präzises
// Patchen sich nicht lohnt oder nicht sicher möglich ist: git_restore (ein
// `git checkout` kann beliebig viele Dateien auf einmal ersetzen), ein
// fehlgeschlagenes write_entities_metadata_batch-Rollback (welche Dateien effektiv
// wieder beim Alt-Inhalt liegen, ist nicht einzeln aufschlüsselbar), und
// externe Änderungen über den Datei-Watcher (siehe watcher_loop) — dort wird
// inzwischen aber ebenfalls patch_entity_cache mit dem gemeldeten Pfad
// genutzt, `invalidate` bleibt dort nur als Fallback, falls kein Pfad bekannt ist.
fn invalidate_entity_cache(state: &State<'_, AppState>) {
    state.entity_cache.lock().unwrap().invalidate();
}

// Der `modified_at`-Zeitstempel einer Datei, im selben Format wie
// parser::load_entities ihn für StoryData.modified_at berechnet (Unix-Sekunden
// als String, leer bei einem Fehler — z.B. Datei gerade gelöscht).
fn file_modified_at(path: &Path) -> String {
    std::fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs().to_string())
        .unwrap_or_default()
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
    // cull (optional image organizer): read its ratings, projects and
    // collections for the Bilder page. Off by default; Sweb never needs it.
    #[serde(default)]
    cull_enabled: bool,
    // cull's database (cull.db). Empty = next to the image pool, if it is there.
    #[serde(default)]
    cull_db_path: Option<String>,
    // Where cull's server answers (for handing prompts over). Empty = cull's
    // default, http://127.0.0.1:8280.
    #[serde(default)]
    cull_url: Option<String>,
    // Darstellung; aktuell nur "dark" (Sweb ist dunkel), als Feld vorbereitet.
    #[serde(default)]
    theme: String,
    // Schrift der mehrzeiligen Textfelder (siehe ui/src/lib/editorFont.ts);
    // leer = bisherige Monospace.
    #[serde(default)]
    editor_font: Option<String>,
    #[serde(default)]
    language: Option<String>,
    // API-Key für den Hermes-API-Server (Port 8643), den das Chat-Sidepanel
    // nutzt. Wird NUR in der echten Settings-Datei (App-Config-Verzeichnis)
    // gespeichert — nie im Repo. Die eingecheckte settings.example.json ist
    // nur eine Vorlage ohne Key.
    #[serde(default)]
    api_key: Option<String>,
    // Basis-URL des Hermes-API-Servers (Standard: http://127.0.0.1:8643).
    #[serde(default)]
    api_base_url: Option<String>,
    // Modell, das der Hermes-API-Server für den Chat nutzen soll. Leer/null =
    // Server-Standardmodell (config.yaml → model.default). Konfigurierbar, damit
    // der Sweb-Chat nicht an ein hartkodiertes Modell gebunden ist.
    #[serde(default)]
    model: Option<String>,
    // Ab wie vielen Nachrichten das Chat-Panel eine "Neue Session empfohlen"-
    // Warnung zeigt (gegen das Token-Window). Default: 20.
    #[serde(default)]
    chat_session_warning_threshold: Option<usize>,
    // Pfad-Mappings host → container für den Agenten-Kontext. Der Hermes-Agent
    // läuft in einem Docker-Container und sieht nur dessen Mounts; Mac-Pfade
    // (z.B. /Users/name/Documents/Obsidian) sind dort nicht direkt sichtbar.
    // Sweb rechnet den Story-Pfad über diese Liste in den Container-Pfad um,
    // bevor er ihn dem Agenten mitgibt. Leer = keine Umrechnung (Agent läuft
    // nativ / kein Mount nötig).
    #[serde(default)]
    agent_path_mappings: Option<Vec<PathMapping>>,
    // Zusätzlicher Freitext, der an den System-Prompt des Chat-Agenten
    // angehängt wird (z.B. "Lade zuerst den Skill `sweb-story-authoring`").
    // Generisch, damit jeder Nutzer seinen eigenen Skill-/Kontext-Hinweis
    // eintragen kann. Leer = nichts anhängen.
    #[serde(default)]
    agent_instructions_extra: Option<String>,
    // Reading aloud: who speaks, and in which voice (see speech.rs).
    #[serde(default)]
    speech: speech::Speech,
    // Unsichtbares Git-Sicherheitsnetz (siehe src/versioning.rs): legt pro
    // Story ein lokales Git-Repo an und committet Checkpoints vor/nach jedem
    // Chat-Turn, als Fallback gegen ungewollte Agenten-Änderungen. Default
    // true (anders als die übrigen bool-Felder hier, die alle auf false
    // defaulten) — die Funktion soll ohne Zutun aktiv sein, deshalb der
    // explizite `default_true`-Helfer statt des sonst üblichen `#[serde(default)]`.
    #[serde(default = "default_true")]
    git_versioning_enabled: bool,
}

fn default_true() -> bool {
    true
}

// Ein host→container-Pfad-Mapping für den Agenten-Kontext (siehe
// Settings.agent_path_mappings). `host` ist der Präfix auf dem Host-Rechner,
// `container` der äquivalente Präfix im Docker-Container.
#[derive(Serialize, Deserialize, Clone, Debug)]
struct PathMapping {
    host: String,
    container: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
enum SettingsErrorCode {
    SettingsDirectoryUnavailable,
    SettingsReadFailed,
    SettingsInvalid,
    SettingsSaveFailed,
    FolderDialogFailed,
    ChatSessionsReadFailed,
    ChatSessionsInvalid,
    ChatSessionsSaveFailed,
}

#[derive(Debug, Serialize)]
struct SettingsError {
    code: SettingsErrorCode,
    detail: String,
}

// Erstellt das Config-Verzeichnis, falls es noch nicht existiert.
fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, SettingsError> {
    let directory_unavailable = |detail| SettingsError {
        code: SettingsErrorCode::SettingsDirectoryUnavailable,
        detail,
    };
    let dir = app.path().app_config_dir().map_err(|e| directory_unavailable(e.to_string()))?;
    std::fs::create_dir_all(&dir).map_err(|e| directory_unavailable(e.to_string()))?;
    Ok(dir.join("settings.json"))
}

#[tauri::command]
fn load_settings(app: tauri::AppHandle) -> Result<Settings, SettingsError> {
    let path = settings_path(&app)?;
    read_settings_file(&path)
}

fn read_settings_file(path: &Path) -> Result<Settings, SettingsError> {
    let raw = match std::fs::read_to_string(path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Settings { git_versioning_enabled: true, ..Settings::default() });
        }
        Err(error) => return Err(SettingsError {
            code: SettingsErrorCode::SettingsReadFailed,
            detail: error.to_string(),
        }),
    };
    serde_json::from_str(&raw).map_err(|error| SettingsError {
        code: SettingsErrorCode::SettingsInvalid,
        // JSON-Fehler können Werte aus der Datei enthalten, darunter den API-Schlüssel.
        detail: format!("JSON error at line {}, column {}", error.line(), error.column()),
    })
}

#[tauri::command]
fn save_settings(app: tauri::AppHandle, settings: Settings) -> Result<(), SettingsError> {
    let path = settings_path(&app)?;
    let save_failed = |detail| SettingsError { code: SettingsErrorCode::SettingsSaveFailed, detail };
    let raw = serde_json::to_string_pretty(&settings).map_err(|e| save_failed(e.to_string()))?;
    std::fs::write(path, raw).map_err(|e| save_failed(e.to_string()))
}

// Rechnet einen Mac-Pfad über die konfigurierten agent_path_mappings in den
// Container-Pfad um, den der Hermes-Agent sieht. Der Agent läuft in einem
// Docker-Container und kann mit /Users/name/...-Pfaden nichts anfangen — er
// braucht den /workspace/...-Pfad. Ohne Mappings (leer) wird der Pfad
// unverändert zurückgegeben (Agent läuft nativ / kein Mount nötig).
// Der Pfad in Container-Sicht, wenn ein Mapping auf ihn passt.
fn map_agent_path(mappings: &[PathMapping], path: &str) -> Option<String> {
    for m in mappings {
        if m.host.is_empty() {
            continue;
        }
        // Präfix-Match: nur wenn der Pfad mit dem host-Präfix beginnt.
        if path == m.host || path.starts_with(&format!("{}/", m.host.trim_end_matches('/'))) {
            let rest = path[m.host.len()..].trim_start_matches('/');
            let container_base = m.container.trim_end_matches('/');
            return Some(if rest.is_empty() {
                container_base.to_string()
            } else {
                format!("{container_base}/{rest}")
            });
        }
    }
    None
}

// A file path (e.g. an image the chat talks about) in the agent's view.
// `mapped` is false when mappings exist but none fits: then the Mac path is
// passed on as it is, and the chat context says it may not be reachable.
// Without any mappings the agent runs natively and the path simply fits.
#[derive(Serialize)]
struct AgentPath {
    path: String,
    mapped: bool,
}

#[tauri::command]
fn resolve_agent_path(app: tauri::AppHandle, path: String) -> Result<AgentPath, SettingsError> {
    let mappings = load_settings(app)?.agent_path_mappings.unwrap_or_default();
    if mappings.iter().all(|m| m.host.is_empty()) {
        return Ok(AgentPath { path, mapped: true });
    }
    Ok(match map_agent_path(&mappings, &path) {
        Some(mapped) => AgentPath { path: mapped, mapped: true },
        None => AgentPath { path, mapped: false },
    })
}

#[tauri::command]
fn resolve_agent_story_path(app: tauri::AppHandle, path: String) -> Result<String, SettingsError> {
    let settings = load_settings(app)?;
    let mappings = settings.agent_path_mappings.unwrap_or_default();
    if let Some(mapped) = map_agent_path(&mappings, &path) {
        return Ok(mapped);
    }
    // Mappings sind konfiguriert, aber keins hat gegriffen — der Agent
    // bekommt gleich den unveränderten Mac-Pfad, mit dem er im Container
    // nichts anfangen kann (kein Fehler, nur eine stille Fehlkonfiguration,
    // z.B. Tippfehler oder Groß/Kleinschreibung — siehe SettingsPage-Warnung
    // fürs GUI-Pendant dieser Prüfung). Landet nur im Terminal-Log der Dev-
    // Session; ein gepacktes .app-Bundle hat kein sichtbares stderr, daher
    // ist die GUI-Warnung die eigentliche Sicherung.
    if !mappings.is_empty() {
        let hosts: Vec<&str> = mappings.iter().map(|m| m.host.as_str()).collect();
        eprintln!(
            "[sweb] Kein agent_path_mappings-Eintrag passt auf Story-Pfad {path:?} (konfigurierte host-Präfixe: {hosts:?})"
        );
    }
    Ok(path)
}

// ─── Chat-Session-Persistenz ───
// Sessions werden PRO STORY gespeichert (eine JSON-Datei je Story-Pfad,
// benannt nach dessen Hash — analog zu image_cache_path), nicht mehr in
// einer einzigen globalen Datei. Eine einzige globale Datei hätte bedeutet,
// dass alle Stories denselben Chat-Verlauf teilen, obwohl der System-Prompt
// story-spezifischen Kontext bekommt ("Story: X", "Fokussierte Entität…") —
// ein Story-Wechsel hätte den Agenten mitten in einem fremden Kontext
// weiterreden lassen. Die alte globale chat_history.json (Vorgänger-Format,
// nur ein Slot) wird bewusst NICHT migriert — verwaist, aber harmlos liegen
// gelassen.

// Der Pfad zur Sessions-Datei einer Story im App-Config-Verzeichnis.
fn chat_sessions_path(app: &tauri::AppHandle, story_path: &str) -> Result<PathBuf, SettingsError> {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};

    let directory_unavailable = |detail| SettingsError {
        code: SettingsErrorCode::SettingsDirectoryUnavailable,
        detail,
    };
    let dir = app.path().app_config_dir().map_err(|e| directory_unavailable(e.to_string()))?;
    std::fs::create_dir_all(&dir).map_err(|e| directory_unavailable(e.to_string()))?;
    let mut hasher = DefaultHasher::new();
    story_path.hash(&mut hasher);
    Ok(dir.join(format!("chat-{:016x}.json", hasher.finish())))
}

// Unix-Sekunden seit Epoch — für created_at/updated_at (siehe today_iso in
// writer.rs für dasselbe Muster bei Datumswerten).
fn now_ts() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[derive(Serialize, Deserialize, Clone)]
struct ChatSession {
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    created_at: i64,
    #[serde(default)]
    updated_at: i64,
    #[serde(default)]
    messages: Vec<ChatMessage>,
}

#[derive(Serialize, Deserialize, Default)]
struct ChatStore {
    #[serde(default)]
    active_session_id: String,
    #[serde(default)]
    sessions: Vec<ChatSession>,
}

fn read_chat_store(app: &tauri::AppHandle, story_path: &str) -> Result<ChatStore, SettingsError> {
    let path = chat_sessions_path(app, story_path)?;
    let raw = match std::fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(ChatStore::default()),
        Err(e) => return Err(SettingsError {
            code: SettingsErrorCode::ChatSessionsReadFailed,
            detail: e.to_string(),
        }),
    };
    serde_json::from_str(&raw).map_err(|e| SettingsError {
        code: SettingsErrorCode::ChatSessionsInvalid,
        detail: format!("JSON error at line {}, column {}", e.line(), e.column()),
    })
}

fn write_chat_store(app: &tauri::AppHandle, story_path: &str, store: &ChatStore) -> Result<(), SettingsError> {
    let path = chat_sessions_path(app, story_path)?;
    let save_failed = |detail| SettingsError { code: SettingsErrorCode::ChatSessionsSaveFailed, detail };
    let raw = serde_json::to_string_pretty(store).map_err(|e| save_failed(e.to_string()))?;
    std::fs::write(&path, raw).map_err(|e| save_failed(e.to_string()))
}

// Liest alle Sessions einer Story. Ohne Datei ist der Verlauf leer.
#[tauri::command]
fn list_chat_sessions(
    app: tauri::AppHandle,
    story_path: String,
    state: State<'_, AppState>,
) -> Result<ChatStore, SettingsError> {
    let _guard = state.chat_sessions_lock.lock().unwrap();
    read_chat_store(&app, &story_path)
}

// Speichert eine Session (Update, falls die id schon existiert, sonst neu
// angelegt) und markiert sie als aktive Session der Story.
#[tauri::command]
fn save_chat_session(
    app: tauri::AppHandle,
    story_path: String,
    session: ChatSession,
    state: State<'_, AppState>,
) -> Result<ChatStore, SettingsError> {
    let _guard = state.chat_sessions_lock.lock().unwrap();
    let mut store = read_chat_store(&app, &story_path)?;
    let mut session = session;
    let id = session.id.clone();
    session.updated_at = now_ts();
    match store.sessions.iter_mut().find(|s| s.id == id) {
        Some(existing) => {
            if session.created_at == 0 {
                session.created_at = existing.created_at;
            }
            *existing = session;
        }
        None => {
            if session.created_at == 0 {
                session.created_at = session.updated_at;
            }
            store.sessions.push(session);
        }
    }
    store.active_session_id = id;
    write_chat_store(&app, &story_path, &store)?;
    Ok(store)
}

// Löscht eine Session. War sie aktiv, wird die zuletzt aktualisierte
// verbleibende Session neue aktive Session (leerer String, falls keine übrig).
#[tauri::command]
fn delete_chat_session(
    app: tauri::AppHandle,
    story_path: String,
    session_id: String,
    state: State<'_, AppState>,
) -> Result<ChatStore, SettingsError> {
    let _guard = state.chat_sessions_lock.lock().unwrap();
    let mut store = read_chat_store(&app, &story_path)?;
    store.sessions.retain(|s| s.id != session_id);
    if store.active_session_id == session_id {
        store.active_session_id = store
            .sessions
            .iter()
            .max_by_key(|s| s.updated_at)
            .map(|s| s.id.clone())
            .unwrap_or_default();
    }
    write_chat_store(&app, &story_path, &store)?;
    Ok(store)
}

// Ein Chat-Nachrichtenpaar für den Hermes-API-Server.
#[derive(Serialize, Deserialize, Clone)]
struct ChatMessage {
    role: String,
    content: String,
    // Volle Commit-ID des Checkpoints unmittelbar vor diesem Turn (siehe
    // ChatPanel.tsx' Message-Typ) — steuert dort den Wiederherstellen-Button.
    // `default` hält alte, persistierte Sessions ohne dieses Feld lesbar.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    checkpoint_before: Option<String>,
    // Volle Commit-ID des Checkpoints unmittelbar NACH diesem Turn — zusammen
    // mit checkpoint_before die Grenzen für den "Was hat sich geändert"-Diff
    // (git_diff_turn).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    checkpoint_after: Option<String>,
    // Cached Ergebnis von git_diff_turn(checkpoint_before, checkpoint_after) —
    // einmal berechnet und persistiert, damit ein erneutes Öffnen der Session
    // nicht neu diffen muss.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    entity_changes: Option<Vec<sweb::diff::EntityDiff>>,
}

// ─── Stufe B: Streaming über /api/sessions/{id}/chat/stream ───
// Frühere Fassung nutzte /v1/runs mit einem client-seitig zusammengebauten
// `conversation_history`-Array (nur Rolle+Text der letzten N Nachrichten,
// siehe git-history dieser Datei). Das Problem: /v1/runs ist zustandslos —
// jeder Aufruf baut den Modell-Kontext NUR aus dem mitgeschickten Array auf
// (kein Rückgriff auf frühere Tool-Calls/-Ergebnisse), obwohl Hermes selbst
// pro `session_id` längst einen vollständigen Verlauf inkl. Tool-Calls in
// seiner SessionDB persistiert (jeder Turn schreibt dorthin) — dieser wurde
// von /v1/runs nur nie gelesen. Ergebnis: Der Agent "vergaß" ab der nächsten
// Nachricht alles, was er in einem Turn tatsächlich getan hatte (gefundene
// Dateipfade etc.), und musste z.B. Datei-Suchen jedes Mal wiederholen.
//
// /api/sessions/{id}/chat[/stream] lädt diesen Verlauf serverseitig selbst
// (`_conversation_history_for_session`) — der Aufrufer schickt nur noch die
// neue Nachricht, kein `conversation_history` mehr nötig. Voraussetzung: die
// Session muss als Zeile in Hermes' SessionDB existieren (create_session
// unten, idempotent).
//
// Kehrseite: /v1/runs hatte einen dedizierten Stop-Endpunkt
// (POST /v1/runs/{run_id}/stop → agent.interrupt()). Für
// /api/sessions/*/chat/stream gibt es keinen — Hermes sieht dort nur einen
// Verbindungsabbruch als Abbruchsignal vor (ConnectionResetError im
// SSE-Writer), und es ist serverseitig nicht sichergestellt, dass der Agent
// dadurch sofort mitten im Schritt anhält. stop_chat ist hier deshalb bewusst
// ein SOFT-Stop: die UI wird sofort zurückgesetzt (ChatPanel.cancel() tut das
// ohnehin synchron, unabhängig von jedem Server-Event), aber der Agent kann
// serverseitig noch etwas weiterlaufen, bis Hermes selbst fertig wird. Ein
// echter Hard-Stop bräuchte einen eigenen, socket-nahen HTTP-Client (damit
// ein anderer Thread die TCP-Verbindung mitten im blockierenden Read
// erzwungen schließen kann) — bewusst nicht gebaut, siehe Chat-Verlauf:
// unklar, ob Hermes' Agent-Loop auf einen Verbindungsabbruch überhaupt
// zwischen Schritten prüft, der Zusatzaufwand also fraglichen Nutzen hätte.

#[derive(Debug, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
enum ChatError {
    ChatAuth,
    ChatHttp { status: u16 },
    ChatRequestTimeout,
    ChatNetwork,
    ChatInvalidAddress,
    ChatEmptyMessage,
    ChatRequestFailed,
    ChatStreamInterrupted,
    ChatServerError,
}

// Nur Fehlerkategorie und Status weiterreichen. HTTP-Fehler können URLs
// enthalten und Serverantworten können vertrauliche Daten enthalten.
fn map_ureq_error(error: ureq::Error) -> ChatError {
    use ureq::Error as U;
    match error {
        U::StatusCode(401 | 403) => ChatError::ChatAuth,
        U::StatusCode(status) => ChatError::ChatHttp { status },
        U::Timeout(_) => ChatError::ChatRequestTimeout,
        U::Io(error) if error.kind() == std::io::ErrorKind::TimedOut => ChatError::ChatRequestTimeout,
        U::ConnectionFailed | U::Io(_) | U::HostNotFound => ChatError::ChatNetwork,
        U::BadUri(_) => ChatError::ChatInvalidAddress,
        _ => ChatError::ChatRequestFailed,
    }
}

fn emit_chat_failure(app: &tauri::AppHandle, run_id: &str, stop: &AtomicBool, failure: ChatError) {
    if !stop.load(Ordering::Relaxed) {
        let _ = app.emit("chat-failed", serde_json::json!({ "runId": run_id, "failure": failure }));
    }
}

// Stellt sicher, dass die Hermes-Session existiert (Zeile in dessen
// SessionDB) — /api/sessions/{id}/chat/stream antwortet sonst mit 404.
// Idempotent: ab der zweiten Nachricht derselben Unterhaltung existiert die
// Session bereits (auch aus einer früheren /v1/runs-Ära, da beide Pfade
// dieselbe SessionDB-Tabelle über dieselbe `session_id` beschreiben) — das
// meldet Hermes als 409, was hier bewusst kein Fehler ist.
fn ensure_hermes_session(base: &str, api_key: &str, session_id: &str) -> Result<(), ChatError> {
    let url = format!("{base}/api/sessions");
    match ureq::post(&url)
        .header("Content-Type", "application/json")
        .header("Authorization", &format!("Bearer {api_key}"))
        .config()
        .timeout_per_call(Some(std::time::Duration::from_secs(10)))
        .build()
        .send_json(serde_json::json!({ "id": session_id }))
    {
        Ok(_) => Ok(()),
        Err(ureq::Error::StatusCode(409)) => Ok(()), // existiert schon — kein Fehler
        Err(e) => Err(map_ureq_error(e)),
    }
}

// Nimmt `instructions`/`user_message` bereits getrennt entgegen, statt sie
// aus einem flachen Nachrichten-Array zu rekonstruieren. Der Client
// (ChatPanel) kennt die Grenze zwischen "bisheriger Verlauf" und "neue
// Nachricht" unzweideutig (er hängt die neue Nachricht ja gerade an) — die
// vorherige Rekonstruktion per Content-String-Vergleich in Rust ("welche
// Nachricht ist die letzte User-Nachricht?") griff daneben, wenn eine frühere
// Nachricht zufällig denselben Text hatte wie die neue (z.B. zweimal "ja"),
// und hätte die falsche Nachricht aus dem Verlauf entfernt.
//
// KEIN `history`-Parameter mehr (siehe Kommentar oben) — Hermes lädt den
// Verlauf selbst über `session_id`.
#[tauri::command]
fn start_chat(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    instructions: String,
    user_message: String,
    session_id: String,
    run_id: String,
) -> Result<(), tauri::ipc::InvokeError> {
    let settings = load_settings(app.clone())?;
    let base_url = settings
        .api_base_url
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:8643".to_string());
    let api_key = settings.api_key.unwrap_or_default();
    let base = base_url.trim_end_matches('/').to_string();

    if user_message.is_empty() {
        return Err(ChatError::ChatEmptyMessage.into());
    }

    ensure_hermes_session(&base, &api_key, &session_id)?;

    // Modell aus den Settings; leer/null = Server-Standardmodell. Wird
    // trotzdem mitgeschickt (harmlos, falls ungenutzt) — anders als /v1/runs
    // liest /api/sessions/*/chat/stream aktuell kein `model`-Feld aus einem
    // Request-Body (kein `_resolve_route`-Aufruf in diesem Handler); ein
    // in den Settings gewähltes Custom-Modell wirkt über diesen Pfad also
    // (noch) nicht — bei `null` (Server-Standard, der aktuelle Sweb-Default)
    // ändert das nichts.
    let model = settings.model.filter(|s| !s.is_empty());
    let mut body = serde_json::json!({
        "message": user_message,
        "instructions": instructions,
    });
    if let Some(m) = model {
        body["model"] = serde_json::Value::String(m);
    }

    let stop_flag = Arc::new(AtomicBool::new(false));
    {
        let mut active = state.active_chat_run.lock().unwrap();
        *active = Some((run_id.clone(), stop_flag.clone()));
        state.chat_running.store(true, Ordering::Relaxed);
    }

    // POST IST hier der Stream (anders als /v1/runs: kein separates
    // "POST startet, GET .../events liest" mehr) — der Thread macht beides.
    let stream_url = format!("{base}/api/sessions/{session_id}/chat/stream");
    std::thread::spawn(move || {
        // Auch bei einem Verbindungsfehler aufräumen. Ein älterer Thread
        // darf einen inzwischen gestarteten Run nicht zurücksetzen.
        struct ChatRunningGuard<'a>(&'a tauri::AppHandle, &'a str);
        impl Drop for ChatRunningGuard<'_> {
            fn drop(&mut self) {
                let state = self.0.state::<AppState>();
                let mut active = state.active_chat_run.lock().unwrap();
                if active.as_ref().is_some_and(|(id, _)| id == self.1) {
                    *active = None;
                    state.chat_running.store(false, Ordering::Relaxed);
                }
            }
        }
        let _running_guard = ChatRunningGuard(&app, &run_id);

        let resp = match ureq::post(&stream_url)
            .header("Content-Type", "application/json")
            .header("Authorization", &format!("Bearer {api_key}"))
            .config()
            .timeout_per_call(Some(std::time::Duration::from_secs(180)))
            .build()
            .send_json(body)
        {
            Ok(r) => r,
            Err(e) => {
                emit_chat_failure(&app, &run_id, &stop_flag, map_ureq_error(e));
                return;
            }
        };
        eprintln!("[sweb-chat] Chat-Stream verbunden, lese Events…");
        let mut reader = resp.into_body().into_reader();
        let mut buf = [0u8; 4096];
        let mut acc = String::new();
        // SSE-Events kommen hier als "event: <name>\ndata: <json>\n\n" (echte
        // SSE-event-Zeile) — anders als bei /v1/runs, wo der Event-Name als
        // "event"-Feld INNERHALB des JSON-Payloads stand. Der Name muss also
        // über die Zeilen hinweg gemerkt werden, bis die zugehörige
        // data-Zeile kommt.
        let mut pending_event: Option<String> = None;
        'read_loop: loop {
            if stop_flag.load(Ordering::Relaxed) {
                eprintln!("[sweb-chat] Stop angefordert — Lese-Thread beendet sich (Soft-Stop)");
                break;
            }
            let n = match reader.read(&mut buf) {
                Ok(n) if n > 0 => n,
                Ok(_) => {
                    emit_chat_failure(&app, &run_id, &stop_flag, ChatError::ChatStreamInterrupted);
                    break;
                }
                Err(e) => {
                    let failure = if e.kind() == std::io::ErrorKind::TimedOut {
                        ChatError::ChatRequestTimeout
                    } else {
                        ChatError::ChatStreamInterrupted
                    };
                    emit_chat_failure(&app, &run_id, &stop_flag, failure);
                    break;
                }
            };
            acc.push_str(&String::from_utf8_lossy(&buf[..n]));
            while let Some(pos) = acc.find('\n') {
                let line = acc[..pos].trim().to_string();
                acc = acc[pos + 1..].to_string();
                if line.is_empty() || line.starts_with(':') {
                    // Leerzeile trennt Events, ":"-Zeilen sind Keepalive-Kommentare.
                    continue;
                }
                if let Some(name) = line.strip_prefix("event: ") {
                    pending_event = Some(name.to_string());
                    continue;
                }
                let Some(data) = line.strip_prefix("data: ") else { continue };
                let Some(ev) = pending_event.take() else { continue };
                if stop_flag.load(Ordering::Relaxed) {
                    break 'read_loop;
                }
                // assistant.delta feuert einmal pro Streaming-Chunk (also sehr
                // häufig) -- geloggt würde das Terminal damit zugespamt, ohne
                // beim Debuggen zu helfen. Andere (seltene) Event-Typen bleiben
                // geloggt, die sind für die Fehlersuche im Stream nützlich.
                if ev != "assistant.delta" {
                    eprintln!("[sweb-chat] Event: {ev}");
                }
                match ev.as_str() {
                    "assistant.delta" => {
                        let Ok(v) = serde_json::from_str::<serde_json::Value>(data) else { continue };
                        if let Some(delta) = v.get("delta").and_then(|d| d.as_str()) {
                            let _ = app.emit(
                                "chat-delta",
                                serde_json::json!({ "runId": run_id, "delta": delta }),
                            );
                        }
                    }
                    "run.completed" => {
                        let _ = app.emit(
                            "chat-done",
                            serde_json::json!({ "runId": run_id }),
                        );
                        break 'read_loop;
                    }
                    "error" => {
                        emit_chat_failure(&app, &run_id, &stop_flag, ChatError::ChatServerError);
                        break 'read_loop;
                    }
                    _ => {}
                }
            }
        }
    });

    Ok(())
}

// Bricht einen laufenden Chat-Turn ab (Soft-Stop, siehe Kommentar oben an
// start_chat). Rein lokal — kein Netzwerk-Aufruf, da /api/sessions/*/chat/
// stream keinen Stop-Endpunkt hat: setzt nur das Stop-Flag, das der
// Lese-Thread zwischen den SSE-Events prüft.
#[tauri::command]
fn stop_chat(state: State<'_, AppState>, run_id: String) -> Result<(), String> {
    let active = state.active_chat_run.lock().unwrap();
    if let Some((active_id, flag)) = active.as_ref() {
        if active_id == &run_id {
            flag.store(true, Ordering::Relaxed);
        }
    }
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
    revisions: HashMap<String, String>,
    // Anzahl Frontmatter-Zeilen pro Entitäts-ID — der Editor zeigt nur `body`
    // an, versetzt seine Zeilennummern aber um diesen Betrag, damit sie mit
    // der echten Datei übereinstimmen (die der KI-Agent unversetzt liest).
    frontmatter_lines: HashMap<String, usize>,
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
async fn open_story(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<Option<String>, SettingsError> {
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
    let picked = rx.await.map_err(|error| SettingsError {
        code: SettingsErrorCode::FolderDialogFailed,
        detail: error.to_string(),
    })?;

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

// Legt die Story im zuvor ausgewählten Ordner an.
#[tauri::command]
async fn create_story(app: tauri::AppHandle, state: State<'_, AppState>, title: String, path: String) -> Result<(), WriteError> {
    let root = PathBuf::from(&path);
    sweb::writer::create_story(&root, &title)?;
    *state.story_path.lock().unwrap() = Some(root);
    let mut settings = load_settings(app.clone()).unwrap_or_default();
    settings.last_story_path = Some(path);
    let _ = save_settings(app, settings);
    Ok(())
}

// Öffnet den nativen Ordner-Dialog für den Bild-Pool und speichert den gewählten
// Pfad in den Settings. Gleiches Muster wie `open_story` (oneshot-Channel,
// damit der Dialog nicht den UI-Thread blockiert).
#[tauri::command]
async fn pick_image_pool(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<Option<String>, SettingsError> {
    let picked = pick_folder(app.clone(), None).await?;
    if let Some(path) = &picked {
        let mut settings = load_settings(app.clone())?;
        settings.image_pool_path = Some(path.clone());
        save_settings(app, settings)?;
        let pool_path = PathBuf::from(path);
        invalidate_pool(&state, &pool_path);
        *state.image_pool_path.lock().unwrap() = Some(pool_path);
    }
    Ok(picked)
}

// Ordner wählen, ohne ihn in den Einstellungen zu speichern.
#[tauri::command]
async fn pick_folder(app: tauri::AppHandle, for_story: Option<bool>) -> Result<Option<String>, SettingsError> {
    use tauri_plugin_dialog::DialogExt;

    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    let mut dialog = app.dialog().file();
    if for_story == Some(true) {
        dialog = dialog.set_can_create_directories(true);
        let default_folder = load_settings(app.clone())
            .ok()
            .and_then(|settings| settings.default_story_folder)
            .filter(|path| !path.is_empty());
        if let Some(path) = default_folder {
            dialog = dialog.set_directory(path);
        }
    }
    dialog.pick_folder(move |picked| {
        let _ = tx.send(picked.map(|p| p.to_string()));
    });
    rx.await.map_err(|error| SettingsError {
        code: SettingsErrorCode::FolderDialogFailed,
        detail: error.to_string(),
    })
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
    let loaded = read_entities(&state, &root);
    // Bodies keyed nach ID. Beats und Notizen haben keine eigene ID, ihr Key ist
    // "<scene-id>::beats", "<scene-id>::notes" bzw. "<scene-id>::remarks".
    let mut bodies: HashMap<String, String> = HashMap::new();
    let mut modified_at: HashMap<String, String> = HashMap::new();
    let mut revisions = HashMap::new();
    let mut frontmatter_lines: HashMap<String, usize> = HashMap::new();
    for le in &loaded {
        let key = match &le.entity {
            Entity::SceneVersion(v) => format!("{}::{}", v.scene, v.common.id),
            Entity::SceneBeats(text) => format!("{}::beats", text.scene),
            Entity::SceneNotes(text) => format!("{}::notes", text.scene),
            Entity::SceneRemarks(text) => format!("{}::remarks", text.scene),
            _ => le.entity.id().to_string(),
        };
        bodies.insert(key.clone(), le.body.clone());
        modified_at.insert(key.clone(), le.modified_at.clone());
        revisions.insert(key.clone(), le.revision.clone());
        frontmatter_lines.insert(key, le.frontmatter_lines);
    }
    let entities: Vec<Entity> = loaded.into_iter().map(|le| le.entity).collect();
    let mut graph = sweb::graph::build_graph(entities);
    // Kapitel nach ihrer `after:`-Kette (Lese-Reihenfolge) sortieren, damit
    // die Kapitel-Liste im Frontend geordnet ankommt (Nummer = Index).
    let chapter_order = graph.chapters_sorted();
    if chapter_order.len() > 1 {
        let mut chapter_pos: HashMap<&str, usize> = HashMap::new();
        for (i, id) in chapter_order.iter().enumerate() {
            chapter_pos.insert(id.as_str(), i);
        }
        graph.entities.sort_by_key(|e| {
            if let Entity::Chapter(c) = e {
                chapter_pos.get(c.common.id.as_str()).copied().unwrap_or(usize::MAX)
            } else {
                usize::MAX
            }
        });
    }
    Ok(StoryData {
        entities: graph.entities,
        edges: graph.edges,
        bodies,
        modified_at,
        revisions,
        frontmatter_lines,
    })
}

// Gibt alle Szenen zurück, in denen ein Character vorkommt (Fokus oder anwesend).
// Nutzt die Graph-Abfrage `scenes_with_character`.
#[tauri::command]
fn scenes_with_character(
    state: State<'_, AppState>,
    path: String,
    character_id: String,
) -> Result<Vec<String>, String> {
    let root = PathBuf::from(&path);
    let loaded = read_entities(&state, &root);
    let entities: Vec<Entity> = loaded.into_iter().map(|le| le.entity).collect();
    let graph = sweb::graph::build_graph(entities);
    let scenes = graph.scenes_with_character(&character_id);
    Ok(scenes.iter().map(|s| s.common.id.clone()).collect())
}

// Gibt die gemischte Timeline zurück: alle Events + Szenen, in der Reihenfolge,
// die die `after:`-Ketten respektiert. `date` bleibt als Label erhalten.
#[tauri::command]
fn full_timeline(state: State<'_, AppState>, path: String) -> Result<Vec<TimelineItem>, String> {
    let root = PathBuf::from(&path);
    let loaded = read_entities(&state, &root);
    let entities: Vec<Entity> = loaded.into_iter().map(|le| le.entity).collect();
    let graph = sweb::graph::build_graph(entities);
    Ok(graph.full_timeline())
}

// Prüft die relative "timeline-after"-Verkettung auf die beiden stillen
// Meldet Probleme, die full_timeline() beim Sortieren ausblendet.
// Die Diagnose ändert weder Story-Dateien noch das Modell.
#[tauri::command]
fn timeline_issues(state: State<'_, AppState>, path: String) -> Result<Vec<TimelineIssue>, String> {
    let root = PathBuf::from(&path);
    let loaded = read_entities(&state, &root);
    let entities: Vec<Entity> = loaded.into_iter().map(|le| le.entity).collect();
    let graph = sweb::graph::build_graph(entities);
    Ok(graph.validate_timeline())
}

// Legt eine neue Event-Datei an (event-<id>.md im Story-Root).
#[tauri::command]
fn create_event(state: State<'_, AppState>, path: String, id: String, story: String, title: String, description: String, after: String, date: String, importance: Option<u8>, category: String, status: String) -> Result<String, WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;
    let touched = sweb::writer::create_event(&root, &id, &story, &title, &description, &after, &date, importance, &category, &status)?;
    let p = touched[0].display().to_string();
    patch_entity_cache(&state, &root, &touched);
    Ok(p)
}

// Aktualisiert das Frontmatter eines bestehenden Events (Body bleibt erhalten).
// Findet die Event-Datei über ihre ID im Story-Root.
#[tauri::command]
// `base` holds the form's fields as it opened; with it only the fields changed in the form are
// written (see writer::update_event_fields).
fn update_event(state: State<'_, AppState>, path: String, id: String, title: String, description: String, after: String, date: String, importance: Option<u8>, category: String, status: String, base: Option<sweb::writer::EventFields>) -> Result<(), WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;
    let event_path = sweb::writer::resolve_id_path(&root, &id, "event")?;
    let wanted = sweb::writer::EventFields { title, description, after, date, importance, category, status };
    let result = sweb::writer::update_event_fields(&root, &event_path, &wanted, base.as_ref());
    // Bei Erfolg präzise patchen (die Funktion meldet exakt, was sie
    // angefasst hat); bei einem Fehler mittendrin (z.B. Schritt 1 hat schon
    // eine Nachbar-Datei geschrieben, bevor Schritt 2 scheitert) ist nicht
    // aufschlüsselbar, was wirklich auf der Platte steht -- dann lieber den
    // ganzen Cache verwerfen als einen falschen Teilstand stehen lassen.
    match &result {
        Ok(touched) => patch_entity_cache(&state, &root, touched),
        Err(_) => invalidate_entity_cache(&state),
    }
    result.map(|_| ())
}

// Löscht eine Event-Datei. Der Nachfolger wird auf den Vorgänger umgehängt.
#[tauri::command]
fn delete_event(state: State<'_, AppState>, path: String, id: String) -> Result<(), WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;
    let result = sweb::writer::delete_event(&root, &id);
    match &result {
        Ok(touched) => patch_entity_cache(&state, &root, touched),
        Err(_) => invalidate_entity_cache(&state),
    }
    result.map(|_| ())
}

// Erstellt eine neue Entität (Character/Location) als `<prefix>-<id>.md`.
// `prefix` = Datei-Präfix ("char"/"loc"), `entity_type` = YAML-`type`-Wert.
// WICHTIG: Parameter NICHT `type_` nennen — Tauri strippt trailing Underscores
// beim JSON-Argument-Namen, sodass `type_` als `type` erwartet würde (Bug
// "missing required key type"). `entity_type` ist eindeutig.
#[tauri::command]
fn create_entity(state: State<'_, AppState>, path: String, entity_type: String, id: String, story: String, title: String) -> Result<String, WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;
    let p = sweb::writer::create_entity(&root, &entity_type, &id, &story, &title)?;
    patch_entity_cache(&state, &root, std::slice::from_ref(&p));
    Ok(p.display().to_string())
}

// Legt ein neues Kapitel an (mit `after`-Kette für die Lese-Reihenfolge).
#[tauri::command]
fn create_chapter(state: State<'_, AppState>, path: String, chapter_id: String, story: String, title: String, after: String) -> Result<String, WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;
    let touched = sweb::writer::create_chapter(&root, &chapter_id, &story, &title, &after)?;
    let p = touched[0].display().to_string();
    patch_entity_cache(&state, &root, &touched);
    Ok(p)
}

// Legt ein neues Verweisdokument an (type: document) und verknüpft es an der
// Story. `role` = "world-lore" | "guidelines" | "glossary".
#[tauri::command]
fn create_document(state: State<'_, AppState>, path: String, story: String, id: String, title: String, role: String) -> Result<String, WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;
    let touched = sweb::writer::create_document(&root, &story, &id, &title, &role)?;
    let p = touched[0].display().to_string();
    patch_entity_cache(&state, &root, &touched);
    Ok(p)
}

// Löscht eine Entitäts-Datei (Character/Location) über ihre ID.
#[tauri::command]
fn delete_entity(state: State<'_, AppState>, path: String, id: String) -> Result<(), WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;
    let result = sweb::writer::delete_entity(&root, &id);
    match &result {
        Ok(touched) => patch_entity_cache(&state, &root, touched),
        Err(_) => invalidate_entity_cache(&state),
    }
    result.map(|_| ())
}

// Legt eine neue Szene an.
#[tauri::command]
fn create_scene(
    state: State<'_, AppState>,
    path: String,
    scene_id: String,
    story: String,
    title: String,
    focus: String,
    location: String,
    characters: Vec<String>,
    after: String,
    event: String,
) -> Result<String, WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;
    let touched = sweb::writer::create_scene(
        &root,
        &scene_id,
        &story,
        &title,
        &focus,
        &location,
        &characters,
        &after,
        &event,
    )?;
    let p = touched[0].display().to_string();
    patch_entity_cache(&state, &root, &touched);
    Ok(p)
}

// Benennt eine Szene um: Titel, ID, Dateien und alle Frontmatter-Verweise
// gemeinsam (siehe writer::rename_scene).
#[tauri::command]
fn rename_scene(state: State<'_, AppState>, path: String, scene_id: String, new_id: String, title: String) -> Result<(), WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;
    let result = sweb::writer::rename_scene(&root, &scene_id, &new_id, &title);
    match &result {
        Ok(touched) => patch_entity_cache(&state, &root, touched),
        Err(_) => invalidate_entity_cache(&state),
    }
    result.map(|_| ())
}

// Teilt eine Szene an einer Trennlinie ihrer Ausformulierung in zwei
// (siehe writer::split_scene).
#[tauri::command]
fn split_scene(
    state: State<'_, AppState>, path: String, scene_id: String,
    marker: usize, expected_revision: String, new_id: String, title: String, focus: String,
) -> Result<(), WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;
    let result = sweb::writer::split_scene(
        &root, &scene_id, marker, &expected_revision, &new_id, &title, &focus,
    );
    match &result {
        Ok(touched) => patch_entity_cache(&state, &root, touched),
        Err(_) => invalidate_entity_cache(&state),
    }
    result.map(|_| ())
}

// Replaces the texts of several scenes together (see writer::replace_scene_texts).
#[tauri::command]
fn replace_scene_texts(state: State<'_, AppState>, path: String, texts: Vec<sweb::writer::SceneText>) -> Result<Vec<String>, WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;
    let result = sweb::writer::replace_scene_texts(&root, &texts);
    match &result {
        Ok((touched, _)) => patch_entity_cache(&state, &root, touched),
        Err(_) => invalidate_entity_cache(&state),
    }
    result.map(|(_, revisions)| revisions)
}

// Löscht eine Szene samt ihren Beats und Notizen.
#[tauri::command]
fn delete_scene(state: State<'_, AppState>, path: String, scene_id: String) -> Result<(), WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;
    let result = sweb::writer::delete_scene(&root, &scene_id);
    match &result {
        Ok(touched) => patch_entity_cache(&state, &root, touched),
        Err(_) => invalidate_entity_cache(&state),
    }
    result.map(|_| ())
}

#[derive(Default)]
struct PoolSlot {
    cached: Arc<tokio::sync::Mutex<Option<(u64, Arc<ImagePool>)>>>,
    revision: AtomicU64,
}

impl PoolSlot {
    async fn get_or_scan(
        &self,
        scan: impl FnOnce() -> Result<ImagePool, ImageError> + Send + 'static,
        path: String,
    ) -> Result<Arc<ImagePool>, ImageError> {
        let mut cached = self.cached.clone().lock_owned().await;
        let revision = self.revision.load(Ordering::Acquire);
        if let Some((cached_revision, pool)) = &*cached {
            if *cached_revision == revision {
                return Ok(pool.clone());
            }
        }

        // Der Hintergrundjob hält die Sperre auch dann, wenn sein Aufrufer
        // verschwindet. Weitere Anfragen warten asynchron auf denselben Index.
        tauri::async_runtime::spawn_blocking(move || {
            let pool = Arc::new(scan()?);
            *cached = Some((revision, pool.clone()));
            Ok(pool)
        })
        .await
        .map_err(|error| ImageError::ImagePoolUnavailable { path, detail: error.to_string() })?
    }
}

fn invalidate_pool(state: &AppState, path: &Path) {
    let key = path.canonicalize().unwrap_or_else(|_| path.to_owned());
    if let Some(slot) = state.image_pools.lock().unwrap().get(&key) {
        slot.revision.fetch_add(1, Ordering::AcqRel);
    }
}

#[derive(Clone, Serialize)]
struct ImagePoolProgress<'a> {
    pool_path: &'a str,
    processed: usize,
    total: usize,
}

// Thumbnails have a static cache scope. Register each original explicitly so
// the WebView cannot read unrelated files next to the images.
fn allow_image_asset(scope: &tauri::scope::fs::Scope, root: &Path, image: &mut PoolImage) -> bool {
    let Some(path) = sweb::images::contained_image(Path::new(&image.path), root) else {
        return false;
    };
    if scope.allow_file(&path).is_err() {
        return false;
    }
    let path = path.to_string_lossy().into_owned();
    if image.thumb_path == image.path {
        image.thumb_path = path.clone();
    }
    image.path = path;
    true
}

async fn get_pool_index(
    app: &tauri::AppHandle,
    state: &AppState,
    pool_path: &str,
) -> Result<Arc<ImagePool>, ImageError> {
    let path = PathBuf::from(pool_path);
    let configured_pool = load_settings(app.clone()).ok().and_then(|settings| settings.image_pool_path);
    if configured_pool.as_deref().map(Path::new) != Some(path.as_path()) {
        return Err(ImageError::ImagePoolUnavailable {
            path: pool_path.to_owned(),
            detail: "The path is not the configured image pool.".into(),
        });
    }
    // Keep using the selected path for the watcher and on-disk cache. Resolve
    // aliases for the in-flight lock so they cannot start independent scans.
    *state.image_pool_path.lock().unwrap() = Some(path.clone());
    let key = path.canonicalize().unwrap_or_else(|_| path.clone());
    let slot = state.image_pools.lock().unwrap().entry(key).or_default().clone();
    let app = app.clone();
    let scan_path = pool_path.to_owned();
    slot.get_or_scan(move || {
        let cache_path = image_cache_path(&app, &scan_path);
        let thumb_dir = thumbnail_dir_path(&app);
        let mut last_update = Instant::now();
        let mut pool = ImagePool::scan_cached(&path, cache_path.as_deref(), thumb_dir.as_deref(), |processed, total| {
            if processed == 0 || processed == total || last_update.elapsed() >= Duration::from_millis(150) {
                let _ = app.emit("image-pool-progress", ImagePoolProgress { pool_path: &scan_path, processed, total });
                last_update = Instant::now();
            }
        })?;
        let root = path.canonicalize().map_err(|error| ImageError::ImagePoolUnavailable {
            path: scan_path.clone(),
            detail: error.to_string(),
        })?;
        let scope = app.asset_protocol_scope();
        pool.index.retain(|_, image| allow_image_asset(&scope, &root, image));
        Ok(pool)
    }, pool_path.to_owned()).await
}

#[tauri::command]
async fn list_images(
    app: tauri::AppHandle,
    pool_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<PoolImage>, ImageError> {
    let pool = get_pool_index(&app, &state, &pool_path).await?;
    let mut items: Vec<_> = pool.index.values().cloned().collect();
    items.sort_by(|a, b| a.filename.cmp(&b.filename));
    Ok(items)
}

// Löst einen einzelnen Content-Hash zu einem Bildpfad auf. Deutlich schlanker
// als `list_images` für den Fall, dass die UI nur einen Hash anzeigen will
// (z.B. Cover-Bild).
#[tauri::command]
async fn resolve_image(
    app: tauri::AppHandle,
    pool_path: String,
    hash: String,
    state: State<'_, AppState>,
) -> Result<Option<sweb::images::PoolImage>, ImageError> {
    let pool = get_pool_index(&app, &state, &pool_path).await?;
    Ok(pool.get(&hash).cloned())
}

// Kopiert ein Pool-Bild (per Hash) in den story-lokalen Bilder-Ordner
// (<story>/images/) — Einstellung "Bilder beim Import automatisch in den
// Story-Ordner kopieren". Macht die Story unabhängig vom externen Pool
// (Backup/Sync/Verschieben, ohne die Bildverknüpfung zu verlieren). No-op,
// wenn die Kopie schon existiert (Hash identifiziert den Inhalt eindeutig).
#[tauri::command]
async fn copy_image_to_story(
    app: tauri::AppHandle,
    story_path: String,
    pool_path: String,
    hash: String,
    state: State<'_, AppState>,
) -> Result<(), ImageError> {
    // Already in the story folder (copied earlier, or added from a file and
    // never part of the pool): nothing to copy.
    if sweb::images::story_image_path(&PathBuf::from(&story_path), &hash).is_some() {
        return Ok(());
    }
    let pool = get_pool_index(&app, &state, &pool_path).await?;
    let img = pool.get(&hash).ok_or_else(|| ImageError::ImageNotInPool { id: hash.clone() })?;
    sweb::images::copy_to_story(&PathBuf::from(&story_path), &PathBuf::from(&img.path), &hash)
}

// Image framing (focus point and zoom per image, see sweb::image_frames).
#[tauri::command]
fn load_image_frames(story_path: String) -> Result<std::collections::BTreeMap<String, sweb::image_frames::ImageFrame>, sweb::image_frames::ImageFrameError> {
    sweb::image_frames::load(&PathBuf::from(story_path))
}

// `frame: None` resets the image to the middle.
#[tauri::command]
fn set_image_frame(
    story_path: String,
    hash: String,
    frame: Option<sweb::image_frames::ImageFrame>,
) -> Result<std::collections::BTreeMap<String, sweb::image_frames::ImageFrame>, sweb::image_frames::ImageFrameError> {
    sweb::image_frames::set(&PathBuf::from(story_path), &hash, frame)
}

#[tauri::command]
fn load_image_notes(story_path: String) -> Result<std::collections::BTreeMap<String, String>, sweb::image_frames::ImageFrameError> {
    sweb::image_frames::load_notes(&PathBuf::from(story_path))
}

#[tauri::command]
fn set_image_note(story_path: String, hash: String, note: String) -> Result<(), sweb::image_frames::ImageFrameError> {
    sweb::image_frames::set_note(&PathBuf::from(story_path), &hash, note)
}

// "Show in Finder" for the image shown in the preview.
#[tauri::command]
fn reveal_image(path: String) -> Result<(), ImageError> {
    sweb::images::reveal_in_file_manager(&PathBuf::from(path))
}

// Reads cull's data (read-only) for the Bilder page.
#[tauri::command]
async fn load_cull_data(db_path: String) -> Result<sweb::cull::CullData, sweb::cull::CullError> {
    sweb::cull::load(&PathBuf::from(db_path))
}

// cull keeps its database next to its image folder; when the image pool is
// that folder, this finds the database without asking.
#[tauri::command]
fn suggest_cull_database(pool_path: String) -> Option<String> {
    sweb::cull::database_for_pool(&PathBuf::from(pool_path)).map(|p| p.display().to_string())
}

// cull's presets, projects and collections, for the chat context and the
// handoff card (read-only, like load_cull_data).
#[tauri::command]
async fn load_cull_choices(db_path: String) -> Result<sweb::cull::CullChoices, sweb::cull::CullError> {
    sweb::cull::choices(&PathBuf::from(db_path))
}

// Hands a prompt from the chat over to cull's Generate form (cull's
// POST /api/handoff). If cull doesn't answer, Cull.app is started and waited
// for; afterwards Cull.app is brought to the front either way. Runs on a
// blocking thread: starting cull can take a minute.
#[tauri::command]
async fn send_to_cull(app: tauri::AppHandle, handoff: sweb::cull::Handoff) -> Result<(), sweb::cull::CullError> {
    let handoff = handoff.normalized()?;
    let setting = load_settings(app).ok().and_then(|s| s.cull_url);
    let base = sweb::cull::base_url(setting.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || send_handoff(&base, &handoff))
        .await
        .unwrap_or(Err(sweb::cull::CullError::CullRequestFailed))
}

// Tells cull which images this story uses (cull's PUT /api/usage/sweb), so it
// can show them and warn before they are deleted there. The list replaces
// what cull had for this story. Only while cull runs -- it isn't started for
// this; the caller tries again later.
#[tauri::command]
async fn sync_cull_usage(
    app: tauri::AppHandle,
    story: String,
    uses: Vec<sweb::cull::ImageUseEntry>,
) -> Result<sweb::cull::UsageSyncResult, sweb::cull::CullError> {
    use sweb::cull::CullError;
    let setting = load_settings(app).ok().and_then(|s| s.cull_url);
    let base = sweb::cull::base_url(setting.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        if !cull_answers(&base) {
            return Err(CullError::CullNotRunning);
        }
        let body = serde_json::json!({ "story": story, "uses": uses });
        let mut response = ureq::put(&format!("{base}/api/usage/sweb"))
            .header("Content-Type", "application/json")
            .config()
            .timeout_per_call(Some(std::time::Duration::from_secs(10)))
            .build()
            .send_json(body)
            .map_err(|error| match error {
                ureq::Error::StatusCode(status) => CullError::CullHttp { status },
                ureq::Error::BadUri(_) => CullError::CullInvalidAddress,
                _ => CullError::CullRequestFailed,
            })?;
        response.body_mut().read_json::<sweb::cull::UsageSyncResult>().map_err(|_| CullError::CullRequestFailed)
    })
    .await
    .unwrap_or(Err(sweb::cull::CullError::CullRequestFailed))
}

const CULL_START_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);

fn cull_answers(base: &str) -> bool {
    ureq::get(&format!("{base}/api/status"))
        .config()
        .timeout_per_call(Some(std::time::Duration::from_secs(2)))
        .build()
        .call()
        .is_ok()
}

fn open_cull_app() -> Result<(), sweb::cull::CullError> {
    match std::process::Command::new("open").args(["-a", "Cull"]).status() {
        Ok(status) if status.success() => Ok(()),
        _ => Err(sweb::cull::CullError::CullAppMissing),
    }
}

fn send_handoff(base: &str, handoff: &sweb::cull::Handoff) -> Result<(), sweb::cull::CullError> {
    use sweb::cull::CullError;
    let mut opened = false;
    if !cull_answers(base) {
        open_cull_app()?;
        opened = true;
        let started = std::time::Instant::now();
        while !cull_answers(base) {
            if started.elapsed() > CULL_START_TIMEOUT {
                return Err(CullError::CullStartTimeout);
            }
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
    }
    ureq::post(&format!("{base}/api/handoff"))
        .header("Content-Type", "application/json")
        .config()
        .timeout_per_call(Some(std::time::Duration::from_secs(10)))
        .build()
        .send_json(handoff)
        .map_err(|error| match error {
            ureq::Error::StatusCode(status) => CullError::CullHttp { status },
            ureq::Error::BadUri(_) => CullError::CullInvalidAddress,
            _ => CullError::CullRequestFailed,
        })?;
    // cull may run without Cull.app (a terminal and a browser); then this
    // simply doesn't bring anything to the front.
    if !opened {
        let _ = open_cull_app();
    }
    Ok(())
}

// Speaks a piece of text and returns it as WAV. `speech` stands in for the saved
// settings, for the sample on the settings page before they are saved.
#[tauri::command]
async fn speak(
    app: tauri::AppHandle,
    text: String,
    speech: Option<speech::Speech>,
) -> Result<tauri::ipc::Response, speech::SpeechError> {
    use speech::SpeechError;
    let speech = match speech {
        Some(speech) => speech,
        None => load_settings(app).map_err(|_| SpeechError::SpeechFailed)?.speech,
    };
    tauri::async_runtime::spawn_blocking(move || speech::speak(&speech, &text))
        .await
        .unwrap_or(Err(SpeechError::SpeechFailed))
        .map(tauri::ipc::Response::new)
}

// The models and voices the source in `speech` offers.
#[tauri::command]
async fn speech_models(speech: speech::Speech) -> Result<Vec<speech::Model>, speech::SpeechError> {
    tauri::async_runtime::spawn_blocking(move || speech::models(&speech))
        .await
        .unwrap_or(Err(speech::SpeechError::SpeechFailed))
}

// Opens the file dialog for one image from anywhere and imports it into the
// story's images folder. None when the dialog is cancelled.
#[tauri::command]
async fn pick_and_import_image(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    story_path: String,
) -> Result<Option<sweb::images::PoolImage>, ImageError> {
    use tauri_plugin_dialog::DialogExt;

    let story = active_story_for_images(&state, &story_path)?;
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<PathBuf>>();
    app.dialog()
        .file()
        .add_filter("Bilder", &["png", "jpg", "jpeg", "gif", "webp", "svg"])
        .pick_file(move |picked| {
            let _ = tx.send(picked.and_then(|p| p.into_path().ok()));
        });
    let picked = rx.await.map_err(|error| ImageError::ImageDialogFailed { detail: error.to_string() })?;
    let Some(src) = picked else { return Ok(None) };
    let thumb_dir = thumbnail_dir_path(&app);
    let image = sweb::images::import_file_to_story(&story, &src, thumb_dir.as_deref())?;
    allow_imported_image(&app, &story, image).map(Some)
}

// Imports image contents dropped onto the window. The webview hands over the
// bytes but not the original path (native drag and drop is off, see
// tauri.conf.json), so the name only supplies the extension.
#[tauri::command]
async fn import_image_bytes(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    story_path: String,
    name: String,
    data: Vec<u8>,
) -> Result<sweb::images::PoolImage, ImageError> {
    let thumb_dir = thumbnail_dir_path(&app);
    let story = active_story_for_images(&state, &story_path)?;
    let image = sweb::images::import_bytes_to_story(&story, &name, &data, thumb_dir.as_deref())?;
    allow_imported_image(&app, &story, image)
}

// Listet story-lokal kopierte Bilder (siehe copy_image_to_story). Der Hash
// steht bereits im Dateinamen -> kein erneutes Hashen nötig, anders als beim
// Pool-Scan.
#[tauri::command]
async fn list_story_images(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    story_path: String,
) -> Result<Vec<sweb::images::PoolImage>, ImageError> {
    let story = active_story_for_images(&state, &story_path)?;
    let thumb_dir = thumbnail_dir_path(&app);
    let mut images = sweb::images::list_story_images(&story, thumb_dir.as_deref())?;
    if let Some(root) = sweb::images::story_image_root(&story)? {
        let scope = app.asset_protocol_scope();
        images.retain_mut(|image| allow_image_asset(&scope, &root, image));
    }
    Ok(images)
}

fn active_story_for_images(state: &AppState, story_path: &str) -> Result<PathBuf, ImageError> {
    let path = PathBuf::from(story_path);
    if state.story_path.lock().unwrap().as_ref() != Some(&path) {
        return Err(ImageError::StoryImagesUnavailable {
            path: story_path.to_owned(),
            detail: "The path is not the open story.".into(),
        });
    }
    Ok(path)
}

fn allow_imported_image(app: &tauri::AppHandle, story: &Path, mut image: PoolImage) -> Result<PoolImage, ImageError> {
    let scope = app.asset_protocol_scope();
    if sweb::images::story_image_root(story)?.is_some_and(|root| allow_image_asset(&scope, &root, &mut image)) {
        return Ok(image);
    }
    Err(ImageError::ImageReadFailed {
        name: image.filename,
        detail: "The imported file is outside the story image scope.".into(),
    })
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

// Liefert das Verzeichnis für gecachte Thumbnails. EIN gemeinsames Verzeichnis
// über alle Pools und Story-lokalen Bild-Kopien hinweg (anders als der
// Pool-Index-Cache oben) — Thumbnails sind über den Content-Hash adressiert,
// der ist unabhängig vom Speicherort des Originals.
fn thumbnail_dir_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    Some(app.path().app_config_dir().ok()?.join("thumbnails"))
}

// Generisches Schreiben einer Entität (Frontmatter + Body).
// Für Szenen mit geändertem `timeline-after` wird vor dem Schreiben ein
// Auto-Repoint der Scene-Kette durchgeführt (analog zu `update_event`).
// Rückgabewert: der neue `modified_at`-Zeitstempel der geschriebenen Datei
// (gleiches Format wie StoryData.modified_at, siehe parser::load_entities).
// So kann die UI nach einem reinen Inhalts-Save (kein Feld geändert, siehe
// EditorView.flushSave) ihren lokalen Stand gezielt aktualisieren, statt einen
// kompletten `load_story`-Reload auszulösen, nur um diesen einen Zeitstempel
// zu bekommen.
#[tauri::command]
fn update_entity(state: State<'_, AppState>, path: String, entity: Entity, body: Option<String>, base: Option<Entity>) -> Result<String, WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;

    // In eine Closure gefasst: sammelt alle berührten Pfade (für den
    // Cache-Patch unten) UND liefert am Ende den modified_at-Zeitstempel.
    let result: Result<(String, Vec<PathBuf>), WriteError> = (|| {
        let target = sweb::writer::resolve_entity_path(&root, &entity)?;
        let mut touched = Vec::new();
        // With the entity as the UI read it, only the fields it changed are written. A conflict
        // on one of them must refuse the save before a neighbour is repointed.
        if let Some(base) = &base {
            sweb::writer::check_metadata_update(&target, base, &entity)?;
        }
        let chain_changed = |old: Option<&str>, new: Option<&str>| base.is_none() || old != new;

        // Auto-Repoint für Scene-Kette: alten timeline-after lesen, mit neuem
        // vergleichen, bei Änderung repointen — bevor die neue Entity geschrieben wird.
        if let Entity::Scene(ref scene) = entity {
            let based_after = match &base { Some(Entity::Scene(b)) => b.timeline_after.as_deref(), _ => None };
            if chain_changed(based_after, scene.timeline_after.as_deref()) {
                let scene_id = &scene.common.id;
                let new_after = scene.timeline_after.as_deref().unwrap_or("");
                // Alten timeline-after aus der Datei lesen.
                let old_after = {
                    if let Some(le) = sweb::parser::load_one(&target)
                    {
                        match le.entity {
                            Entity::Scene(s) => s.timeline_after.as_deref().unwrap_or("").to_string(),
                            _ => String::new(),
                        }
                    } else {
                        String::new()
                    }
                };
                touched.extend(sweb::writer::repoint_scene_timeline(&root, scene_id, &old_after, new_after)?);
            }
        }

        // Auto-Repoint für Kapitel-Kette: alten `after` lesen, mit neuem vergleichen,
        // bei Änderung repointen — bevor die neue Entity geschrieben wird.
        if let Entity::Chapter(ref chapter) = entity {
            let based_after = match &base { Some(Entity::Chapter(b)) => b.after.as_deref(), _ => None };
            if chain_changed(based_after, chapter.after.as_deref()) {
                let chapter_id = &chapter.common.id;
                let new_after = chapter.after.as_deref().unwrap_or("");
                let old_after = {
                    if let Some(le) = sweb::parser::load_one(&target)
                    {
                        match le.entity {
                            Entity::Chapter(c) => c.after.as_deref().unwrap_or("").to_string(),
                            _ => String::new(),
                        }
                    } else {
                        String::new()
                    }
                };
                touched.extend(sweb::writer::repoint_chapter_timeline(&root, chapter_id, &old_after, new_after)?);
            }
        }

        // Without an explicit body this is a metadata save: the text on disk stays untouched.
        // Only the initialization of a freshly created entity supplies a body.
        match &body {
            Some(body) => sweb::writer::write_entity_to(&target, &entity, body)?,
            None => sweb::writer::write_metadata_update_to(&target, &entity, base.as_ref())?,
        }
        let written_path = target;
        let modified_at = file_modified_at(&written_path);
        touched.push(written_path);
        Ok((modified_at, touched))
    })();

    // Bei Erfolg präzise patchen; bei einem Fehler mittendrin (ein Repoint
    // kann schon eine Nachbar-Datei geschrieben haben, bevor der eigentliche
    // Write fehlschlägt) lieber den ganzen Cache verwerfen als einen nicht
    // mehr genau bekannten Teilstand stehen lassen.
    match &result {
        Ok((_, touched)) => patch_entity_cache(&state, &root, touched),
        Err(_) => invalidate_entity_cache(&state),
    }
    result.map(|(modified_at, _)| modified_at)
}

// Text-only editor save: preserves all frontmatter bytes and refuses a stale revision.
#[tauri::command]
fn update_entity_body(state: State<'_, AppState>, path: String, entity: Entity, body: String, expected_revision: String) -> Result<sweb::revision::BodySaveReceipt, sweb::revision::BodySaveError> {
    let root = PathBuf::from(path);
    ensure_writable(&state, &root)?;
    let result = sweb::revision::save_body(&root, &entity, &body, &expected_revision);
    // Reload precisely on success, and discard cached stale data on conflict/error.
    match &result {
        Ok(_) => {
            if let Ok(target) = sweb::writer::resolve_entity_path(&root, &entity) {
                patch_entity_cache(&state, &root, &[target]);
            } else { invalidate_entity_cache(&state); }
        }
        Err(_) => invalidate_entity_cache(&state),
    }
    result
}

// Ein einzelner Eintrag einer Batch-Schreib-Anfrage (siehe update_entities_batch).
#[derive(Deserialize)]
struct BatchEntityUpdate {
    entity: Entity,
    // The entity as the UI read it; with it only the changed fields are written (see update_entity).
    #[serde(default)]
    base: Option<Entity>,
}

// Schreibt mehrere Entitäten gestagt, mit Rollback bei Laufzeitfehlern (siehe
// writer::write_entities_metadata_batch). Für Änderungen, die mehrere Dateien
// gleichzeitig betreffen (z.B. eine Kapitel-Reihenfolge, die scene.chapter an
// mehreren Szenen synchron hält): ein einziger IPC-Roundtrip statt N
// einzelner `update_entity`-Aufrufe, und kein halb-synchronisierter Zustand
// mehr, wenn einer davon mittendrin fehlschlägt.
#[tauri::command]
fn update_entities_batch(state: State<'_, AppState>, path: String, updates: Vec<BatchEntityUpdate>) -> Result<(), WriteError> {
    let root = PathBuf::from(&path);
    ensure_writable(&state, &root)?;
    // Batches reorder and reassign; they never carry text (see write_entities_metadata_batch).
    let updates: Vec<sweb::writer::MetadataUpdate> = updates.into_iter()
        .map(|u| sweb::writer::MetadataUpdate { entity: u.entity, base: u.base })
        .collect();
    let result = sweb::writer::write_metadata_updates(&root, &updates);
    match &result {
        Ok(touched) => patch_entity_cache(&state, &root, touched),
        // Rollback bei einem Fehler mittendrin (siehe write_entities_metadata_batch) —
        // welche Dateien effektiv wieder beim Alt-Inhalt liegen, ist hier
        // nicht einzeln aufschlüsselbar, also lieber den ganzen Cache verwerfen.
        Err(_) => invalidate_entity_cache(&state),
    }
    result.map(|_| ())
}

fn git_versioning_enabled(app: tauri::AppHandle) -> Result<bool, GitError> {
    load_settings(app)
        .map(|settings| settings.git_versioning_enabled)
        .map_err(|error| GitError::GitSettingsUnavailable { detail: error.detail })
}

fn ensure_story_repo(root: &Path) -> Result<(), GitError> {
    sweb::versioning::ensure_repo(root)
        .map_err(|detail| GitError::GitRepositoryUnavailable { detail })
}

// Sorgt dafür, dass `path` ein Git-Repo ist (idempotent, siehe
// sweb::versioning::ensure_repo) — Aufruf einmal pro Story-Öffnen, im
// Hintergrund (nicht await-et, blockiert das Öffnen der Story nicht).
// All Git commands run off the UI thread: hashing includes images and can
// take seconds in debug builds. Lock contention must not block the UI either.
#[tauri::command(async)]
fn git_init_story(path: String, app: tauri::AppHandle, state: State<'_, AppState>) -> Result<(), GitError> {
    let _guard = state.git_lock.lock().unwrap();
    if !git_versioning_enabled(app)? {
        return Ok(());
    }
    ensure_story_repo(&PathBuf::from(&path))
}

// Legt einen Checkpoint-Commit an (siehe sweb::versioning::commit_snapshot_cached),
// aufgerufen vor/nach jedem Chat-Turn (siehe ChatPanel.tsx). Ruft ensure_repo
// selbst mit auf, damit der Aufruf auch dann noch funktioniert, wenn
// git_init_story nie lief oder `.git` zwischenzeitlich verschwunden ist.
//
// Fällt auf sweb::versioning::head_summary zurück, wenn commit_snapshot
// mangels Änderungen keinen neuen Commit anlegt (Ok(None) — der Normalfall
// für den "Vor Agent-Anfrage"-Checkpoint, weil der vorherige Turn den Stand
// meist schon vollständig committet hat). Ohne diesen Fallback bliebe
// checkpoint_before auf der Chat-Nachricht in den meisten Fällen leer, und
// der Wiederherstellen-Button für sie erschiene nie — ein Commit, der den
// aktuellen Stand repräsentiert, existiert aber so oder so bereits (HEAD).
#[tauri::command(async)]
fn git_checkpoint(
    path: String,
    message: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<sweb::versioning::CommitSummary>, GitError> {
    let _guard = state.git_lock.lock().unwrap();
    if !git_versioning_enabled(app)? {
        return Ok(None);
    }
    let root = PathBuf::from(&path);
    ensure_story_repo(&root)?;
    // Sperr-Reihenfolge wie überall: erst git_lock, dann der Cache.
    let mut cache = state.git_status_cache.lock().unwrap();
    match sweb::versioning::commit_snapshot_cached(&root, &message, &mut cache)
        .map_err(|detail| GitError::GitCheckpointFailed { detail })?
    {
        Some(summary) => Ok(Some(summary)),
        None => sweb::versioning::head_summary(&root)
            .map_err(|detail| GitError::GitCheckpointFailed { detail }),
    }
}

// Manueller Commit aus der Seitenleiste ("Sichern"). Anders als
// git_checkpoint eine bewusste Nutzeraktion: Fehler statt stillem No-op, wenn
// die Versionierung aus ist, und KEIN Rückfall auf HEAD — Ok(None) heißt
// "es gab nichts zu sichern", damit die UI das ehrlich anzeigen kann.
#[tauri::command(async)]
fn git_commit_manual(
    path: String,
    message: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<sweb::versioning::CommitSummary>, GitError> {
    let _guard = state.git_lock.lock().unwrap();
    if !git_versioning_enabled(app)? {
        return Err(GitError::GitDisabled);
    }
    let root = PathBuf::from(&path);
    ensure_story_repo(&root)?;
    sweb::versioning::commit_manual(&root, &message)
        .map_err(|detail| GitError::GitCheckpointFailed { detail })
}

// Sicherungspunkte für die Verlauf-Seite, neueste zuerst (siehe
// sweb::versioning::log). `start` = None beginnt bei HEAD.
#[tauri::command(async)]
fn git_log(
    path: String,
    start: Option<String>,
    limit: usize,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<sweb::versioning::LogEntry>, GitError> {
    let _guard = state.git_lock.lock().unwrap();
    if !git_versioning_enabled(app)? {
        return Err(GitError::GitDisabled);
    }
    let root = PathBuf::from(&path);
    ensure_story_repo(&root)?;
    sweb::versioning::log(&root, start.as_deref(), limit.clamp(1, 500))
        .map_err(|detail| GitError::GitStatusFailed { detail })
}

// Was ist seit dem letzten Sicherungspunkt ungesichert? (sweb::diff::diff_worktree)
#[tauri::command(async)]
fn git_diff_worktree(
    path: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<sweb::diff::WorktreeDiff, GitError> {
    let _guard = state.git_lock.lock().unwrap();
    if !git_versioning_enabled(app)? {
        return Err(GitError::GitDisabled);
    }
    let root = PathBuf::from(&path);
    ensure_story_repo(&root)?;
    let mut cache = state.git_status_cache.lock().unwrap();
    sweb::diff::diff_worktree(&root, &mut cache)
}

// Holt einen einzelnen Eintrag auf einen früheren Stand zurück
// (sweb::versioning::restore_entry) — wie git_restore eine bewusste
// Nutzeraktion, also Fehler statt No-op und nicht während eines Chat-Turns.
#[tauri::command(async)]
fn git_restore_entry(
    path: String,
    commit_id: String,
    file_path: String,
    entity_id: String,
    title: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<sweb::versioning::CommitSummary>, GitError> {
    let _guard = state.git_lock.lock().unwrap();
    if !git_versioning_enabled(app)? {
        return Err(GitError::GitDisabled);
    }
    if state.chat_running.load(Ordering::Relaxed) {
        return Err(GitError::GitRestoreChatRunning);
    }
    let root = PathBuf::from(&path);
    ensure_story_repo(&root)?;
    let result = sweb::versioning::restore_entry(&root, &commit_id, &file_path, &entity_id, &title);
    invalidate_entity_cache(&state);
    result
}

// Gibt es Änderungen seit dem letzten Commit? None = Versionierung aus (die
// UI blendet die Anzeige dann aus).
#[tauri::command(async)]
fn git_has_changes(
    path: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<bool>, GitError> {
    let _guard = state.git_lock.lock().unwrap();
    if !git_versioning_enabled(app)? {
        return Ok(None);
    }
    let root = PathBuf::from(&path);
    state.git_status_cache.lock().unwrap().has_changes(&root)
        .map(Some)
        .map_err(|detail| GitError::GitStatusFailed { detail })
}

// Setzt den Story-Ordner auf einen früheren Checkpoint zurück (siehe
// sweb::versioning::restore_snapshot) — vom "Wiederherstellen"-Button neben
// einer Chat-Nachricht ausgelöst. Anders als git_init_story/git_checkpoint
// meldet dies einen Fehler statt still no-opzugehen, wenn Versionierung
// deaktiviert ist: das ist eine bewusste Nutzeraktion, kein Hintergrund-Job,
// ein stilles Nichtstun sähe für den Nutzer nach einem Bug aus.
#[tauri::command(async)]
fn git_restore(
    path: String,
    commit_id: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<sweb::versioning::CommitSummary>, GitError> {
    let _guard = state.git_lock.lock().unwrap();
    if !git_versioning_enabled(app)? {
        return Err(GitError::GitDisabled);
    }
    if state.chat_running.load(Ordering::Relaxed) {
        return Err(GitError::GitRestoreChatRunning);
    }
    let root = PathBuf::from(&path);
    ensure_story_repo(&root)?;
    let result = sweb::versioning::restore_snapshot(&root, &commit_id);
    // Der Restore schreibt Dateien direkt aus den Git-Objekten, an writer:: vorbei
    // -- der Entity-Cache muss trotzdem verworfen werden, sonst zeigt der
    // nächste Read weiterhin den Vor-Restore-Stand.
    invalidate_entity_cache(&state);
    result
}

// Was die Umstellung der Szenendateien täte, ohne etwas zu ändern.
#[tauri::command(async)]
fn preview_scene_migration(path: String) -> sweb::scene_format::Preview {
    sweb::scene_format::preview(&PathBuf::from(&path))
}

// Stellt die Szenendateien um (sweb::scene_format::migrate_story). Nur mit
// eingeschalteter Versionierung: der Sicherungspunkt davor ist der Weg zurück.
#[tauri::command(async)]
fn migrate_scenes(
    path: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<sweb::versioning::CommitSummary>, sweb::scene_format::MigrationError> {
    let _guard = state.git_lock.lock().unwrap();
    if !git_versioning_enabled(app)? {
        return Err(GitError::GitDisabled.into());
    }
    if state.chat_running.load(Ordering::Relaxed) {
        return Err(GitError::GitRestoreChatRunning.into());
    }
    let result = sweb::scene_format::migrate_story(&PathBuf::from(&path));
    invalidate_entity_cache(&state);
    result
}

// Zeigt, was sich zwischen zwei Checkpoints geändert hat (siehe
// sweb::diff::diff_commits) — vom "N Entitäten geändert"-Aufklapper neben
// einer Chat-Nachricht ausgelöst, sobald deren Vorher/Nachher-Checkpoints
// beide feststehen. Anders als git_checkpoint/git_restore KEINE git_lock:
// beide Commit-IDs sind zu diesem Zeitpunkt bereits vollständig geschriebene,
// abgeschlossene Checkpoints (reines Lesen, HEAD/Index werden nie berührt),
// kann also nicht mit deren Schreibzugriffen kollidieren.
#[tauri::command(async)]
fn git_diff_turn(
    path: String,
    before: String,
    after: String,
    app: tauri::AppHandle,
) -> Result<Vec<sweb::diff::EntityDiff>, GitError> {
    if !git_versioning_enabled(app)? {
        return Err(GitError::GitDisabled);
    }
    sweb::diff::diff_commits(&PathBuf::from(&path), &before, &after)
}

// Baut die Tauri-App. `run()` ist der Einstiegspunkt, den main.rs aufruft.
pub fn run() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        // Das Dialog-Plugin registrieren (für den nativen Ordner-Dialog).
        .plugin(tauri_plugin_dialog::init());

    // Nur mit `--features wdio-test` (siehe Cargo.toml): startet einen
    // eingebetteten WebDriver-Server für groundwork-th's Testläufe. Im
    // normalen Build weder verlinkt noch aktiv.
    #[cfg(feature = "wdio-test")]
    {
        builder = builder.plugin(tauri_plugin_wdio_webdriver::init());
    }

    builder
        // Den App-Zustand bereitstellen (anfangs kein Story-Ordner gewählt).
        .manage(AppState {
            story_path: Mutex::new(None),
            image_pools: Mutex::new(HashMap::new()),
            entity_cache: Mutex::new(sweb::cache::EntityCache::new()),
            watcher: Mutex::new(None),
            image_pool_path: Mutex::new(None),
            image_watcher: Mutex::new(None),
            running: AtomicBool::new(true),
            git_lock: Mutex::new(()),
            git_status_cache: Mutex::new(sweb::versioning::StatusCache::default()),
            chat_sessions_lock: Mutex::new(()),
            chat_running: AtomicBool::new(false),
            active_chat_run: Mutex::new(None),
        })
        // Die Commands registrieren, damit die Web-UI sie aufrufen kann.
        .invoke_handler(tauri::generate_handler![
            open_story,
            create_story,
            load_story,
            scenes_with_character,
            full_timeline,
            timeline_issues,
            create_event,
            update_event,
            delete_event,
            update_entity,
            update_entity_body,
            update_entities_batch,
            create_entity,
            create_chapter,
            create_document,
            delete_entity,
            create_scene,
            delete_scene,
            rename_scene,
            split_scene,
            replace_scene_texts,
            list_images,
            resolve_image,
            copy_image_to_story,
            pick_and_import_image,
            speak,
            speech_models,
            load_cull_data,
            reveal_image,
            load_image_frames,
            set_image_frame,
            load_image_notes,
            set_image_note,
            suggest_cull_database,
            load_cull_choices,
            send_to_cull,
            sync_cull_usage,
            import_image_bytes,
            list_story_images,
            pick_image_pool,
            pick_folder,
            load_settings,
            save_settings,
            resolve_agent_story_path,
            resolve_agent_path,
            list_chat_sessions,
            save_chat_session,
            delete_chat_session,
            start_chat,
            stop_chat,
            git_init_story,
            git_checkpoint,
            git_commit_manual,
            git_has_changes,
            git_restore,
            preview_scene_migration,
            migrate_scenes,
            git_diff_turn,
            git_log,
            git_diff_worktree,
            git_restore_entry,
            tablet::tablet_status,
            tablet::tablet_enable,
            tablet::tablet_new_code,
            tablet::tablet_cancel_code,
            tablet::tablet_remove_device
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
            // Without it, the app itself still works.
            if let Err(error) = tablet::setup(app.handle()) {
                eprintln!("Tablet-Zugang nicht verfügbar: {error}");
            }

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
                {
                    let _old = state.image_watcher.lock().unwrap().take();
                }
                std::process::exit(0);
            }
        });
}

// Die Watcher-Schleife. Beobachtet den aktuellen Story-Ordner UND den
// aktuellen Bild-Pool-Ordner, und zieht jeweils um, wenn sich der gewählte
// Ordner ändert. Die aktuellen Watcher leben im AppState (`state.watcher`,
// `state.image_watcher`); beim Ordnerwechsel wird der alte Watcher gedroppt
// und ein neuer gestartet. So gibt es keine akkumulierenden Watcher-Threads.
fn watcher_loop(handle: tauri::AppHandle) {
    let mut current: Option<PathBuf> = None;
    let mut current_pool: Option<PathBuf> = None;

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
                let watched_root = path.clone();
                match watcher::spawn_watcher_batch(path.clone(), move |changed_paths| {
                    let state = h.state::<AppState>();
                    let mut cache = state.entity_cache.lock().unwrap();
                    if changed_paths.iter().any(|path| path == &watched_root) {
                        cache.invalidate();
                    } else {
                        for path in changed_paths { cache.patch_path(&watched_root, path); }
                    }
                    drop(cache);
                    let _ = h.emit("story-changed", "story files changed");
                    tablet::story_changed(&h);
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
            tablet::story_changed(&handle);
        }

        let wanted_pool = state.image_pool_path.lock().unwrap().clone();

        if wanted_pool != current_pool {
            {
                let _old = state.image_watcher.lock().unwrap().take();
            }

            if let Some(path) = &wanted_pool {
                let h = handle.clone();
                let watched_pool = path.clone();
                match watcher::spawn_watcher_filtered(
                    path.clone(),
                    sweb::images::is_image_file,
                    move |_p| {
                        // Gecachten Pool-Index verwerfen, damit der nächste
                        // list_images/resolve_image-Aufruf neu scannt.
                        let s = h.state::<AppState>();
                        invalidate_pool(&s, &watched_pool);
                        let _ = h.emit("image-pool-changed", "image pool changed");
                    },
                ) {
                    Ok(w) => {
                        *state.image_watcher.lock().unwrap() = Some(w);
                    }
                    Err(err) => {
                        eprintln!("Bild-Pool-Watcher konnte nicht starten: {err}");
                    }
                }
            }
            current_pool = wanted_pool;
        }

        std::thread::sleep(std::time::Duration::from_millis(500));
    }

    // Aufräumen: letzte Watcher fallenlassen, damit ihre Threads beendet werden.
    let state = handle.state::<AppState>();
    {
        let _old = state.watcher.lock().unwrap().take();
    }
    {
        let _old = state.image_watcher.lock().unwrap().take();
    }
}

#[cfg(test)]
mod pool_index_tests {
    use super::*;

    #[test]
    fn concurrent_requests_share_one_scan_and_invalidation_rebuilds() {
        tauri::async_runtime::block_on(async {
            let slot = Arc::new(PoolSlot::default());
            let scans = Arc::new(AtomicU64::new(0));
            let mut requests = Vec::new();
            for _ in 0..10 {
                let slot = slot.clone();
                let scans = scans.clone();
                requests.push(tauri::async_runtime::spawn(async move {
                    slot.get_or_scan(move || {
                        scans.fetch_add(1, Ordering::Relaxed);
                        std::thread::sleep(Duration::from_millis(30));
                        Ok(ImagePool { index: HashMap::new() })
                    }, "/path/to/pool".into()).await.unwrap()
                }));
            }
            let first = requests.remove(0).await.unwrap();
            for request in requests {
                assert!(Arc::ptr_eq(&first, &request.await.unwrap()));
            }
            assert_eq!(scans.load(Ordering::Relaxed), 1);

            slot.revision.fetch_add(1, Ordering::AcqRel);
            let rebuilt = slot.get_or_scan(
                || Ok(ImagePool { index: HashMap::new() }),
                "/path/to/pool".into(),
            ).await.unwrap();
            assert!(!Arc::ptr_eq(&first, &rebuilt));
        });
    }
}

#[cfg(test)]
mod connection_error_tests {
    use super::*;

    #[test]
    fn maps_paths_by_prefix_only() {
        let mappings = vec![
            PathMapping { host: "".into(), container: "/x".into() },
            PathMapping { host: "/Users/u/Documents/Programming".into(), container: "/workspace/programming/".into() },
        ];
        assert_eq!(
            map_agent_path(&mappings, "/Users/u/Documents/Programming/cull/data/images/ab.png").as_deref(),
            Some("/workspace/programming/cull/data/images/ab.png")
        );
        assert_eq!(map_agent_path(&mappings, "/Users/u/Documents/Programming").as_deref(), Some("/workspace/programming"));
        assert_eq!(map_agent_path(&mappings, "/Users/u/Documents/ProgrammingOld/a.png"), None);
        assert_eq!(map_agent_path(&mappings, "/Users/u/Pictures/a.png"), None);
    }

    #[test]
    fn invalid_settings_do_not_expose_json_values() {
        let path = std::env::temp_dir().join(format!("sweb-settings-error-{}.json", std::process::id()));
        std::fs::write(&path, r#"{"git_versioning_enabled":"example-secret"}"#).unwrap();
        let result = read_settings_file(&path);
        std::fs::remove_file(path).unwrap();
        let Err(error) = result else { panic!("expected invalid settings") };
        let json = serde_json::to_value(error).unwrap();
        assert_eq!(json["code"], "settings_invalid");
        assert!(!json.to_string().contains("example-secret"));
    }

    #[test]
    fn chat_error_uses_safe_details_and_structured_http_status() {
        let error = map_ureq_error(ureq::Error::StatusCode(503));
        assert_eq!(
            serde_json::to_value(error).unwrap(),
            serde_json::json!({ "code": "chat_http", "status": 503 }),
        );
        let invalid = map_ureq_error(ureq::Error::BadUri("example-secret".into()));
        assert_eq!(
            serde_json::to_value(invalid).unwrap(),
            serde_json::json!({ "code": "chat_invalid_address" }),
        );
    }
}
