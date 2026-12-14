//! In-place writes. A save keeps the file itself, so its attributes, creation date, links and
//! identity for sync clients survive, and it needs nothing beyond plain file I/O: no rename over
//! the target and no hard links. This was verified on APFS, exFAT and FAT32; network shares and
//! synced folders are untested. No temporary or recovery files are created in the story folder.
//!
//! The cost: a crash or power loss in the middle of a write can leave that one file with mixed
//! old and new content. A write that fails (for example on a full disk) restores the original.
use std::fs::{self, File, OpenOptions};
use std::io::{self, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

static WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn lock_writes() -> io::Result<std::sync::MutexGuard<'static, ()>> {
    WRITE_LOCK
        .lock()
        .map_err(|_| io::Error::other("Write lock poisoned"))
}

// Some network and removable filesystems do not implement fsync; the data is written regardless.
fn sync(file: &File) -> io::Result<()> {
    match file.sync_all() {
        Err(e) if matches!(e.kind(), io::ErrorKind::Unsupported | io::ErrorKind::InvalidInput) => Ok(()),
        result => result,
    }
}

// Overwrite from the start and trim afterwards: the file is never empty in between.
fn put(file: &mut File, bytes: &[u8]) -> io::Result<()> {
    file.seek(SeekFrom::Start(0))?;
    file.write_all(bytes)?;
    file.set_len(bytes.len() as u64)?;
    sync(file)
}

fn overwrite(path: &Path, original: &[u8], replacement: &[u8]) -> io::Result<()> {
    overwrite_with(path, original, replacement, put)
}

fn overwrite_with(
    path: &Path,
    original: &[u8],
    replacement: &[u8],
    attempt: impl FnOnce(&mut File, &[u8]) -> io::Result<()>,
) -> io::Result<()> {
    if !fs::metadata(path)?.is_file() {
        return Err(io::Error::other("Ziel ist keine reguläre Datei"));
    }
    let mut file = OpenOptions::new().write(true).open(path)?;
    if let Err(error) = attempt(&mut file, replacement) {
        // The original needs no more space than it already had, so this also works on a full disk.
        return Err(match put(&mut file, original) {
            Ok(()) => io::Error::new(
                error.kind(),
                format!("{error}; der ursprüngliche Inhalt wurde wiederhergestellt"),
            ),
            Err(restore) => io::Error::new(
                error.kind(),
                format!("{error}; Wiederherstellung fehlgeschlagen ({restore}), die Datei ist möglicherweise unvollständig"),
            ),
        });
    }
    Ok(())
}

// Exclusive creation: never overwrites a file that appeared in the meantime.
fn create_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
    if let Err(error) = file.write_all(bytes).and_then(|_| sync(&file)) {
        drop(file);
        let _ = fs::remove_file(path);
        return Err(error);
    }
    // Best effort: make the new directory entry durable where the filesystem supports it.
    #[cfg(unix)]
    if let Some(parent) = path.parent() {
        let _ = File::open(parent).and_then(|dir| dir.sync_all());
    }
    Ok(())
}

pub(crate) fn write(path: impl AsRef<Path>, bytes: impl AsRef<[u8]>) -> io::Result<()> {
    let _lock = lock_writes()?;
    let (path, bytes) = (path.as_ref(), bytes.as_ref());
    match fs::read(path) {
        Ok(original) if original == bytes => Ok(()),
        Ok(original) => overwrite(path, &original, bytes),
        Err(e) if e.kind() == io::ErrorKind::NotFound => create_new(path, bytes),
        Err(e) => Err(e),
    }
}

pub(crate) fn create(path: impl AsRef<Path>, bytes: impl AsRef<[u8]>) -> io::Result<()> {
    let _lock = lock_writes()?;
    create_new(path.as_ref(), bytes.as_ref())
}

// Serializes Sweb writes and compares the file again immediately before writing.
pub(crate) fn write_if_unchanged(
    path: &Path,
    original: &[u8],
    replacement: &[u8],
) -> io::Result<bool> {
    write_if_unchanged_with(path, original, replacement, || {})
}

// Removes a file only if it still holds `original`.
pub(crate) fn remove_if_unchanged(path: &Path, original: &[u8]) -> io::Result<bool> {
    let _lock = lock_writes()?;
    if fs::read(path)? != original {
        return Ok(false);
    }
    fs::remove_file(path)?;
    Ok(true)
}

fn write_if_unchanged_with(
    path: &Path,
    original: &[u8],
    replacement: &[u8],
    before_check: impl FnOnce(),
) -> io::Result<bool> {
    let _lock = lock_writes()?;
    before_check();
    if fs::read(path)? != original {
        return Ok(false);
    }
    overwrite(path, original, replacement)?;
    Ok(true)
}

// Each update carries the bytes its replacement was prepared from. Every target must still have
// exactly those bytes before anything is written, and again immediately before its own write.
// A failure restores the files this batch already wrote. This is not a transaction: a crash
// mid-batch leaves a partial batch, and no check can close the instant between compare and write.
pub(crate) struct BatchWrite {
    pub path: PathBuf,
    pub original: String,
    pub content: String,
}

pub(crate) fn write_batch(updates: &[BatchWrite]) -> Result<(), String> {
    let _lock = lock_writes().map_err(|e| e.to_string())?;
    write_batch_with(updates, overwrite)
}

fn unchanged(update: &BatchWrite) -> Result<bool, String> {
    fs::read(&update.path)
        .map(|current| current == update.original.as_bytes())
        .map_err(|e| format!("{}: {e}", update.path.display()))
}

fn write_batch_with(
    updates: &[BatchWrite],
    mut replace: impl FnMut(&Path, &[u8], &[u8]) -> io::Result<()>,
) -> Result<(), String> {
    for update in updates {
        if !unchanged(update)? {
            return Err(format!(
                "{} wurde gerade geändert; nichts geschrieben. Bitte erneut versuchen.",
                update.path.display()
            ));
        }
    }
    for (i, update) in updates.iter().enumerate() {
        // `written` is how many leading updates may have reached the disk.
        let (error, written) = match unchanged(update) {
            Err(error) => (error, i),
            Ok(false) => (
                format!("{} wurde während des Speicherns geändert", update.path.display()),
                i,
            ),
            // Include the failing target: its write may have completed before the error.
            Ok(true) => match replace(&update.path, update.original.as_bytes(), update.content.as_bytes()) {
                Ok(()) => continue,
                Err(error) => (error.to_string(), i + 1),
            },
        };
        let mut failures = Vec::new();
        for earlier in &updates[..written] {
            // Restore only what this batch wrote; anything else is a later external edit.
            let result = match fs::read(&earlier.path) {
                Ok(current) if current == earlier.original.as_bytes() => continue,
                Ok(current) if current != earlier.content.as_bytes() => Err(io::Error::other(
                    "wurde erneut geändert; Rollback hat diese Änderung erhalten",
                )),
                Ok(current) => overwrite(&earlier.path, &current, earlier.original.as_bytes()),
                Err(e) => Err(e),
            };
            if let Err(e) = result {
                failures.push(format!("{}: {e}", earlier.path.display()));
            }
        }
        return Err(if failures.is_empty() {
            format!("Schreiben fehlgeschlagen; Änderungen zurückgerollt: {error}")
        } else {
            format!(
                "Schreiben fehlgeschlagen: {error}. Rollback fehlgeschlagen: {}",
                failures.join("; ")
            )
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    fn directory() -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "sweb-inplace-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&path).unwrap();
        path
    }
    fn batch(files: &[(&PathBuf, &str, &str)]) -> Vec<BatchWrite> {
        files
            .iter()
            .map(|(path, original, content)| BatchWrite {
                path: (*path).clone(),
                original: (*original).into(),
                content: (*content).into(),
            })
            .collect()
    }
    fn count(dir: &Path) -> usize {
        fs::read_dir(dir).unwrap().count()
    }
    #[cfg(unix)]
    #[test]
    fn save_keeps_the_same_file_its_mode_and_links_and_leaves_no_other_files() {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let dir = directory();
        let path = dir.join("a.md");
        fs::write(&path, "a much longer original").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        let link = dir.join("link");
        fs::hard_link(&path, &link).unwrap();
        let inode = fs::metadata(&path).unwrap().ino();
        write(&path, "short").unwrap();
        assert!(write_if_unchanged(&path, b"short", b"guarded and longer").unwrap());
        let meta = fs::metadata(&path).unwrap();
        assert_eq!(meta.ino(), inode);
        assert_eq!(meta.permissions().mode() & 0o777, 0o640);
        assert_eq!(fs::read_to_string(&link).unwrap(), "guarded and longer");
        assert_eq!(count(&dir), 2);
        fs::remove_dir_all(dir).unwrap();
    }
    #[cfg(unix)]
    #[test]
    fn save_writes_through_a_symlink_and_refuses_a_read_only_file() {
        use std::os::unix::fs::PermissionsExt;
        let dir = directory();
        let real = dir.join("real.md");
        let link = dir.join("link.md");
        fs::write(&real, "old").unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();
        write(&link, "new").unwrap();
        assert_eq!(fs::read_to_string(&real).unwrap(), "new");
        assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        fs::set_permissions(&real, fs::Permissions::from_mode(0o444)).unwrap();
        assert!(write(&real, "forbidden").is_err());
        assert!(!write_if_unchanged(&real, b"stale", b"forbidden").unwrap());
        assert_eq!(fs::read_to_string(&real).unwrap(), "new");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn guarded_write_checks_immediately_before_writing_and_retains_external_bytes() {
        let dir = directory();
        let path = dir.join("a.md");
        fs::write(&path, "base").unwrap();
        let result = write_if_unchanged_with(&path, b"base", b"local", || {
            fs::write(&path, "external").unwrap();
        })
        .unwrap();
        assert!(!result);
        assert_eq!(fs::read_to_string(&path).unwrap(), "external");
        assert_eq!(count(&dir), 1);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn a_write_that_fails_midway_restores_the_original() {
        let dir = directory();
        let path = dir.join("a.md");
        fs::write(&path, "original content").unwrap();
        let error = overwrite_with(&path, b"original content", b"replacement", |file, bytes| {
            file.write_all(&bytes[..4])?;
            Err(io::Error::new(io::ErrorKind::StorageFull, "injected full disk"))
        })
        .unwrap_err();
        assert!(error.to_string().contains("wiederhergestellt"));
        assert_eq!(fs::read_to_string(&path).unwrap(), "original content");
        assert_eq!(count(&dir), 1);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn create_never_overwrites_and_write_creates_a_missing_file() {
        let dir = directory();
        let path = dir.join("a.md");
        create(&path, "first").unwrap();
        assert!(create(&path, "second").is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "first");
        write(dir.join("b.md"), "new").unwrap();
        assert_eq!(fs::read_to_string(dir.join("b.md")).unwrap(), "new");
        assert_eq!(count(&dir), 2);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn failed_batch_restores_even_the_failing_target() {
        let dir = directory();
        let a = dir.join("a.md");
        let b = dir.join("b.md");
        fs::write(&a, "a").unwrap();
        fs::write(&b, "b").unwrap();
        let mut writes = 0;
        let result = write_batch_with(
            &batch(&[(&a, "a", "new a"), (&b, "b", "new b")]),
            |path, original, replacement| {
                overwrite(path, original, replacement)?;
                writes += 1;
                if writes == 2 {
                    Err(io::Error::other("injected failure after writing"))
                } else {
                    Ok(())
                }
            },
        );
        assert!(result.unwrap_err().contains("zurückgerollt"));
        assert_eq!(fs::read_to_string(a).unwrap(), "a");
        assert_eq!(fs::read_to_string(b).unwrap(), "b");
        assert_eq!(count(&dir), 2);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn batch_rollback_preserves_an_external_edit() {
        let dir = directory();
        let a = dir.join("a.md");
        let b = dir.join("b.md");
        fs::write(&a, "a").unwrap();
        fs::write(&b, "b").unwrap();
        let result = write_batch_with(
            &batch(&[(&a, "a", "new a"), (&b, "b", "new b")]),
            |path, original, replacement| {
                overwrite(path, original, replacement)?;
                if path == b {
                    fs::write(&a, "external")?;
                    return Err(io::Error::other("injected failure"));
                }
                Ok(())
            },
        );
        let error = result.unwrap_err();
        assert!(error.contains("Rollback hat diese Änderung erhalten"));
        assert!(error.contains(&a.display().to_string()));
        assert_eq!(fs::read_to_string(&a).unwrap(), "external");
        assert_eq!(fs::read_to_string(&b).unwrap(), "b");
        assert_eq!(count(&dir), 2);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn an_edit_to_a_later_file_while_an_earlier_one_is_saved_is_kept_and_the_batch_undone() {
        let dir = directory();
        let a = dir.join("a.md");
        let b = dir.join("b.md");
        fs::write(&a, "a").unwrap();
        fs::write(&b, "b").unwrap();
        let result = write_batch_with(
            &batch(&[(&a, "a", "new a"), (&b, "b", "new b")]),
            |path, original, replacement| {
                overwrite(path, original, replacement)?;
                if path == a {
                    fs::write(&b, "external edit")?;
                }
                Ok(())
            },
        );
        let error = result.unwrap_err();
        assert!(error.contains("während des Speicherns geändert") && error.contains("zurückgerollt"));
        assert!(error.contains(&b.display().to_string()));
        assert_eq!(fs::read_to_string(&b).unwrap(), "external edit");
        assert_eq!(fs::read_to_string(&a).unwrap(), "a");
        assert_eq!(count(&dir), 2);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn a_file_changed_since_its_replacement_was_prepared_stops_the_batch_before_any_write() {
        let dir = directory();
        let a = dir.join("a.md");
        let b = dir.join("b.md");
        fs::write(&a, "a").unwrap();
        fs::write(&b, "changed after preparation").unwrap();
        let error = write_batch(&batch(&[(&a, "a", "new a"), (&b, "b", "new b")])).unwrap_err();
        assert!(error.contains("nichts geschrieben") && error.contains(&b.display().to_string()));
        assert_eq!(fs::read_to_string(&a).unwrap(), "a");
        assert_eq!(fs::read_to_string(&b).unwrap(), "changed after preparation");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn failed_preparation_leaves_all_targets_unchanged() {
        let dir = directory();
        let a = dir.join("a.md");
        fs::write(&a, "a").unwrap();
        assert!(write_batch(&batch(&[(&a, "a", "new"), (&dir.join("missing.md"), "", "b")])).is_err());
        assert_eq!(fs::read_to_string(a).unwrap(), "a");
        assert_eq!(count(&dir), 1);
        fs::remove_dir_all(dir).unwrap();
    }
}
