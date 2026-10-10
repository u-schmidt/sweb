use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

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
    spawn_watcher_filtered(root, is_markdown_file, on_change)
}

// Wie `spawn_watcher`, aber mit austauschbarem Relevanz-Filter statt der fest
// verdrahteten .md-Prüfung. So nutzt derselbe Watcher-Mechanismus auch andere
// Dateitypen (z.B. den externen Bild-Pool-Ordner).
pub fn spawn_watcher_filtered(
    root: PathBuf,
    is_relevant: impl Fn(&Path) -> bool + Send + 'static,
    on_change: impl Fn(&Path) + Send + 'static,
) -> notify::Result<ManagedWatcher> {
    spawn_watcher_batch_filtered(root, is_relevant, move |paths| {
        for path in paths {
            on_change(path);
        }
    })
}

/// One callback for the entire debounced burst. The root path is a full-rescan
/// marker for directory moves/removals, missed events and watcher errors.
pub fn spawn_watcher_batch(
    root: PathBuf,
    on_change: impl Fn(&[PathBuf]) + Send + 'static,
) -> notify::Result<ManagedWatcher> {
    spawn_watcher_batch_filtered(root, is_markdown_file, on_change)
}

fn spawn_watcher_batch_filtered(
    root: PathBuf,
    is_relevant: impl Fn(&Path) -> bool + Send + 'static,
    on_change: impl Fn(&[PathBuf]) + Send + 'static,
) -> notify::Result<ManagedWatcher> {
    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
    let mut watcher = RecommendedWatcher::new(tx, Config::default())?;
    watcher.watch(&root, RecursiveMode::Recursive)?;
    let thread = std::thread::spawn(move || process_events(rx, &root, &is_relevant, &on_change));
    Ok(ManagedWatcher {
        watcher: Some(watcher),
        thread: Some(thread),
    })
}

fn process_events(
    rx: mpsc::Receiver<notify::Result<Event>>,
    root: &Path,
    is_relevant: &impl Fn(&Path) -> bool,
    on_change: &impl Fn(&[PathBuf]),
) {
    let canonical_root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let mut pending = BTreeSet::new();
    let mut first = None;
    let mut last = Instant::now();
    loop {
        // A busy producer must not postpone delivery indefinitely.
        if first.is_some_and(|start: Instant| start.elapsed() >= Duration::from_secs(1)) {
            let paths: Vec<_> = std::mem::take(&mut pending).into_iter().collect();
            on_change(&paths);
            first = None;
        }
        let timeout = first
            .map(|start: Instant| {
                DEBOUNCE
                    .saturating_sub(last.elapsed())
                    .min(Duration::from_secs(1).saturating_sub(start.elapsed()))
            })
            .unwrap_or(DEBOUNCE);
        match rx.recv_timeout(timeout) {
            Ok(event) => {
                match event {
                    Ok(mut event) => {
                        for path in &mut event.paths {
                            *path = event_path(root, &canonical_root, path);
                        }
                        if event.need_rescan() || directory_change(&event) {
                            pending.insert(root.to_path_buf());
                        }
                        pending.extend(relevant_paths(&event, is_relevant));
                    }
                    Err(error) => {
                        eprintln!("Watcher-Fehler: {error}");
                        pending.insert(root.to_path_buf());
                    }
                }
                if !pending.is_empty() {
                    first.get_or_insert_with(Instant::now);
                    last = Instant::now();
                }
            }
            Err(error) => {
                if !pending.is_empty() {
                    let paths: Vec<_> = std::mem::take(&mut pending).into_iter().collect();
                    on_change(&paths);
                    first = None;
                }
                if matches!(error, mpsc::RecvTimeoutError::Disconnected) {
                    break;
                }
            }
        }
    }
}

// OS notifications may canonicalize symlinked root aliases (e.g. /var on macOS).
// Cache entries use the selected root spelling; keep event identities in that namespace.
fn event_path(root: &Path, canonical_root: &Path, path: &Path) -> PathBuf {
    match path.strip_prefix(canonical_root) {
        Ok(relative) => root.join(relative),
        Err(_) => path.to_path_buf(),
    }
}

fn directory_change(event: &Event) -> bool {
    use notify::event::{CreateKind, ModifyKind, RemoveKind};
    match event.kind {
        EventKind::Any | EventKind::Other => true,
        EventKind::Create(CreateKind::Folder) | EventKind::Remove(RemoveKind::Folder) => true,
        EventKind::Create(CreateKind::Any) | EventKind::Remove(RemoveKind::Any) => {
            // Unknown file/directory type: a rescan also catches removed directories named *.md.
            event.paths.iter().any(|path| !internal_temporary(path))
        }
        EventKind::Modify(ModifyKind::Name(_) | ModifyKind::Any) => {
            event.paths.iter().any(|path| path.is_dir())
                || (!event.paths.iter().any(|path| is_markdown_file(path))
                    && event.paths.iter().any(|path| !internal_temporary(path)))
        }
        _ => false,
    }
}

fn internal_temporary(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with(".sweb-write-") || name.starts_with(".sweb-recovery-"))
}

fn is_markdown_file(path: &Path) -> bool {
    path.extension().map(|e| e == "md").unwrap_or(false)
}

// Legacy-Funktion: blockiert, bis der Prozess beendet wird. Wird in der CLI
// verwendet (cargo run im Root), nicht in Tauri.
pub fn watch(root: &Path, on_change: impl Fn(&Path) + Send + 'static) -> notify::Result<()> {
    let w = spawn_watcher(root.to_path_buf(), on_change)?;
    // Blockieren, bis der Watcher zerstört wird (d.h. nie in der CLI).
    drop(w);
    Ok(())
}

// Filtert ein notify-Event auf eine relevante Datei (laut `is_relevant`).
// Gibt Some(path) zurück, wenn die Datei erstellt, geändert oder gelöscht
// wurde. Ignoriert Verzeichnisse und alles, was `is_relevant` ablehnt.
fn relevant_paths(event: &Event, is_relevant: &impl Fn(&Path) -> bool) -> Vec<PathBuf> {
    if !matches!(
        event.kind,
        EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
    ) {
        return vec![];
    }
    event
        .paths
        .iter()
        .filter(|path| is_relevant(path))
        .cloned()
        .collect()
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
        assert!(
            dropped,
            "drop() kehrte nicht zurück (Deadlock beim Shutdown)"
        );
        assert!(
            elapsed < Duration::from_secs(2),
            "drop() brauchte zu lange: {elapsed:?}"
        );
    }

    // Beweis-Test für den austauschbaren Relevanz-Filter (Grundlage für das
    // Beobachten des Bild-Pool-Ordners): `relevant_path` muss eine Datei, die
    // der Filter akzeptiert, durchlassen, und eine, die er ablehnt, verwerfen.
    // Testet die reine Filter-Logik direkt (ohne echten OS-Watcher/FSEvents),
    // da FSEvents-Timing über viele Tests im selben Prozess hinweg flaky ist
    // (siehe `watcher_drop_beendet_thread`, der aus demselben Grund nur den
    // Drop testet, nicht das tatsächliche Event-Feuern).
    #[test]
    fn relevant_path_respektiert_relevanz_filter() {
        let is_png = |p: &Path| p.extension().map(|e| e == "png").unwrap_or(false);

        let png_event = Event {
            kind: EventKind::Create(notify::event::CreateKind::File),
            paths: vec![PathBuf::from("/pool/bild.png")],
            attrs: Default::default(),
        };
        let txt_event = Event {
            kind: EventKind::Create(notify::event::CreateKind::File),
            paths: vec![PathBuf::from("/pool/notiz.txt")],
            attrs: Default::default(),
        };
        let access_event = Event {
            kind: EventKind::Access(notify::event::AccessKind::Read),
            paths: vec![PathBuf::from("/pool/bild.png")],
            attrs: Default::default(),
        };

        assert_eq!(
            relevant_paths(&png_event, &is_png),
            vec![PathBuf::from("/pool/bild.png")]
        );
        assert_eq!(relevant_paths(&txt_event, &is_png), Vec::<PathBuf>::new());
        assert_eq!(
            relevant_paths(&access_event, &is_png),
            Vec::<PathBuf>::new(),
            "Access-Events sind nie relevant, auch bei passender Endung"
        );
    }
    #[test]
    fn burst_delivers_every_path_and_both_rename_ends() {
        let (tx, rx) = mpsc::channel();
        tx.send(Ok(Event::new(EventKind::Modify(
            notify::event::ModifyKind::Name(notify::event::RenameMode::Both),
        ))
        .add_path(PathBuf::from("old.md"))
        .add_path(PathBuf::from("new.md"))))
            .unwrap();
        tx.send(Ok(Event::new(EventKind::Create(
            notify::event::CreateKind::File,
        ))
        .add_path(PathBuf::from("other.md"))))
            .unwrap();
        tx.send(Ok(Event::new(EventKind::Modify(
            notify::event::ModifyKind::Data(notify::event::DataChange::Any),
        ))
        .add_path(PathBuf::from("other.md"))))
            .unwrap();
        drop(tx);
        let batches = std::sync::Mutex::new(Vec::new());
        process_events(rx, Path::new("root"), &is_markdown_file, &|paths| {
            batches.lock().unwrap().push(paths.to_vec())
        });
        assert_eq!(
            *batches.lock().unwrap(),
            vec![vec![
                PathBuf::from("new.md"),
                PathBuf::from("old.md"),
                PathBuf::from("other.md")
            ]]
        );
    }
    #[test]
    fn atomic_rename_from_temporary_file_delivers_destination() {
        let event = Event::new(EventKind::Modify(notify::event::ModifyKind::Name(
            notify::event::RenameMode::Both,
        )))
        .add_path(PathBuf::from(".sweb-write-1"))
        .add_path(PathBuf::from("scene.md"));
        assert!(!directory_change(&event));
        assert_eq!(
            relevant_paths(&event, &is_markdown_file),
            vec![PathBuf::from("scene.md")]
        );
    }
    #[test]
    fn directory_removal_and_watcher_errors_request_full_rescan() {
        let (tx, rx) = mpsc::channel();
        tx.send(Ok(Event::new(EventKind::Remove(
            notify::event::RemoveKind::Folder,
        ))
        .add_path(PathBuf::from("Scenes"))))
            .unwrap();
        tx.send(Err(notify::Error::generic("missed event")))
            .unwrap();
        drop(tx);
        let batches = std::sync::Mutex::new(Vec::new());
        process_events(rx, Path::new("root"), &is_markdown_file, &|paths| {
            batches.lock().unwrap().push(paths.to_vec())
        });
        assert_eq!(*batches.lock().unwrap(), vec![vec![PathBuf::from("root")]]);
    }
    #[test]
    fn burst_updates_entire_cache_before_notifying() {
        let root = std::env::temp_dir().join(format!("sweb-watcher-cache-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let a = root.join("a.md");
        let b = root.join("b.md");
        let renamed = root.join("new.md");
        std::fs::write(&a, "---\ntype: character\nid: a\ntitle: Old A\n---\n").unwrap();
        std::fs::write(&b, "---\ntype: character\nid: b\ntitle: Old B\n---\n").unwrap();
        let cache = std::sync::Mutex::new(crate::cache::EntityCache::new());
        cache.lock().unwrap().get_or_load(&root);
        std::fs::rename(&a, &renamed).unwrap();
        std::fs::write(&b, "---\ntype: character\nid: b\ntitle: New B\n---\n").unwrap();
        let (tx, rx) = mpsc::channel();
        tx.send(Ok(Event::new(EventKind::Modify(
            notify::event::ModifyKind::Name(notify::event::RenameMode::Both),
        ))
        .add_path(a.clone())
        .add_path(renamed.clone())))
            .unwrap();
        tx.send(Ok(Event::new(EventKind::Modify(
            notify::event::ModifyKind::Data(notify::event::DataChange::Any),
        ))
        .add_path(b.clone())))
            .unwrap();
        drop(tx);
        process_events(rx, &root, &is_markdown_file, &|paths| {
            let mut cache = cache.lock().unwrap();
            for path in paths {
                cache.patch_path(&root, path);
            }
            let loaded = cache.get_or_load(&root);
            assert_eq!(loaded.len(), 2);
            assert!(loaded.iter().all(|entry| entry.path != a));
            assert!(loaded.iter().any(|entry| entry.path == renamed));
            assert!(loaded.iter().any(|entry| entry.entity.title() == "New B"));
        });
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn continuous_events_deliver_before_producer_stops() {
        let (tx, rx) = mpsc::channel();
        let (delivered, batches) = mpsc::channel();
        let thread = std::thread::spawn(move || {
            process_events(rx, Path::new("root"), &is_markdown_file, &|paths| {
                delivered.send(paths.to_vec()).unwrap();
            });
        });
        let producer = std::thread::spawn(move || {
            for _ in 0..16 {
                tx.send(Ok(Event::new(EventKind::Create(
                    notify::event::CreateKind::File,
                ))
                .add_path(PathBuf::from("a.md"))))
                    .unwrap();
                std::thread::sleep(Duration::from_millis(100));
            }
        });
        let first = batches.recv_timeout(Duration::from_millis(1400)).unwrap();
        assert_eq!(first, vec![PathBuf::from("a.md")]);
        producer.join().unwrap();
        thread.join().unwrap();
    }
    #[test]
    fn canonical_notifications_use_the_cache_root_spelling() {
        assert_eq!(
            event_path(
                Path::new("/var/story"),
                Path::new("/private/var/story"),
                Path::new("/private/var/story/Scenes/a.md")
            ),
            PathBuf::from("/var/story/Scenes/a.md")
        );
        assert_eq!(
            event_path(
                Path::new("/var/story"),
                Path::new("/private/var/story"),
                Path::new("/private/var/story-other/a.md")
            ),
            PathBuf::from("/private/var/story-other/a.md")
        );
    }
}
