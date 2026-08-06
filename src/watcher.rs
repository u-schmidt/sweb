use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

// ============ Datei-Watcher ============
// Beobachtet einen Story-Ordner rekursiv auf .md-Datei-Änderungen.
// Bei jeder Änderung (Create/Modify/Remove) wird `on_change` aufgerufen.
//
// Warum ein Watcher statt Polling? Kernprinzip #5: ein lokaler, immer-laufender
// Prozess, der LIVE auf Dateiänderung reagiert. `notify` nutzt darunter das
// native OS-Event-System (inotify auf Linux, FSEvents auf macOS) — kein
// Polling-Loop, keine Verzögerung.
//
// Debounce: Ein einzelner Save in einem Editor feuert oft mehrere Events
// (Create + Modify + Modify). Wir sammeln Events kurz und rufen den Callback
// erst auf, wenn eine Weile nichts mehr kam. So wird der Graph nicht bei jedem
// Zwischen-Event neu gebaut.

// Wie lange wir nach dem letzten Event warten, bevor wir den Callback aufrufen.
const DEBOUNCE: Duration = Duration::from_millis(300);

// Beobachtet `root` rekursiv. `on_change` wird bei jeder .md-Änderung aufgerufen
// (mit dem Pfad der geänderten Datei). Läuft, bis der Prozess beendet wird.
pub fn watch(root: &Path, on_change: impl Fn(&Path) + Send + 'static) -> notify::Result<()> {
    // Channel: notify liefert Events über einen Sender, wir empfangen sie hier.
    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();

    // RecommendedWatcher = die beste verfügbare Backend-Implementierung
    // (inotify/FSEvents/...). Der Sender wird in den Watcher geklont.
    let mut watcher = RecommendedWatcher::new(tx, Config::default())?;
    watcher.watch(root, RecursiveMode::Recursive)?;

    println!("Watcher läuft auf: {}", root.display());
    println!("(Strg+C zum Beenden)\n");

    // Der Empfänger-Loop. Wir sammeln Events und debouncen.
    let mut pending: Option<std::path::PathBuf> = None;
    loop {
        // Warten auf das nächste Event ODER auf den Debounce-Timeout.
        match rx.recv_timeout(DEBOUNCE) {
            Ok(Ok(event)) => {
                // Nur .md-Dateien interessieren uns.
                if let Some(path) = relevant_path(&event) {
                    pending = Some(path);
                }
            }
            Ok(Err(err)) => {
                // Einzelnes Event-Fehler (z.B. Datei weg) — nicht fatal.
                eprintln!("Watcher-Fehler: {err}");
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                // Nichts kam in DEBOUNCE — wenn was pending ist, feuern.
                if let Some(path) = pending.take() {
                    on_change(&path);
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                // Sender weg = Watcher beendet. Wir beenden auch.
                break;
            }
        }
    }
    Ok(())
}

// Filtert ein notify-Event auf eine relevante .md-Datei.
// Gibt Some(path) zurück, wenn es eine .md-Datei ist, die erstellt, geändert
// oder gelöscht wurde. Ignoriert Verzeichnisse und Nicht-Markdown-Dateien.
fn relevant_path(event: &Event) -> Option<std::path::PathBuf> {
    // Nur Create/Modify/Remove — ignorieren z.B. Access-Events.
    let relevant = matches!(
        event.kind,
        EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
    );
    if !relevant {
        return None;
    }

    // Der erste Pfad des Events (bei Rename sind es zwei).
    let path = event.paths.first()?;
    // Nur .md-Dateien, keine Verzeichnisse.
    if path.extension().map(|e| e == "md").unwrap_or(false) {
        Some(path.clone())
    } else {
        None
    }
}
