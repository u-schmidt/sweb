use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::{Path, PathBuf};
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

// Hält einen laufenden Watcher + seinen Empfänger-Thread.
// Wird gedroppt, wenn der Ordner wechselt — das beendet den Thread sauber,
// weil der notify-Watcher seinen Sender schließt.
pub struct ManagedWatcher {
    watcher: Option<RecommendedWatcher>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Drop for ManagedWatcher {
    fn drop(&mut self) {
        // WICHTIG: erst den notify-Watcher droppen. Das schließt den Sender,
        // woraufhin der Empfänger-Thread ein `Disconnected` bekommt und sich
        // selbst beendet. Erst DANN joinen — sonst wartet join() ewig auf einen
        // Thread, der nie endet (Deadlock beim Shutdown).
        self.watcher.take();
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

// Startet einen rekursiven Watcher auf `root` und ruft `on_change` bei jeder
// relevanten .md-Änderung auf. Der zurückgegebene `ManagedWatcher` lebt so lange
// wie nötig; beim Drop stoppt der Thread.
pub fn spawn_watcher(
    root: PathBuf,
    on_change: impl Fn(&Path) + Send + 'static,
) -> notify::Result<ManagedWatcher> {
    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();

    let mut watcher = RecommendedWatcher::new(tx, Config::default())?;
    watcher.watch(&root, RecursiveMode::Recursive)?;

    let thread = std::thread::spawn(move || {
        let mut pending: Option<PathBuf> = None;
        loop {
            match rx.recv_timeout(DEBOUNCE) {
                Ok(Ok(event)) => {
                    if let Some(path) = relevant_path(&event) {
                        pending = Some(path);
                    }
                }
                Ok(Err(err)) => {
                    eprintln!("Watcher-Fehler: {err}");
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if let Some(path) = pending.take() {
                        on_change(&path);
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    break;
                }
            }
        }
    });

    Ok(ManagedWatcher {
        watcher: Some(watcher),
        thread: Some(thread),
    })
}

// Legacy-Funktion: blockiert, bis der Prozess beendet wird. Wird in der CLI
// verwendet (cargo run im Root), nicht in Tauri.
pub fn watch(root: &Path, on_change: impl Fn(&Path) + Send + 'static) -> notify::Result<()> {
    let w = spawn_watcher(root.to_path_buf(), on_change)?;
    // Blockieren, bis der Watcher zerstört wird (d.h. nie in der CLI).
    drop(w);
    Ok(())
}

// Filtert ein notify-Event auf eine relevante .md-Datei.
// Gibt Some(path) zurück, wenn es eine .md-Datei ist, die erstellt, geändert
// oder gelöscht wurde. Ignoriert Verzeichnisse und Nicht-Markdown-Dateien.
fn relevant_path(event: &Event) -> Option<PathBuf> {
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    // Beweis-Test für den Shutdown-Deadlock: Ein ManagedWatcher muss beim Drop
    // seinen Empfänger-Thread beenden. Vor dem Fix wartete drop() ewig auf den
    // Thread (join vor dem Watcher-Drop), was die App beim Schließen einfror.
    // Dieser Test schlägt fehl (Timeout), wenn drop() nicht zurückkehrt.
    #[test]
    fn watcher_drop_beendet_thread() {
        let dir = std::env::temp_dir().join(format!("sweb-watcher-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let w = spawn_watcher(dir.clone(), |_| {}).expect("Watcher starten");

        // drop() in einem eigenen Thread ausführen und mit Timeout prüfen,
        // dass es zurückkehrt (kein Deadlock). Der Test-Thread selbst darf
        // nicht blockieren, sonst hängt die Test-Suite.
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            drop(w);
            let _ = tx.send(());
        });

        let start = Instant::now();
        let dropped = rx.recv_timeout(Duration::from_secs(2)).is_ok();
        let elapsed = start.elapsed();

        std::fs::remove_dir_all(&dir).ok();
        assert!(dropped, "drop() kehrte nicht zurück (Deadlock beim Shutdown)");
        assert!(
            elapsed < Duration::from_secs(2),
            "drop() brauchte zu lange: {elapsed:?}"
        );
    }
}
