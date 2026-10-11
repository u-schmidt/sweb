//! Same-directory staging: a failed write never truncates the live file.
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn lock_writes() -> io::Result<std::sync::MutexGuard<'static, ()>> {
    WRITE_LOCK
        .lock()
        .map_err(|_| io::Error::other("Write lock poisoned"))
}

static NEXT: AtomicU64 = AtomicU64::new(0);

struct Staged {
    path: PathBuf,
}
impl Drop for Staged {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

fn stage(path: &Path, bytes: &[u8], purpose: &str) -> io::Result<Staged> {
    stage_with(path, purpose, |file| file.write_all(bytes))
}

fn stage_with(
    path: &Path,
    purpose: &str,
    write: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<Staged> {
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::other("Missing parent directory"))?;
    let metadata = match fs::symlink_metadata(path) {
        Ok(m) if !m.is_file() || m.file_type().is_symlink() => {
            return Err(io::Error::other(
                "Refusing to replace a directory or symbolic link",
            ));
        }
        Ok(m) => Some(m),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    // Preserve a read-only destination's protection, even when its directory is writable.
    if metadata
        .as_ref()
        .is_some_and(|m| m.permissions().readonly())
    {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Destination is read-only",
        ));
    }
    let (temporary, mut file) = loop {
        let name = format!(
            ".sweb-{purpose}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        );
        let temporary = parent.join(name);
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
        {
            Ok(file) => break (temporary, file),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    };
    let staged = Staged { path: temporary };
    if let Some(metadata) = metadata {
        file.set_permissions(metadata.permissions())?;
    }
    write(&mut file)?;
    file.sync_all()?;
    Ok(staged)
}

fn sync_parent(path: &Path) -> io::Result<()> {
    // Directory fsync is supported on Unix; opening a directory is not portable on Windows.
    #[cfg(unix)]
    File::open(path.parent().unwrap())?.sync_all()?;
    Ok(())
}

fn commit(staged: &Staged, path: &Path, create: bool) -> io::Result<()> {
    if create {
        // Unlike rename, hard_link cannot overwrite a concurrently created destination.
        fs::hard_link(&staged.path, path)?;
    } else {
        fs::rename(&staged.path, path)?;
    }
    sync_parent(path)
}

pub(crate) fn write(path: impl AsRef<Path>, bytes: impl AsRef<[u8]>) -> io::Result<()> {
    let _lock = lock_writes()?;
    let path = path.as_ref();
    let staged = stage(path, bytes.as_ref(), "write")?;
    commit(&staged, path, false)
}

pub(crate) fn create(path: impl AsRef<Path>, bytes: impl AsRef<[u8]>) -> io::Result<()> {
    let _lock = lock_writes()?;
    let path = path.as_ref();
    let staged = stage(path, bytes.as_ref(), "write")?;
    commit(&staged, path, true)
}

// Serializes Sweb replacements and compares again after staging, immediately before rename.
pub(crate) fn write_if_unchanged(
    path: &Path,
    original: &[u8],
    replacement: &[u8],
) -> io::Result<bool> {
    write_if_unchanged_with(path, original, replacement, || {})
}

fn write_if_unchanged_with(
    path: &Path,
    original: &[u8],
    replacement: &[u8],
    before_check: impl FnOnce(),
) -> io::Result<bool> {
    let _lock = lock_writes()?;
    let staged = stage(path, replacement, "write")?;
    before_check();
    if fs::read(path)? != original {
        return Ok(false);
    }
    commit(&staged, path, false)?;
    Ok(true)
}

// Every new file and recovery copy is durable before the first replacement.
// Interrupted batches leave .sweb-recovery-* copies beside their originals.
// These are manual recovery files, not a promise of a filesystem transaction.
pub(crate) fn write_batch(updates: &[(PathBuf, String)]) -> Result<(), String> {
    let _lock = lock_writes().map_err(|e| e.to_string())?;
    write_batch_with(updates, |staged, path| commit(staged, path, false))
}

fn write_batch_with(
    updates: &[(PathBuf, String)],
    mut replace: impl FnMut(&Staged, &Path) -> io::Result<()>,
) -> Result<(), String> {
    let mut prepared = Vec::new();
    for (path, content) in updates {
        let original = fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
        let recovery =
            stage(path, &original, "recovery").map_err(|e| format!("{}: {e}", path.display()))?;
        let replacement = stage(path, content.as_bytes(), "write")
            .map_err(|e| format!("{}: {e}", path.display()))?;
        sync_parent(path).map_err(|e| format!("{}: {e}", path.display()))?;
        prepared.push((path, recovery, replacement, original, content));
    }
    for (i, (path, _, replacement, _, _)) in prepared.iter().enumerate() {
        if let Err(error) = replace(replacement, path) {
            let mut failures = Vec::new();
            // Include the failing target: replacement may have succeeded before fsync failed.
            for (target, recovery, _, original, content) in &prepared[..=i] {
                // Restore only what this batch wrote; anything else is a later external edit.
                match fs::read(target) {
                    Ok(current) if &current == original => continue,
                    Ok(current) if current != content.as_bytes() => {
                        failures.push(format!(
                            "{} wurde erneut geändert; Rollback hat diese Änderung erhalten",
                            target.display()
                        ));
                        continue;
                    }
                    Ok(_) => (),
                    Err(e) => {
                        failures.push(format!("{}: {e}", target.display()));
                        continue;
                    }
                }
                if let Err(e) = commit(recovery, target, false) {
                    failures.push(format!("{}: {e}", target.display()));
                }
            }
            if !failures.is_empty() {
                let recovery_paths: Vec<_> = prepared
                    .iter()
                    .map(|(_, backup, ..)| backup.path.display().to_string())
                    .collect();
                // Keep all remaining recovery files for manual repair; never claim successful rollback.
                for (_, recovery, ..) in prepared {
                    std::mem::forget(recovery);
                }
                return Err(format!("Schreiben fehlgeschlagen: {error}. Rollback fehlgeschlagen: {}. Recovery-Dateien: {}", failures.join("; "), recovery_paths.join(", ")));
            }
            return Err(format!(
                "Schreiben fehlgeschlagen; Änderungen zurückgerollt: {error}"
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn directory() -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "sweb-atomic-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&path).unwrap();
        path
    }
    #[test]
    fn guarded_replace_checks_after_staging_and_retains_external_bytes() {
        let dir = directory();
        let path = dir.join("a.md");
        fs::write(&path, "base").unwrap();
        let result = write_if_unchanged_with(&path, b"base", b"local", || {
            fs::write(&path, "external").unwrap();
        })
        .unwrap();
        assert!(!result);
        assert_eq!(fs::read_to_string(&path).unwrap(), "external");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn staging_does_not_touch_original_and_failed_commit_cleans_up() {
        let dir = directory();
        let path = dir.join("a.md");
        fs::write(&path, "original").unwrap();
        let staged = stage(&path, b"replacement", "write").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "original");
        assert!(commit(&staged, &path, true).is_err());
        drop(staged);
        assert_eq!(fs::read_to_string(&path).unwrap(), "original");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn failed_batch_restores_even_the_failing_target() {
        let dir = directory();
        let a = dir.join("a.md");
        let b = dir.join("b.md");
        fs::write(&a, "a").unwrap();
        fs::write(&b, "b").unwrap();
        let mut count = 0;
        let result = write_batch_with(
            &[(a.clone(), "new a".into()), (b.clone(), "new b".into())],
            |staged, path| {
                commit(staged, path, false)?;
                count += 1;
                if count == 2 {
                    Err(io::Error::other("injected post-replacement failure"))
                } else {
                    Ok(())
                }
            },
        );
        assert!(result.is_err());
        assert_eq!(fs::read_to_string(a).unwrap(), "a");
        assert_eq!(fs::read_to_string(b).unwrap(), "b");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn batch_rollback_preserves_an_external_edit_and_keeps_recovery_copies() {
        let dir = directory();
        let a = dir.join("a.md");
        let b = dir.join("b.md");
        fs::write(&a, "a").unwrap();
        fs::write(&b, "b").unwrap();
        let result = write_batch_with(
            &[(a.clone(), "new a".into()), (b.clone(), "new b".into())],
            |staged, path| {
                commit(staged, path, false)?;
                if path == b {
                    fs::write(&a, "external")?;
                    return Err(io::Error::other("injected failure"));
                }
                Ok(())
            },
        );
        let error = result.unwrap_err();
        assert!(error.contains("Rollback hat diese Änderung erhalten"));
        assert_eq!(fs::read_to_string(&a).unwrap(), "external");
        assert_eq!(fs::read_to_string(&b).unwrap(), "b");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn failed_preparation_leaves_all_targets_unchanged() {
        let dir = directory();
        let a = dir.join("a.md");
        fs::write(&a, "a").unwrap();
        assert!(write_batch(&[
            (a.clone(), "new".into()),
            (dir.join("missing.md"), "b".into())
        ])
        .is_err());
        assert_eq!(fs::read_to_string(a).unwrap(), "a");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn atomic_replace_preserves_permissions() {
        let dir = directory();
        let a = dir.join("a.md");
        fs::write(&a, "a").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&a, fs::Permissions::from_mode(0o640)).unwrap();
            write(&a, "new").unwrap();
            assert_eq!(
                fs::metadata(&a).unwrap().permissions().mode() & 0o777,
                0o640
            );
        }
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn partial_staging_write_failure_preserves_original_and_cleans_temporary_file() {
        let dir = directory();
        let path = dir.join("a.md");
        fs::write(&path, "original").unwrap();
        let result = stage_with(&path, "write", |file| {
            file.write_all(b"partial replacement")?;
            Err(io::Error::new(
                io::ErrorKind::StorageFull,
                "injected full disk",
            ))
        });
        assert!(result.is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "original");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn failed_rollback_reports_and_keeps_recovery_copy() {
        let dir = directory();
        let path = dir.join("a.md");
        fs::write(&path, "original").unwrap();
        let result = write_batch_with(&[(path.clone(), "replacement".into())], |staged, target| {
            commit(staged, target, false)?;
            fs::remove_file(target)?;
            fs::create_dir(target)?; // Simulate an external change preventing rollback.
            Err(io::Error::other("injected commit failure"))
        });
        let error = result.unwrap_err();
        assert!(error.contains("Rollback fehlgeschlagen"));
        let backups: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .starts_with(".sweb-recovery-")
            })
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read_to_string(backups[0].path()).unwrap(), "original");
        assert!(error.contains(&backups[0].path().display().to_string()));
        fs::remove_dir_all(dir).unwrap();
    }
}
