use crate::model::Entity;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

// ============ Versioning ============
// Unsichtbares Sicherheitsnetz: jede Story bekommt ein lokales Git-Repo mit
// Checkpoints vor/nach jedem Chat-Turn, vor riskanten Struktur-Aktionen und
// auf Knopfdruck (siehe git_checkpoint und git_commit_manual in
// src-tauri/src/lib.rs). Kein Merge, kein Remote, kein Netzwerk. Bewusst NICHT
// git2/libgit2: gix ist reines Rust ohne C-Compiler-Abhängigkeit beim Bauen.
// Genutzt wird nur gix' stabilster Bereich (Init, Objekte schreiben, Commits,
// Tree-Diffs). Seine unreiferen Checkout- und Status-Schichten bleiben bewusst
// außen vor: die Wiederherstellung in der App schreibt die Dateien selbst
// (siehe restore_snapshot), und der Index wird nur aus dem Tree neu aufgebaut.
//
// Commits laufen NIE unter der echten Identität des Nutzers: jeder Checkpoint
// wird explizit mit einer festen "Sweb"-Signatur erzeugt (siehe
// commit_snapshot), statt versucht wird, `user.name`/`user.email` aus der
// Git-Konfiguration zu lesen oder zu setzen. Das erspart jede Rührarbeit an
// `.git/config` (und damit jedes Risiko, ein bestehendes, vom Nutzer selbst
// verwaltetes Repo zu verändern) und macht in `git log` sofort sichtbar,
// welche Commits automatisch entstanden sind.

const CHECKPOINT_AUTHOR_NAME: &str = "Sweb";
const CHECKPOINT_AUTHOR_EMAIL: &str = "sweb-checkpoint@local";

// Markiert einen vom Nutzer selbst gesetzten Sicherungspunkt (siehe
// commit_manual). Ältere Repos haben ihn noch nicht — dort rät log anhand der
// festen Texte der automatischen Punkte (AUTO_PREFIXES).
const MANUAL_TRAILER: &str = "Sweb-Checkpoint: manual";
const AUTO_PREFIXES: &[&str] = &["Vor ", "Nach ", "Initial-Checkpoint", "Wiederhergestellt", "Checkpoint"];

// Dateien, die nie Teil eines Checkpoints werden — reiner Betriebssystem-Müll,
// kein Story-Inhalt (Bilder unter `images/` sind echter Inhalt und werden
// bewusst NICHT ausgeschlossen).
const IGNORED_FILENAMES: &[&str] = &[".DS_Store", "Thumbs.db", "desktop.ini"];

#[derive(serde::Serialize)]
pub struct CommitSummary {
    // Volle Hex-ID -- wird für restore_snapshot als eindeutige Referenz
    // gebraucht (short_id ist nur für die Anzeige gedacht und könnte
    // theoretisch mehrdeutig werden).
    pub id: String,
    pub short_id: String,
    pub timestamp: i64,
}

#[derive(Debug, serde::Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum GitError {
    GitDisabled,
    GitRestoreChatRunning,
    GitSettingsUnavailable { detail: String },
    GitRepositoryUnavailable { detail: String },
    GitCheckpointFailed { detail: String },
    GitStatusFailed { detail: String },
    GitRestoreFailed { detail: String },
    // The checkpoint and the story keep scenes in different formats, and this entry has no counterpart.
    GitRestoreSceneFormat,
    GitDiffFailed { detail: String },
    GitInvalidCheckpointId { id: String },
    GitCheckpointUnavailable { id: String, detail: String },
}

pub(crate) fn checkpoint_tree<'repo>(
    repo: &'repo gix::Repository,
    id: &str,
) -> Result<gix::Tree<'repo>, GitError> {
    let oid = gix::ObjectId::from_hex(id.as_bytes())
        .map_err(|_| GitError::GitInvalidCheckpointId { id: id.into() })?;
    let commit = repo.find_commit(oid).map_err(|error| GitError::GitCheckpointUnavailable {
        id: id.into(),
        detail: error.to_string(),
    })?;
    commit.tree().map_err(|error| GitError::GitCheckpointUnavailable {
        id: id.into(),
        detail: error.to_string(),
    })
}

// Idempotent: legt ein Git-Repo an `root` an, falls noch keines existiert
// (erlaubt dabei ausdrücklich einen bereits gefüllten Ordner — das ist der
// Normalfall, wenn diese Funktion auf eine bestehende Story trifft). Existiert
// bereits ein `.git` (von sweb selbst aus einem früheren Lauf ODER vom Nutzer
// selbst verwaltet), wird NICHTS verändert außer einem initialen Checkpoint,
// falls das Repo noch gar keinen Commit hat.
pub fn ensure_repo(root: &Path) -> Result<(), String> {
    let is_fresh = gix::open(root).is_err();
    let repo = if is_fresh {
        gix::init(root).map_err(|e| format!("Git-Repo konnte nicht angelegt werden: {e}"))?
    } else {
        gix::open(root).map_err(|e| format!("Git-Repo konnte nicht geöffnet werden: {e}"))?
    };

    if is_fresh {
        let gitignore = root.join(".gitignore");
        if !gitignore.exists() {
            std::fs::write(&gitignore, IGNORED_FILENAMES.join("\n") + "\n")
                .map_err(|e| format!(".gitignore konnte nicht geschrieben werden: {e}"))?;
        }
    }

    if repo.head_id().is_err() {
        // Frisches ODER bereits gefülltes Repo ohne Commits — Startzustand
        // als Baseline-Checkpoint festhalten.
        commit_snapshot(root, "Initial-Checkpoint")?;
    }

    Ok(())
}

// Baut den kompletten aktuellen Stand von `root` als neuen Tree, committet ihn
// nur, wenn er sich vom aktuellen HEAD-Tree unterscheidet (Content-Hashing
// übernimmt den "gibt es überhaupt Änderungen?"-Check von selbst — kein
// separater Status-Scan nötig), und meldet `Ok(None)`, wenn es nichts zu tun
// gab.
pub fn commit_snapshot(root: &Path, message: &str) -> Result<Option<CommitSummary>, String> {
    commit_snapshot_as(root, message, false)
}

// Wie commit_snapshot, aber als bewusst gesetzter Sicherungspunkt markiert
// (Trailer MANUAL_TRAILER) — der Verlauf hebt solche Punkte hervor und
// klappt die automatischen zusammen (siehe log).
pub fn commit_manual(root: &Path, message: &str) -> Result<Option<CommitSummary>, String> {
    commit_snapshot_as(root, message, true)
}

// Wie commit_snapshot, aber über den StatusCache: Dateien, deren Größe,
// Änderungszeit und Inode seit dem letzten Hashen gleich geblieben sind (und
// deren Blob schon in der Objekt-DB liegt), werden nicht neu gelesen. Für die
// automatischen Checkpoints vor/nach Chat-Turns, die meist gar nichts Neues
// finden. Bewusste Sicherungspunkte (commit_manual) lesen weiterhin alles, als
// zusätzlicher Gurt gegen einen falschen Cache-Treffer.
pub fn commit_snapshot_cached(
    root: &Path,
    message: &str,
    cache: &mut StatusCache,
) -> Result<Option<CommitSummary>, String> {
    let repo = gix::open(root).map_err(|e| format!("Git-Repo konnte nicht geöffnet werden: {e}"))?;
    let tree_id = cached_worktree_tree(&repo, root, cache)?;
    finish_snapshot(&repo, tree_id, message, false)
}

fn commit_snapshot_as(root: &Path, message: &str, manual: bool) -> Result<Option<CommitSummary>, String> {
    let repo = gix::open(root).map_err(|e| format!("Git-Repo konnte nicht geöffnet werden: {e}"))?;
    let tree_id = worktree_tree(&repo, root)?;
    finish_snapshot(&repo, tree_id, message, manual)
}

fn finish_snapshot(
    repo: &gix::Repository,
    tree_id: gix::ObjectId,
    message: &str,
    manual: bool,
) -> Result<Option<CommitSummary>, String> {

    // Der Tree-Editor (siehe oben) schreibt direkt Objekte, ohne über den
    // Git-Index zu gehen — bewusst, um gix' unreifere Index/Status-Schicht zu
    // umgehen. Ohne diesen Schritt bliebe `.git/index` leer/veraltet, und
    // externe Tools (git status/add/commit) hielten fälschlich ALLE Dateien
    // für "gelöscht, zum Commit vorgemerkt" — reine Index-Inkonsistenz, keine
    // echten Datenverluste, aber genau die Art Verwirrung, die diese Funktion
    // vermeiden soll (das Repo bleibt auch mit normalen Git-Tools nutzbar).
    // Läuft UNBEDINGT, auch im No-op-Fall unten — sonst bliebe der Index nach
    // einem Checkpoint ohne inhaltliche Änderung trotzdem veraltet, falls er
    // es vorher schon war (z.B. nach einem Repo, das mit einer älteren
    // Sweb-Version ohne diesen Schritt angelegt wurde).
    repo.index_from_tree(&tree_id)
        .map_err(|e| format!("Index konnte nicht aus dem Tree gebaut werden: {e}"))?
        .write(gix::index::write::Options::default())
        .map_err(|e| format!("Index konnte nicht geschrieben werden: {e}"))?;

    let parent = repo.head_id().ok().map(|id| id.detach());
    if let Some(parent_id) = parent {
        let parent_tree_id = repo
            .find_commit(parent_id)
            .map_err(|e| format!("Vorheriger Commit konnte nicht gelesen werden: {e}"))?
            .tree_id()
            .map_err(|e| format!("Vorheriger Tree konnte nicht gelesen werden: {e}"))?
            .detach();
        if parent_tree_id == tree_id {
            return Ok(None);
        }
    }

    let mut message = sanitize_message(message);
    if manual {
        message = format!("{message}\n\n{MANUAL_TRAILER}");
    }
    write_commit(repo, tree_id, parent, &message)
}

// Wie worktree_tree, aber Blobs kommen, wo möglich, aus dem StatusCache
// (siehe StatusCache::stored_blob); nur neue oder geänderte Dateien werden
// gelesen und geschrieben.
fn cached_worktree_tree(
    repo: &gix::Repository,
    root: &Path,
    cache: &mut StatusCache,
) -> Result<gix::ObjectId, String> {
    let mut editor = repo
        .edit_tree(gix::ObjectId::empty_tree(repo.object_hash()))
        .map_err(|e| format!("Tree-Editor konnte nicht erstellt werden: {e}"))?;
    let mut seen = std::collections::HashSet::new();
    visit_worktree_paths(root, root, &mut |path, full_path| {
        seen.insert(full_path.to_path_buf());
        let blob = cache.stored_blob(repo, full_path)?;
        editor.upsert(path, gix::objs::tree::EntryKind::Blob, blob)
            .map_err(|e| format!("Datei konnte nicht in den Tree eingefügt werden: {e}"))?;
        Ok(())
    })?;
    cache.blobs.retain(|path, _| !path.starts_with(root) || seen.contains(path));
    Ok(editor
        .write()
        .map_err(|e| format!("Tree konnte nicht geschrieben werden: {e}"))?
        .detach())
}

// Baut den aktuellen Stand von `root` als Tree-Objekt (Blobs/Trees landen in
// der Objekt-DB, HEAD und Index bleiben unberührt) und gibt dessen ID zurück.
fn worktree_tree(repo: &gix::Repository, root: &Path) -> Result<gix::ObjectId, String> {
    let empty_tree_id = gix::ObjectId::empty_tree(repo.object_hash());
    let mut editor = repo
        .edit_tree(empty_tree_id)
        .map_err(|e| format!("Tree-Editor konnte nicht erstellt werden: {e}"))?;
    visit_worktree_files(root, root, &mut |path, bytes| {
        let blob = repo.write_blob(bytes)
            .map_err(|e| format!("Blob konnte nicht geschrieben werden: {e}"))?;
        editor.upsert(path, gix::objs::tree::EntryKind::Blob, blob)
            .map_err(|e| format!("Datei konnte nicht in den Tree eingefügt werden: {e}"))?;
        Ok(())
    })?;
    Ok(editor
        .write()
        .map_err(|e| format!("Tree konnte nicht geschrieben werden: {e}"))?
        .detach())
}

// Vergleicht den Arbeitsstand mit HEAD für die Statusanzeige.
// Ohne Repository oder ersten Commit gibt es noch keinen gesicherten Stand.
/// Caches blob hashes, never the dirty flag: HEAD and the file list are checked
/// again so commits, reverted edits, external changes and deletions remain visible.
#[derive(Default)]
pub struct StatusCache {
    blobs: HashMap<PathBuf, (FileStamp, gix::ObjectId)>,
    #[cfg(test)]
    hashes: usize,
}

#[derive(PartialEq, Eq)]
struct FileStamp {
    len: u64,
    modified: std::time::SystemTime,
    #[cfg(unix)]
    identity: (u64, u64, i64, i64),
}

// Wie Git ("racy git"): Eine Datei, die gerade erst geändert wurde, kann im
// selben Zeitstempel-Takt noch einmal geändert werden, ohne dass sich ihr
// Stempel ändert (grobe Zeitstempel z.B. auf FAT- oder Netzlaufwerken). Solche
// Dateien werden immer neu gehasht, bis sie eine Weile in Ruhe sind.
const SETTLE_TIME: std::time::Duration = std::time::Duration::from_secs(2);

impl FileStamp {
    fn settled(&self) -> bool {
        std::time::SystemTime::now()
            .duration_since(self.modified)
            .is_ok_and(|age| age >= SETTLE_TIME)
    }

    fn read(path: &Path) -> Result<Self, String> {
        let meta = std::fs::metadata(path).map_err(|e| format!("Dateistatus konnte nicht gelesen werden: {e}"))?;
        Ok(Self {
            len: meta.len(),
            modified: meta.modified().map_err(|e| format!("Änderungszeit konnte nicht gelesen werden: {e}"))?,
            #[cfg(unix)]
            identity: {
                use std::os::unix::fs::MetadataExt;
                (meta.dev(), meta.ino(), meta.ctime(), meta.ctime_nsec())
            },
        })
    }
}

impl StatusCache {
    pub fn has_changes(&mut self, root: &Path) -> Result<bool, String> {
        has_changes_cached(root, self)
    }

    fn cached(&self, repo: &gix::Repository, path: &Path, now: &FileStamp) -> Option<gix::ObjectId> {
        let (stamp, id) = self.blobs.get(path)?;
        (stamp == now && now.settled() && id.kind() == repo.object_hash()).then_some(*id)
    }

    fn blob(&mut self, repo: &gix::Repository, path: &Path) -> Result<gix::ObjectId, String> {
        let before = FileStamp::read(path)?;
        if let Some(id) = self.cached(repo, path, &before) { return Ok(id); }
        let bytes = std::fs::read(path).map_err(|e| format!("Datei konnte nicht gelesen werden: {e}"))?;
        let id = gix::objs::compute_hash(repo.object_hash(), gix::objs::Kind::Blob, &bytes)
            .map_err(|e| format!("Blob-Hash konnte nicht berechnet werden: {e}"))?;
        #[cfg(test)]
        { self.hashes += 1; }
        // Never associate a hash with metadata from a concurrent replacement.
        if FileStamp::read(path)? == before { self.blobs.insert(path.to_path_buf(), (before, id)); }
        else { self.blobs.remove(path); }
        Ok(id)
    }

    // Wie blob, aber für Checkpoints: Der Blob muss danach in der Objekt-DB
    // liegen. Die Statusanzeige berechnet Hashes nur, ein Cache-Treffer
    // allein heißt also nicht, dass der Inhalt gesichert ist. Gelesene Bytes
    // werden geschrieben und deren ID verwendet, nie ein vorher gemerkter Hash.
    fn stored_blob(&mut self, repo: &gix::Repository, path: &Path) -> Result<gix::ObjectId, String> {
        let before = FileStamp::read(path)?;
        if let Some(id) = self.cached(repo, path, &before) {
            if repo.has_object(id) { return Ok(id); }
        }
        let bytes = std::fs::read(path).map_err(|e| format!("Datei konnte nicht gelesen werden: {e}"))?;
        let id = repo.write_blob(&bytes)
            .map_err(|e| format!("Blob konnte nicht geschrieben werden: {e}"))?
            .detach();
        #[cfg(test)]
        { self.hashes += 1; }
        if FileStamp::read(path)? == before { self.blobs.insert(path.to_path_buf(), (before, id)); }
        else { self.blobs.remove(path); }
        Ok(id)
    }
}

pub fn has_uncommitted_changes(root: &Path) -> Result<bool, String> {
    StatusCache::default().has_changes(root)
}

fn has_changes_cached(root: &Path, cache: &mut StatusCache) -> Result<bool, String> {
    let repo = match gix::open(root) {
        Ok(repo) => repo,
        Err(gix::open::Error::NotARepository { .. })
            if root.is_dir()
                && matches!(
                    std::fs::symlink_metadata(root.join(".git")),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound
                ) =>
        {
            return Ok(true);
        }
        Err(error) => return Err(format!("Git-Repo konnte nicht geöffnet werden: {error}")),
    };
    let Ok(head_id) = repo.head_id() else {
        return Ok(true);
    };
    let head_tree_id = repo
        .find_commit(head_id.detach())
        .map_err(|e| format!("HEAD-Commit konnte nicht gelesen werden: {e}"))?
        .tree_id()
        .map_err(|e| format!("HEAD-Tree konnte nicht gelesen werden: {e}"))?
        .detach();
    Ok(head_tree_id != hash_worktree(&repo, root, cache)?)
}

fn hash_worktree(repo: &gix::Repository, root: &Path, cache: &mut StatusCache) -> Result<gix::ObjectId, String> {
    use gix::object::tree::editor::ToComponents;
    use gix::objs::{compute_hash, Kind, WriteTo};

    let hash_kind = repo.object_hash();
    let mut editor = repo.edit_tree(gix::ObjectId::empty_tree(hash_kind))
        .map_err(|e| format!("Tree-Editor konnte nicht erstellt werden: {e}"))?
        .detach();
    let mut seen = std::collections::HashSet::new();
    visit_worktree_paths(root, root, &mut |path, full_path| {
        seen.insert(full_path.to_path_buf());
        let blob = cache.blob(repo, full_path)?;
        editor.upsert(path.to_components(), gix::objs::tree::EntryKind::Blob, blob)
            .map_err(|e| format!("Datei konnte nicht in den Tree eingefügt werden: {e}"))?;
        Ok(())
    })?;

    // Only prune this story's entries: switching stories must not throw away
    // the hashes of the one opened before.
    cache.blobs.retain(|path, _| !path.starts_with(root) || seen.contains(path));

    // Der Editor serialisiert die Bäume von unten nach oben. Für den Vergleich
    // genügt jeweils ihre ID, daher schreibt dieser Callback keine Git-Objekte.
    let mut buffer = Vec::new();
    editor.write(|tree| {
        buffer.clear();
        tree.write_to(&mut buffer)
            .map_err(|e| format!("Tree konnte nicht serialisiert werden: {e}"))?;
        compute_hash(hash_kind, Kind::Tree, &buffer)
            .map_err(|e| format!("Tree-Hash konnte nicht berechnet werden: {e}"))
    })
}

// Liefert eine CommitSummary für den aktuellen HEAD-Commit (None nur bei
// einem taufrischen, noch leeren Repo ohne jeden Commit). Ergänzt
// commit_snapshot für Aufrufer, die "der Commit, der den aktuellen Stand
// repräsentiert" brauchen, auch wenn commit_snapshot selbst mangels
// Änderungen KEINEN neuen Commit anlegt (Ok(None) — der No-op-Fall oben ist
// bewusst, siehe dessen Kommentar/Test, aber der Aufrufer verliert dabei die
// Referenz auf "der Stand jetzt", die z.B. der Wiederherstellen-Button pro
// Chat-Nachricht braucht — ohne diesen Fallback bliebe checkpoint_before dort
// in den meisten Fällen leer, weil zwischen zwei Chat-Turns typischerweise
// nichts Uncommittetes anfällt).
pub fn head_summary(root: &Path) -> Result<Option<CommitSummary>, String> {
    let repo = gix::open(root).map_err(|e| format!("Git-Repo konnte nicht geöffnet werden: {e}"))?;
    let Ok(head_id) = repo.head_id() else {
        return Ok(None);
    };
    Ok(Some(CommitSummary {
        id: head_id.to_string(),
        short_id: head_id.detach().to_hex_with_len(10).to_string(),
        timestamp: now_ts(),
    }))
}

// Setzt `root` auf den Stand von `target_commit_id` zurück (kompletter
// Story-Ordner, nicht nur einzelne Dateien). Zwei Sicherheitsmaßnahmen:
// 1. Bevor irgendetwas überschrieben wird, wird der AKTUELLE Stand selbst
//    als Checkpoint festgehalten -- das fängt auch nie eingecheckte manuelle
//    Änderungen ab (Checkpoints entstehen nur zu bestimmten Anlässen, siehe
//    Modul-Kommentar), damit eine Wiederherstellung nie etwas unwiderruflich
//    verwirft.
// 2. Das Ergebnis wird selbst wieder über commit_snapshot committet (statt
//    Index/HEAD hier separat anzufassen) -- damit gilt die Index-Sync-Fixup
//    aus commit_snapshot automatisch auch hier, ohne sie zu duplizieren.
pub fn restore_snapshot(root: &Path, target_commit_id: &str) -> Result<Option<CommitSummary>, GitError> {
    if let Some(safety) = commit_snapshot(root, "Vor Wiederherstellung")
        .map_err(|detail| GitError::GitCheckpointFailed { detail })?
    {
        eprintln!("Sicherheits-Checkpoint vor Wiederherstellung: {}", safety.short_id);
    }

    let repo = gix::open(root).map_err(|e| GitError::GitRepositoryUnavailable { detail: e.to_string() })?;
    let target_tree = checkpoint_tree(&repo, target_commit_id)?;
    restore_tree(root, &repo, &target_tree, target_commit_id)
        .map_err(|detail| GitError::GitRestoreFailed { detail })
}

fn restore_tree(
    root: &Path,
    repo: &gix::Repository,
    target_tree: &gix::Tree<'_>,
    target_commit_id: &str,
) -> Result<Option<CommitSummary>, String> {
    let current_tree = repo
        .head_commit()
        .map_err(|e| format!("HEAD-Commit konnte nicht gelesen werden: {e}"))?
        .tree()
        .map_err(|e| format!("HEAD-Tree konnte nicht gelesen werden: {e}"))?;

    // `Some(Options::default())` explizit statt `None`: `None` würde
    // `diff.renames` aus der (hier sonst nie angefassten) Git-Konfiguration
    // des Nutzers lesen und Rename-Tracking je nach deren Einstellung
    // einschalten -- mit `Options::default()` bleibt es aus, und es gibt nur
    // Addition/Modification/Deletion (echtes Checkout-Verhalten).
    let changes = repo
        .diff_tree_to_tree(Some(&current_tree), Some(target_tree), Some(gix::diff::Options::default()))
        .map_err(|e| format!("Diff konnte nicht berechnet werden: {e}"))?;

    for change in changes {
        use gix::bstr::ByteSlice;
        use gix::object::tree::diff::ChangeDetached;
        match change {
            // Wird ein ganzer Ordner neu angelegt/gelöscht, meldet gix dafür
            // NEBEN den einzelnen Datei-Änderungen zusätzlich einen
            // Tree-Eintrag für den Ordner selbst (id zeigt dann auf ein Tree-
            // statt ein Blob-Objekt) -- das ist keine eigene Datei, sondern
            // nur ein struktureller Marker, damit z.B. Rename-Tracking den
            // Ordner als Ganzes erkennen könnte. Die tatsächlichen Dateien
            // stecken bereits in den rekursiv gemeldeten Kind-Einträgen, hier
            // also ignorieren -- sonst schlägt find_blob mit "was kind tree,
            // not blob" fehl.
            ChangeDetached::Addition { entry_mode, .. } | ChangeDetached::Modification { entry_mode, .. }
                if entry_mode.is_tree() => {}
            ChangeDetached::Addition { location, id, .. } | ChangeDetached::Modification { location, id, .. } => {
                let blob = repo
                    .find_blob(id)
                    .map_err(|e| format!("Blob konnte nicht gelesen werden: {e}"))?;
                let dest = root.join(location.to_path_lossy());
                if let Some(parent) = dest.parent() {
                    std::fs::create_dir_all(parent)
                        .map_err(|e| format!("Verzeichnis {} konnte nicht angelegt werden: {e}", parent.display()))?;
                }
                std::fs::write(&dest, &blob.data)
                    .map_err(|e| format!("Datei {} konnte nicht geschrieben werden: {e}", dest.display()))?;
            }
            // Gleiches Prinzip für den Löschfall: der Tree-Marker-Eintrag für
            // den Ordner selbst hat kein eigenes File auf der Platte
            // (remove_file würde auf einem Verzeichnis fehlschlagen) -- die
            // enthaltenen Dateien werden über ihre eigenen Deletion-Einträge
            // entfernt, ein danach leerer Ordner bleibt harmlos zurück.
            ChangeDetached::Deletion { entry_mode, .. } if entry_mode.is_tree() => {}
            ChangeDetached::Deletion { location, .. } => {
                let dest = root.join(location.to_path_lossy());
                if dest.exists() {
                    std::fs::remove_file(&dest)
                        .map_err(|e| format!("Datei {} konnte nicht gelöscht werden: {e}", dest.display()))?;
                }
            }
            ChangeDetached::Rewrite { .. } => {
                unreachable!("Rewrite-Tracking ist mit Options::default() deaktiviert")
            }
        }
    }

    let short_target = &target_commit_id[..target_commit_id.len().min(10)];
    commit_snapshot(root, &format!("Wiederhergestellt auf {short_target}"))
}

// ============ Verlauf ============

#[derive(Debug, serde::Serialize)]
pub struct LogEntry {
    pub id: String,
    pub short_id: String,
    // Erster Elternteil (None beim allerersten Punkt) — der Verlauf vergleicht
    // jeden Punkt mit seinem Vorgänger (siehe diff::diff_commits).
    pub parent: Option<String>,
    pub message: String,
    pub timestamp: i64,
    // Vom Nutzer gesetzt (Sichern) statt automatisch (Chat, riskante Aktionen).
    pub manual: bool,
}

// Liefert bis zu `limit` Sicherungspunkte, neueste zuerst, entlang der ersten
// Eltern ab `start` (None = HEAD). Für "mehr laden" gibt der Aufrufer den
// `parent` des letzten Eintrags als neuen `start` mit.
pub fn log(root: &Path, start: Option<&str>, limit: usize) -> Result<Vec<LogEntry>, String> {
    let repo = gix::open(root).map_err(|e| format!("Git-Repo konnte nicht geöffnet werden: {e}"))?;
    let mut next = match start {
        Some(id) => Some(
            gix::ObjectId::from_hex(id.as_bytes()).map_err(|e| format!("Ungültige Commit-ID {id}: {e}"))?,
        ),
        None => repo.head_id().ok().map(|id| id.detach()),
    };
    let mut entries = Vec::new();
    while let Some(id) = next {
        if entries.len() >= limit {
            break;
        }
        let commit = repo.find_commit(id).map_err(|e| format!("Commit {id} konnte nicht gelesen werden: {e}"))?;
        let parent = commit.parent_ids().next().map(|p| p.detach());
        let raw = commit.message_raw_sloppy().to_string();
        let subject = raw.lines().next().unwrap_or("").trim().to_string();
        let author_is_sweb = commit
            .author()
            .map(|a| a.email == CHECKPOINT_AUTHOR_EMAIL)
            .unwrap_or(true);
        let manual = raw.lines().any(|line| line.trim() == MANUAL_TRAILER)
            || !author_is_sweb
            || !AUTO_PREFIXES.iter().any(|prefix| subject.starts_with(prefix));
        let timestamp = commit.time().map(|t| t.seconds).unwrap_or(0);
        entries.push(LogEntry {
            id: id.to_string(),
            short_id: id.to_hex_with_len(10).to_string(),
            parent: parent.map(|p| p.to_string()),
            message: subject,
            timestamp,
            manual,
        });
        next = parent;
    }
    Ok(entries)
}

// Eine Datei, die sich zwischen HEAD und dem Ordner unterscheidet.
pub struct WorktreeChange {
    pub path: String,
    pub head: Option<gix::ObjectId>,
    pub exists_on_disk: bool,
}

// Was ist seit dem letzten Sicherungspunkt anders? Vergleicht die Blob-IDs aus
// HEAD mit den Hashes der Dateien auf der Platte (über den StatusCache, ohne
// Objekte zu schreiben) — die Inhalte liest der Aufrufer selbst (siehe
// diff::diff_worktree).
pub fn worktree_changes(
    root: &Path,
    cache: &mut StatusCache,
) -> Result<(Option<String>, Vec<WorktreeChange>), String> {
    let repo = gix::open(root).map_err(|e| format!("Git-Repo konnte nicht geöffnet werden: {e}"))?;
    let mut head_files: HashMap<String, gix::ObjectId> = HashMap::new();
    let head_id = repo.head_id().ok().map(|id| id.detach());
    if let Some(head_id) = head_id {
        let tree = repo
            .find_commit(head_id)
            .map_err(|e| format!("HEAD-Commit konnte nicht gelesen werden: {e}"))?
            .tree()
            .map_err(|e| format!("HEAD-Tree konnte nicht gelesen werden: {e}"))?;
        let mut recorder = gix::traverse::tree::Recorder::default();
        tree.traverse()
            .breadthfirst(&mut recorder)
            .map_err(|e| format!("HEAD-Tree konnte nicht gelesen werden: {e}"))?;
        for entry in recorder.records {
            if entry.mode.is_blob() {
                head_files.insert(entry.filepath.to_string(), entry.oid);
            }
        }
    }

    let mut changes = Vec::new();
    visit_worktree_paths(root, root, &mut |relative, full_path| {
        let blob = cache.blob(&repo, full_path)?;
        match head_files.remove(relative) {
            Some(head) if head == blob => {}
            head => changes.push(WorktreeChange {
                path: relative.to_string(),
                head,
                exists_on_disk: true,
            }),
        }
        Ok(())
    })?;
    for (path, head) in head_files {
        changes.push(WorktreeChange { path, head: Some(head), exists_on_disk: false });
    }
    changes.sort_by(|a, b| a.path.cmp(&b.path));
    Ok((head_id.map(|id| id.to_string()), changes))
}

// Holt EINEN Eintrag auf den Stand von `commit_id` zurück, ohne den Rest der
// Story anzufassen. `file_path` ist die Datei des Eintrags in jenem Stand bzw.
// (wenn er dort noch nicht existierte) seine heutige Datei. Liegt der Eintrag
// heute unter einem anderen Pfad (umbenannt), wird diese Datei entfernt, damit
// er danach nicht doppelt existiert. Wie restore_snapshot vorher und nachher
// mit Sicherungspunkt.
pub fn restore_entry(
    root: &Path,
    commit_id: &str,
    file_path: &str,
    entity_id: &str,
    title: &str,
) -> Result<Option<CommitSummary>, GitError> {
    let repo = gix::open(root).map_err(|e| GitError::GitRepositoryUnavailable { detail: e.to_string() })?;
    let target_tree = checkpoint_tree(&repo, commit_id)?;
    let target_blob = match target_tree
        .lookup_entry_by_path(file_path)
        .map_err(|e| GitError::GitRestoreFailed { detail: e.to_string() })?
    {
        Some(entry) if entry.mode().is_blob() => Some(
            repo.find_blob(entry.object_id())
                .map_err(|e| GitError::GitRestoreFailed { detail: e.to_string() })?
                .data
                .clone(),
        ),
        _ => None,
    };
    drop(target_tree);

    let label = if title.is_empty() { entity_id } else { title };

    // Welcher Eintrag gemeint ist, sagt die Datei selbst: `entity_id` allein reicht
    // nicht, weil Texte einer Szene keine eigene ID haben.
    let wanted = match &target_blob {
        Some(bytes) => entity_in(bytes),
        None => std::fs::read(root.join(file_path)).ok().and_then(|bytes| entity_in(&bytes)),
    };

    // Früher stand der Szenentext in einer Versionsdatei. Solche Dateien werden
    // umgewandelt, sonst ersetzten sie die heutige Szene durch eine ohne Text.
    let scene_id = wanted.as_ref().and_then(|entity| match entity {
        Entity::Scene(scene) => Some(scene.common.id.clone()),
        _ => entity.scene_of_text().map(str::to_string),
    });
    if let Some(scene_id) = scene_id {
        let then = scene_files_in_tree(&repo, commit_id)?;
        let was_old = then.iter().any(|(_, entity, _)| matches!(entity, Entity::SceneVersion(_)));
        if was_old != folder_has_scene_versions(root) {
            let then: Vec<_> = then.into_iter().filter(|(_, entity, _)| {
                matches!(entity, Entity::Scene(scene) if scene.common.id == scene_id) || entity.scene_of_text() == Some(&scene_id)
            }).collect();
            if !was_old || (target_blob.is_none() && !then.is_empty()) {
                return Err(GitError::GitRestoreSceneFormat);
            }
            if target_blob.is_some() {
                let files = converted_restore(root, &then, file_path, &scene_id)?;
                return restore_files(root, commit_id, label, &files);
            }
        }
    }

    // Wo liegt der Eintrag heute? (Kann nach Umbenennen eine andere Datei sein.)
    let mut current = Vec::new();
    visit_worktree_paths(root, root, &mut |relative, full_path| {
        let holds_entity = || {
            let Some(wanted) = &wanted else { return false };
            std::fs::read(full_path).ok().and_then(|bytes| entity_in(&bytes))
                .is_some_and(|entity| crate::writer::same_identity(&entity, wanted))
        };
        if relative == file_path || (relative.ends_with(".md") && holds_entity()) {
            current.push(relative.to_string());
        }
        Ok(())
    })
    .map_err(|detail| GitError::GitRestoreFailed { detail })?;
    let mut files: Vec<(String, Option<Vec<u8>>)> = current.into_iter()
        .filter(|path| path != file_path)
        .map(|path| (path, None))
        .collect();
    files.push((file_path.to_string(), target_blob));
    restore_files(root, commit_id, label, &files)
}

// Schreibt die genannten Dateien (None = entfernen) zwischen zwei Sicherungspunkten.
fn restore_files(
    root: &Path,
    commit_id: &str,
    label: &str,
    files: &[(String, Option<Vec<u8>>)],
) -> Result<Option<CommitSummary>, GitError> {
    let touched: Vec<String> = files.iter().map(|(path, _)| path.clone()).collect();
    // Beide Sicherungspunkte enthalten NUR die Dateien dieses Eintrags: andere
    // ungesicherte Änderungen bleiben ungesichert, statt beim Verwerfen einer
    // einzelnen Änderung nebenbei mitgesichert zu werden.
    commit_paths(root, &format!("Vor Wiederherstellung von „{label}“"), &touched)
        .map_err(|detail| GitError::GitCheckpointFailed { detail })?;

    let restore = || -> Result<(), String> {
        for (relative, bytes) in files {
            let dest = root.join(relative);
            let Some(bytes) = bytes else {
                if dest.exists() {
                    std::fs::remove_file(&dest)
                        .map_err(|e| format!("Datei {relative} konnte nicht gelöscht werden: {e}"))?;
                }
                continue;
            };
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Verzeichnis {} konnte nicht angelegt werden: {e}", parent.display()))?;
            }
            std::fs::write(&dest, bytes)
                .map_err(|e| format!("Datei {} konnte nicht geschrieben werden: {e}", dest.display()))?;
        }
        Ok(())
    };
    restore().map_err(|detail| GitError::GitRestoreFailed { detail })?;

    let short = &commit_id[..commit_id.len().min(10)];
    commit_paths(root, &format!("Wiederhergestellt: „{label}“ von {short}"), &touched)
        .map_err(|detail| GitError::GitCheckpointFailed { detail })
}

// Committet nur `paths` (relativ zu root) im Stand der Platte — fehlende
// Dateien werden aus dem Tree entfernt —, alles andere bleibt wie in HEAD.
// Ok(None), wenn sich dadurch nichts ändert.
fn commit_paths(root: &Path, message: &str, paths: &[String]) -> Result<Option<CommitSummary>, String> {
    let repo = gix::open(root).map_err(|e| format!("Git-Repo konnte nicht geöffnet werden: {e}"))?;
    let head_id = repo.head_id().map_err(|e| format!("HEAD konnte nicht gelesen werden: {e}"))?.detach();
    let head_tree_id = repo
        .find_commit(head_id)
        .map_err(|e| format!("HEAD-Commit konnte nicht gelesen werden: {e}"))?
        .tree_id()
        .map_err(|e| format!("HEAD-Tree konnte nicht gelesen werden: {e}"))?
        .detach();
    let mut editor = repo
        .edit_tree(head_tree_id)
        .map_err(|e| format!("Tree-Editor konnte nicht erstellt werden: {e}"))?;
    for relative in paths {
        let full = root.join(relative);
        if full.is_file() {
            let bytes = std::fs::read(&full).map_err(|e| format!("Datei {relative} konnte nicht gelesen werden: {e}"))?;
            let blob = repo.write_blob(&bytes).map_err(|e| format!("Blob konnte nicht geschrieben werden: {e}"))?;
            editor
                .upsert(relative.as_str(), gix::objs::tree::EntryKind::Blob, blob)
                .map_err(|e| format!("Datei konnte nicht in den Tree eingefügt werden: {e}"))?;
        } else {
            editor
                .remove(relative.as_str())
                .map_err(|e| format!("Datei konnte nicht aus dem Tree entfernt werden: {e}"))?;
        }
    }
    let tree_id = editor.write().map_err(|e| format!("Tree konnte nicht geschrieben werden: {e}"))?.detach();
    if tree_id == head_tree_id {
        return Ok(None);
    }
    repo.index_from_tree(&tree_id)
        .map_err(|e| format!("Index konnte nicht aus dem Tree gebaut werden: {e}"))?
        .write(gix::index::write::Options::default())
        .map_err(|e| format!("Index konnte nicht geschrieben werden: {e}"))?;
    write_commit(&repo, tree_id, Some(head_id), &sanitize_message(message))
}

fn write_commit(
    repo: &gix::Repository,
    tree_id: gix::ObjectId,
    parent: Option<gix::ObjectId>,
    message: &str,
) -> Result<Option<CommitSummary>, String> {
    let time_raw = gix::date::Time::now_local_or_utc().to_string();
    let sig = gix::actor::SignatureRef {
        name: CHECKPOINT_AUTHOR_NAME.into(),
        email: CHECKPOINT_AUTHOR_EMAIL.into(),
        time: &time_raw,
    };
    let commit_id = repo
        .commit_as(sig, sig, "HEAD", message, tree_id, parent)
        .map_err(|e| format!("Commit fehlgeschlagen: {e}"))?;
    Ok(Some(CommitSummary {
        id: commit_id.to_string(),
        short_id: commit_id.to_hex_with_len(10).to_string(),
        timestamp: now_ts(),
    }))
}

fn folder_has_scene_versions(root: &Path) -> bool {
    crate::parser::load_entities(root).iter().any(|le| matches!(le.entity, Entity::SceneVersion(_)))
}

type SceneFile = (String, Entity, String);

// Szenen und ihre Texte aus einem Sicherungspunkt: Pfad, Eintrag, Inhalt.
fn scene_files_in_tree(repo: &gix::Repository, commit_id: &str) -> Result<Vec<SceneFile>, GitError> {
    let failed = |detail: String| GitError::GitRestoreFailed { detail };
    let mut recorder = gix::traverse::tree::Recorder::default();
    checkpoint_tree(repo, commit_id)?.traverse().breadthfirst(&mut recorder).map_err(|e| failed(e.to_string()))?;
    let mut files = Vec::new();
    for entry in recorder.records {
        if !entry.mode.is_blob() || !entry.filepath.ends_with(b".md") { continue; }
        let blob = repo.find_blob(entry.oid).map_err(|e| failed(e.to_string()))?;
        let Some(entity) = entity_in(&blob.data) else { continue };
        if !matches!(entity, Entity::Scene(_)) && entity.scene_of_text().is_none() { continue; }
        files.push((entry.filepath.to_string(), entity, String::from_utf8_lossy(&blob.data).into_owned()));
    }
    files.sort_by(|a, b| a.1.id().cmp(b.1.id()));
    Ok(files)
}

// Was `file_path` damals enthielt, in den heutigen Dateien der Szene: aus der Szenendatei
// kommen Metadaten und Zusammenfassung, aus der Versionsdatei Text, Beats und Notizen.
// Gibt es die Szene heute nicht mehr, kommt sie ganz zurück.
fn converted_restore(
    root: &Path,
    then: &[SceneFile],
    file_path: &str,
    scene_id: &str,
) -> Result<Vec<(String, Option<Vec<u8>>)>, GitError> {
    let failed = |detail: String| GitError::GitRestoreFailed { detail };
    let (scene_path, _, scene_then) = then.iter().find(|(_, entity, _)| matches!(entity, Entity::Scene(_)))
        .ok_or(GitError::GitRestoreSceneFormat)?;
    let versions: Vec<&SceneFile> = then.iter().filter(|(_, entity, _)| matches!(entity, Entity::SceneVersion(_))).collect();
    let picked = versions.iter().position(|(path, _, _)| path == file_path);
    let contents: Vec<&str> = match picked {
        Some(i) => vec![versions[i].2.as_str()],
        None => versions.iter().map(|(_, _, content)| content.as_str()).collect(),
    };
    let converted = crate::scene_format::convert(scene_then, &contents, crate::scene_format::chosen_version(scene_then, &contents), "", "")
        .map_err(failed)?;

    let mut scenes_today = Vec::new();
    let mut texts_today: HashMap<&'static str, Vec<PathBuf>> = HashMap::new();
    for loaded in crate::parser::load_entities(root) {
        match &loaded.entity {
            Entity::Scene(scene) if scene.common.id == scene_id => scenes_today.push(loaded.path),
            Entity::SceneBeats(text) if text.scene == scene_id => texts_today.entry("scene-beats").or_default().push(loaded.path),
            Entity::SceneNotes(text) if text.scene == scene_id => texts_today.entry("scene-notes").or_default().push(loaded.path),
            _ => {}
        }
    }
    if scenes_today.len() > 1 { return Err(failed(format!("Szene '{scene_id}' gibt es mehrfach"))); }
    let relative = |path: &Path| path.strip_prefix(root).unwrap_or(path).to_string_lossy().into_owned();
    let part = |content: &str, body: bool| crate::parser::body_offset(content)
        .map(|offset| if body { content[offset..].to_string() } else { content[..offset].to_string() })
        .ok_or_else(|| failed("Kein abgeschlossenes Frontmatter".into()));

    let mut files = Vec::new();
    if let Some(path) = scenes_today.first() {
        let today = std::fs::read_to_string(path).map_err(|e| failed(format!("{}: {e}", path.display())))?;
        let (metadata, text) = if picked.is_some() { (&today, &converted.scene) } else { (&converted.scene, &today) };
        files.push((relative(path), Some((part(metadata, false)? + &part(text, true)?).into_bytes())));
        if picked.is_none() { return Ok(files); }
    } else {
        files.push((scene_path.clone(), Some(converted.scene.into_bytes())));
    }
    for (kind, text) in [("scene-beats", &converted.beats), ("scene-notes", &converted.notes)] {
        let mut existing = texts_today.remove(kind).unwrap_or_default().into_iter();
        if !text.is_empty() {
            let content = crate::writer::side_text_content(kind, scene_id, &format!("{text}\n"));
            let path = match existing.next() {
                Some(path) => path,
                None => crate::writer::new_file_path(root, kind, &crate::writer::side_text_stem(kind, scene_id))
                    .map_err(|error| failed(error.to_string()))?,
            };
            files.push((relative(&path), Some(content.into_bytes())));
        }
        files.extend(existing.map(|path| (relative(&path), None)));
    }
    Ok(files)
}

fn entity_in(bytes: &[u8]) -> Option<Entity> {
    let frontmatter = crate::parser::extract_frontmatter(std::str::from_utf8(bytes).ok()?)?;
    crate::parser::parse_entity(&frontmatter).ok()
}

// Unix-Sekunden seit Epoch — gleiches Muster wie now_ts() in src-tauri/src/lib.rs.
fn now_ts() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

// Gemeinsame Dateiauswahl für Checkpoints und den Statusvergleich.
fn visit_worktree_files(
    root: &Path,
    dir: &Path,
    visit: &mut impl FnMut(&str, &[u8]) -> Result<(), String>,
) -> Result<(), String> {
    visit_worktree_paths(root, dir, &mut |relative, path| {
        let bytes = std::fs::read(path).map_err(|e| format!("Datei {} konnte nicht gelesen werden: {e}", path.display()))?;
        visit(relative, &bytes)
    })
}

fn visit_worktree_paths(
    root: &Path,
    dir: &Path,
    visit: &mut impl FnMut(&str, &Path) -> Result<(), String>,
) -> Result<(), String> {
    let entries =
        std::fs::read_dir(dir).map_err(|e| format!("Verzeichnis {} konnte nicht gelesen werden: {e}", dir.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("Verzeichniseintrag konnte nicht gelesen werden: {e}"))?;
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();

        if name == ".git" || IGNORED_FILENAMES.contains(&name.as_ref()) {
            continue;
        }

        let file_type = entry
            .file_type()
            .map_err(|e| format!("Dateityp konnte nicht gelesen werden: {e}"))?;
        if file_type.is_dir() {
            visit_worktree_paths(root, &path, visit)?;
            continue;
        }
        if !file_type.is_file() {
            continue; // Symlinks u.ä. bewusst übersprungen — Story-Ordner enthalten normalerweise keine.
        }

        let rel_path = path
            .strip_prefix(root)
            .map_err(|e| format!("Relativer Pfad konnte nicht gebildet werden: {e}"))?
            .to_string_lossy()
            .replace('\\', "/"); // Windows-Pfadtrenner -> Git-Tree-Konvention (immer '/')

        visit(&rel_path, &path)?;
    }
    Ok(())
}

// Reine Lesbarkeits-Sanitisierung für Commit-Messages (kein Sicherheitsrisiko
// — gix schreibt die Message direkt als Objekt-Bytes, keine Shell beteiligt):
// Whitespace/Zeilenumbrüche zu einzelnen Leerzeichen zusammenfassen und auf
// eine git-übliche Subject-Line-Länge kürzen.
fn sanitize_message(message: &str) -> String {
    let collapsed = message.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim();
    if trimmed.is_empty() {
        return "Checkpoint".to_string();
    }
    if trimmed.chars().count() > 72 {
        let truncated: String = trimmed.chars().take(71).collect();
        format!("{truncated}…")
    } else {
        trimmed.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("sweb_versioning_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn ensure_repo_legt_baseline_checkpoint_fuer_gefuellten_ordner_an() {
        let dir = temp_dir("baseline");
        std::fs::write(dir.join("story.md"), "---\ntype: story\n---\n").unwrap();

        ensure_repo(&dir).unwrap();

        let repo = gix::open(&dir).unwrap();
        let head = repo.head_commit().unwrap();
        assert_eq!(head.message_raw().unwrap(), "Initial-Checkpoint");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn commit_snapshot_ist_no_op_wenn_nichts_geaendert_hat() {
        let dir = temp_dir("noop");
        std::fs::write(dir.join("story.md"), "content").unwrap();
        ensure_repo(&dir).unwrap();

        let result = commit_snapshot(&dir, "Nochmal").unwrap();
        assert!(result.is_none(), "ohne Änderung darf kein Commit entstehen");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Beweis-Test für den git_checkpoint-Fallback (siehe dort): auch wenn
    // commit_snapshot mangels Änderung keinen neuen Commit anlegt, muss
    // head_summary trotzdem den bestehenden HEAD liefern — sonst bliebe
    // checkpoint_before auf der Chat-Nachricht in genau diesem (häufigsten)
    // Fall leer.
    #[test]
    fn head_summary_liefert_head_auch_ohne_neuen_commit() {
        let dir = temp_dir("head_summary_noop");
        std::fs::write(dir.join("story.md"), "content").unwrap();
        ensure_repo(&dir).unwrap();
        let expected = gix::open(&dir).unwrap().head_id().unwrap().to_string();

        assert!(
            commit_snapshot(&dir, "Nochmal").unwrap().is_none(),
            "Testvoraussetzung: ohne Änderung kein neuer Commit"
        );

        let summary = head_summary(&dir).unwrap().expect("HEAD sollte existieren");
        assert_eq!(summary.id, expected);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Setzt die Änderungszeit in die Vergangenheit, als hätte die Datei eine
    // Weile in Ruhe gelegen (siehe SETTLE_TIME) — sonst vertraut der Cache ihr nie.
    fn settle(path: &Path) {
        let past = std::time::SystemTime::now() - std::time::Duration::from_secs(10);
        std::fs::File::options().write(true).open(path).unwrap().set_modified(past).unwrap();
    }

    fn settle_all(dir: &Path) {
        visit_worktree_paths(dir, dir, &mut |_, path| { settle(path); Ok(()) }).unwrap();
    }

    fn write_settled(path: &Path, content: &str) {
        std::fs::write(path, content).unwrap();
        settle(path);
    }

    fn head_file(dir: &Path, path: &str) -> Option<String> {
        let repo = gix::open(dir).unwrap();
        let tree = repo.head_commit().unwrap().tree().unwrap();
        let entry = tree.lookup_entry_by_path(path).unwrap()?;
        let content = String::from_utf8(entry.object().unwrap().data.clone()).unwrap();
        Some(content)
    }

    #[test]
    fn commit_snapshot_cached_liest_nur_geaenderte_dateien() {
        let dir = temp_dir("cached-commit");
        std::fs::write(dir.join("scene.md"), "original").unwrap();
        std::fs::write(dir.join("cover.png"), vec![42; 1024 * 1024]).unwrap();
        ensure_repo(&dir).unwrap();
        settle_all(&dir);
        let mut cache = StatusCache::default();
        assert!(commit_snapshot_cached(&dir, "Vor", &mut cache).unwrap().is_none(), "ohne Änderung kein Commit");
        let first = cache.hashes;
        for _ in 0..3 {
            assert!(commit_snapshot_cached(&dir, "Vor", &mut cache).unwrap().is_none());
        }
        assert_eq!(cache.hashes, first, "unveränderte Dateien werden nicht neu gelesen");

        write_settled(&dir.join("scene.md"), "edited");
        assert!(commit_snapshot_cached(&dir, "Nach", &mut cache).unwrap().is_some());
        assert_eq!(cache.hashes, first + 1, "nur die geänderte Datei wird gelesen");
        assert_eq!(head_file(&dir, "scene.md").as_deref(), Some("edited"));
        assert!(!cache.has_changes(&dir).unwrap());
        std::fs::remove_dir_all(dir).unwrap();
    }

    // Die Statusanzeige berechnet Hashes nur; ein Checkpoint danach muss den
    // Inhalt trotzdem in die Objekt-DB schreiben, sonst zeigte der Commit auf
    // einen Blob, den es nicht gibt.
    #[test]
    fn commit_snapshot_cached_schreibt_blob_den_die_statusanzeige_nur_gehasht_hat() {
        let dir = temp_dir("cached-commit-missing-blob");
        std::fs::write(dir.join("scene.md"), "original").unwrap();
        ensure_repo(&dir).unwrap();
        settle_all(&dir);
        write_settled(&dir.join("new.md"), "never committed before");
        let mut cache = StatusCache::default();
        assert!(cache.has_changes(&dir).unwrap());
        let id = cache.blobs[&dir.join("new.md")].1;
        assert!(!gix::open(&dir).unwrap().has_object(id), "Testvoraussetzung: nur gehasht, nicht geschrieben");

        assert!(commit_snapshot_cached(&dir, "Nach", &mut cache).unwrap().is_some());
        assert!(gix::open(&dir).unwrap().has_object(id));
        assert_eq!(head_file(&dir, "new.md").as_deref(), Some("never committed before"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    // Zurück auf einen älteren Inhalt: Der Blob liegt schon in der Objekt-DB,
    // der Commit muss trotzdem wieder auf ihn zeigen.
    #[test]
    fn commit_snapshot_cached_erkennt_rueckkehr_zu_altem_inhalt() {
        let dir = temp_dir("cached-commit-revert");
        std::fs::write(dir.join("scene.md"), "original").unwrap();
        ensure_repo(&dir).unwrap();
        settle_all(&dir);
        let mut cache = StatusCache::default();
        write_settled(&dir.join("scene.md"), "edited");
        assert!(commit_snapshot_cached(&dir, "Nach", &mut cache).unwrap().is_some());
        write_settled(&dir.join("scene.md"), "original");
        assert!(commit_snapshot_cached(&dir, "Zurück", &mut cache).unwrap().is_some());
        assert_eq!(head_file(&dir, "scene.md").as_deref(), Some("original"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn commit_snapshot_cached_entfernt_geloeschte_dateien() {
        let dir = temp_dir("cached-commit-delete");
        std::fs::write(dir.join("scene.md"), "original").unwrap();
        std::fs::write(dir.join("old.md"), "goes away").unwrap();
        ensure_repo(&dir).unwrap();
        settle_all(&dir);
        let mut cache = StatusCache::default();
        assert!(!cache.has_changes(&dir).unwrap());
        std::fs::remove_file(dir.join("old.md")).unwrap();
        assert!(commit_snapshot_cached(&dir, "Nach", &mut cache).unwrap().is_some());
        assert_eq!(head_file(&dir, "old.md"), None);
        assert_eq!(head_file(&dir, "scene.md").as_deref(), Some("original"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    // Wie Git: Eine gerade erst geänderte Datei könnte im selben
    // Zeitstempel-Takt noch einmal geändert werden, ohne dass sich ihr Stempel
    // ändert. Bis sie SETTLE_TIME alt ist, wird sie daher immer neu gelesen.
    #[test]
    fn frisch_geaenderte_dateien_werden_immer_neu_gelesen() {
        let dir = temp_dir("cached-commit-racy");
        std::fs::write(dir.join("scene.md"), "original").unwrap();
        ensure_repo(&dir).unwrap();
        settle_all(&dir);
        let mut cache = StatusCache::default();
        assert!(!cache.has_changes(&dir).unwrap());
        let settled = cache.hashes;

        std::fs::write(dir.join("scene.md"), "edited").unwrap();
        assert!(commit_snapshot_cached(&dir, "Nach", &mut cache).unwrap().is_some());
        assert!(commit_snapshot_cached(&dir, "Nach", &mut cache).unwrap().is_none());
        assert_eq!(cache.hashes, settled + 2, "frisch geänderte Datei wird jedes Mal gelesen");

        settle(&dir.join("scene.md"));
        assert!(commit_snapshot_cached(&dir, "Nach", &mut cache).unwrap().is_none());
        assert!(commit_snapshot_cached(&dir, "Nach", &mut cache).unwrap().is_none());
        assert_eq!(cache.hashes, settled + 3, "nach dem Zur-Ruhe-Kommen genügt einmal");
        assert_eq!(head_file(&dir, "scene.md").as_deref(), Some("edited"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn status_cache_hashes_only_changed_files_and_tracks_head_and_deletions() {
        let dir = temp_dir("status-cache");
        std::fs::write(dir.join("scene.md"), "original").unwrap();
        std::fs::write(dir.join("cover.png"), vec![42; 1024 * 1024]).unwrap();
        ensure_repo(&dir).unwrap();
        settle_all(&dir);
        let mut cache = StatusCache::default();
        assert!(!cache.has_changes(&dir).unwrap());
        assert_eq!(cache.hashes, 3);
        for _ in 0..5 { assert!(!cache.has_changes(&dir).unwrap()); }
        assert_eq!(cache.hashes, 3, "Unchanged image and text must not be read/hashed again");

        write_settled(&dir.join("scene.md"), "edited");
        assert!(cache.has_changes(&dir).unwrap());
        assert_eq!(cache.hashes, 4, "Only the edited document is hashed");
        assert!(cache.has_changes(&dir).unwrap());
        assert_eq!(cache.hashes, 4);
        write_settled(&dir.join("scene.md"), "original");
        assert!(!cache.has_changes(&dir).unwrap(), "Reverting text clears the dirty flag");
        assert_eq!(cache.hashes, 5);

        write_settled(&dir.join("new.md"), "new document");
        assert!(cache.has_changes(&dir).unwrap());
        assert_eq!(cache.hashes, 6);
        commit_snapshot(&dir, "New document").unwrap();
        assert!(!cache.has_changes(&dir).unwrap(), "HEAD must be observed independently of file changes");
        assert_eq!(cache.hashes, 6);
        std::fs::remove_file(dir.join("new.md")).unwrap();
        assert!(cache.has_changes(&dir).unwrap());
        assert_eq!(cache.hashes, 6);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn status_cache_detects_replacement_with_preserved_size_and_mtime() {
        let dir = temp_dir("status-cache-replacement");
        let file = dir.join("scene.md");
        std::fs::write(&file, "aaaa").unwrap();
        ensure_repo(&dir).unwrap();
        settle_all(&dir);
        let mut cache = StatusCache::default();
        assert!(!cache.has_changes(&dir).unwrap());
        let modified = std::fs::metadata(&file).unwrap().modified().unwrap();
        let replacement = dir.join("replacement.tmp");
        std::fs::write(&replacement, "bbbb").unwrap();
        std::fs::File::options().write(true).open(&replacement).unwrap().set_modified(modified).unwrap();
        std::fs::rename(replacement, file).unwrap();
        assert!(cache.has_changes(&dir).unwrap());
        assert_eq!(cache.hashes, 3);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn status_cache_keeps_story_roots_separate() {
        let a = temp_dir("status-cache-a");
        let b = temp_dir("status-cache-b");
        std::fs::write(a.join("scene.md"), "story a").unwrap();
        std::fs::write(b.join("scene.md"), "story b").unwrap();
        ensure_repo(&a).unwrap(); ensure_repo(&b).unwrap();
        settle_all(&a); settle_all(&b);
        let mut cache = StatusCache::default();
        assert!(!cache.has_changes(&a).unwrap());
        assert!(!cache.has_changes(&b).unwrap());
        assert_eq!(cache.hashes, 4);
        assert!(!cache.has_changes(&a).unwrap());
        assert_eq!(cache.hashes, 4, "Switching back must reuse the hashes of story a");
        std::fs::write(b.join("scene.md"), "story b edited").unwrap();
        assert!(cache.has_changes(&b).unwrap());
        assert!(!cache.has_changes(&a).unwrap(), "An edit in b must not affect a");
        std::fs::remove_dir_all(a).unwrap(); std::fs::remove_dir_all(b).unwrap();
    }

    #[test]
    fn has_uncommitted_changes_erkennt_aenderung_und_commit() {
        let dir = temp_dir("has-changes");
        std::fs::write(dir.join("a.md"), "eins").unwrap();
        ensure_repo(&dir).unwrap();
        assert!(!has_uncommitted_changes(&dir).unwrap());
        let repo = gix::open(&dir).unwrap();
        let head = repo.head_id().unwrap().detach();
        let index_path = dir.join(".git/index");
        let index = std::fs::read(&index_path).unwrap();
        let nested = dir.join("Scenes");
        std::fs::create_dir(&nested).unwrap();
        let draft = b"Nicht gesicherter Entwurf";
        let draft_id = gix::objs::compute_hash(repo.object_hash(), gix::objs::Kind::Blob, draft).unwrap();
        std::fs::write(nested.join("draft.md"), draft).unwrap();
        let objects_before = repo.objects.iter().unwrap().count();

        assert!(has_uncommitted_changes(&dir).unwrap());
        let repo = gix::open(&dir).unwrap();
        assert!(repo.find_object(draft_id).is_err());
        assert_eq!(repo.objects.iter().unwrap().count(), objects_before);
        assert_eq!(repo.head_id().unwrap().detach(), head);
        assert_eq!(std::fs::read(&index_path).unwrap(), index);

        commit_snapshot(&dir, "Manuell").unwrap();
        assert!(!has_uncommitted_changes(&dir).unwrap());
        std::fs::write(nested.join(".DS_Store"), "ignorieren").unwrap();
        assert!(!has_uncommitted_changes(&dir).unwrap());
        std::fs::write(dir.join("a.md"), "zwei").unwrap();
        assert!(has_uncommitted_changes(&dir).unwrap());
        std::fs::write(dir.join("a.md"), "eins").unwrap();
        assert!(!has_uncommitted_changes(&dir).unwrap());
        std::fs::remove_file(nested.join("draft.md")).unwrap();
        assert!(has_uncommitted_changes(&dir).unwrap());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn has_uncommitted_changes_legt_keinen_checkpoint_an() {
        let dir = temp_dir("status-without-checkpoint");
        std::fs::write(dir.join("a.md"), "Noch ungesichert").unwrap();
        assert!(has_uncommitted_changes(&dir).unwrap());
        assert!(!dir.join(".git").exists());
        assert!(!dir.join(".gitignore").exists());

        let repo = gix::init(&dir).unwrap();
        assert!(has_uncommitted_changes(&dir).unwrap());
        assert!(repo.head_id().is_err());
        assert!(!dir.join(".git/index").exists());
        assert_eq!(repo.objects.iter().unwrap().count(), 0);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn head_summary_ist_none_ohne_jeden_commit() {
        let dir = temp_dir("head_summary_empty");
        // Bewusst gix::init statt ensure_repo: ensure_repo legt sofort einen
        // Initial-Checkpoint an, genau der Fall (unborn HEAD), der hier
        // geprüft werden soll, wäre damit gar nicht erreichbar.
        gix::init(&dir).unwrap();

        let summary = head_summary(&dir).unwrap();
        assert!(summary.is_none(), "ein Repo ohne jeden Commit hat kein HEAD");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn commit_snapshot_committet_aenderungen() {
        let dir = temp_dir("change");
        std::fs::write(dir.join("story.md"), "v1").unwrap();
        ensure_repo(&dir).unwrap();

        std::fs::write(dir.join("story.md"), "v2").unwrap();
        let result = commit_snapshot(&dir, "  Zweiter   Checkpoint  \n").unwrap();
        assert!(result.is_some(), "geänderter Inhalt muss einen Commit erzeugen");

        let repo = gix::open(&dir).unwrap();
        let head = repo.head_commit().unwrap();
        assert_eq!(head.message_raw().unwrap(), "Zweiter Checkpoint");
        assert_eq!(head.parent_ids().count(), 1);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn ensure_repo_laesst_bestehendes_repo_unangetastet() {
        let dir = temp_dir("existing");
        std::fs::write(dir.join("story.md"), "content").unwrap();
        ensure_repo(&dir).unwrap();
        let repo = gix::open(&dir).unwrap();
        let first_head = repo.head_id().unwrap().detach();

        // Zweiter Aufruf ohne Änderungen: kein neuer Commit, .git bleibt gleich.
        ensure_repo(&dir).unwrap();
        let repo = gix::open(&dir).unwrap();
        let second_head = repo.head_id().unwrap().detach();
        assert_eq!(first_head, second_head);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn commit_snapshot_haelt_index_synchron_zu_head() {
        // Regressionstest: der Tree-Editor schreibt Objekte am Index vorbei
        // (siehe Kommentar in commit_snapshot). Ohne den expliziten
        // index_from_tree-Schritt bliebe .git/index leer, und `git status`
        // zeigte fälschlich JEDE Datei als "gelöscht, zum Commit vorgemerkt"
        // an — reine Kosmetik, aber genau die Verwirrung, die dieses
        // Sicherheitsnetz eigentlich vermeiden soll.
        let dir = temp_dir("indexsync");
        std::fs::write(dir.join("story.md"), "content").unwrap();
        ensure_repo(&dir).unwrap();

        let repo = gix::open(&dir).unwrap();
        assert!(dir.join(".git/index").exists(), ".git/index muss nach einem Commit existieren");

        // 2 Einträge: story.md + die .gitignore, die ensure_repo bei frischem
        // Init selbst anlegt (und die deshalb auch schon im Baseline-Commit
        // steckt).
        let index = repo.open_index().unwrap();
        assert_eq!(index.entries().len(), 2);
        assert!(index.entry_index_by_path("story.md".into()).is_ok());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn commit_snapshot_repariert_index_auch_im_no_op_fall() {
        // Simuliert ein Repo, das eine ältere Sweb-Version ohne den
        // Index-Schreibschritt angelegt hat (Commit vorhanden, .git/index
        // fehlt). Ein Checkpoint OHNE inhaltliche Änderung muss den Index
        // trotzdem reparieren, nicht nur bei einem neuen Commit.
        let dir = temp_dir("indexheal");
        std::fs::write(dir.join("story.md"), "content").unwrap();
        ensure_repo(&dir).unwrap();
        std::fs::remove_file(dir.join(".git/index")).unwrap();
        assert!(!dir.join(".git/index").exists());

        let result = commit_snapshot(&dir, "Nochmal").unwrap();
        assert!(result.is_none(), "kein inhaltlicher Unterschied -> kein neuer Commit");
        assert!(dir.join(".git/index").exists(), "Index muss trotzdem geschrieben worden sein");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn commit_snapshot_ignoriert_os_muell() {
        let dir = temp_dir("osjunk");
        std::fs::write(dir.join("story.md"), "content").unwrap();
        std::fs::write(dir.join(".DS_Store"), "junk").unwrap();
        ensure_repo(&dir).unwrap();

        let repo = gix::open(&dir).unwrap();
        let tree = repo.head_commit().unwrap().tree().unwrap();
        assert!(tree.find_entry(".DS_Store").is_none(), ".DS_Store darf nicht im Tree landen");
        assert!(tree.find_entry("story.md").is_some());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restore_reports_invalid_and_unavailable_checkpoint_ids() {
        let dir = temp_dir("restore-checkpoint-errors");
        let file = dir.join("story.md");
        std::fs::write(&file, "Current story").unwrap();
        ensure_repo(&dir).unwrap();

        let Err(error) = restore_snapshot(&dir, "invalid") else {
            panic!("expected invalid checkpoint ID");
        };
        assert_eq!(serde_json::to_value(error).unwrap(), serde_json::json!({
            "code": "git_invalid_checkpoint_id",
            "id": "invalid",
        }));

        let missing = "1111111111111111111111111111111111111111";
        assert!(matches!(
            restore_snapshot(&dir, missing),
            Err(GitError::GitCheckpointUnavailable { id, .. }) if id == missing
        ));
        assert_eq!(std::fs::read_to_string(file).unwrap(), "Current story");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restore_snapshot_stellt_geaenderte_datei_wieder_her() {
        let dir = temp_dir("restore_change");
        std::fs::write(dir.join("story.md"), "v1").unwrap();
        ensure_repo(&dir).unwrap();
        let before = gix::open(&dir).unwrap().head_id().unwrap().to_string();

        std::fs::write(dir.join("story.md"), "v2").unwrap();
        commit_snapshot(&dir, "Zweiter Stand").unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("story.md")).unwrap(), "v2");

        restore_snapshot(&dir, &before).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("story.md")).unwrap(), "v1");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restore_snapshot_entfernt_dateien_die_im_ziel_fehlen() {
        let dir = temp_dir("restore_delete");
        std::fs::write(dir.join("story.md"), "content").unwrap();
        ensure_repo(&dir).unwrap();
        let before = gix::open(&dir).unwrap().head_id().unwrap().to_string();

        std::fs::write(dir.join("neu.md"), "neu").unwrap();
        commit_snapshot(&dir, "Neue Datei").unwrap();
        assert!(dir.join("neu.md").exists());

        restore_snapshot(&dir, &before).unwrap();
        assert!(!dir.join("neu.md").exists(), "im Ziel-Tree fehlende Datei muss gelöscht werden");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Reproduziert den Fall, der reale Wiederherstellungen abstürzen ließ
    // (siehe Kommentar in restore_snapshot): ein Pfad ist in einem Commit
    // eine einzelne Datei, im nächsten ein ganzer Unterordner mit mehreren
    // Dateien (z.B. eine Szene, die der Agent in mehrere Teile aufgeteilt
    // hat) -- gix meldet dafür zusätzlich zu den Datei-Änderungen einen
    // Tree-Eintrag für den Ordner selbst, dessen id kein Blob ist.
    #[test]
    fn restore_snapshot_kommt_mit_datei_zu_ordner_wechsel_klar() {
        let dir = temp_dir("restore_file_to_folder");
        std::fs::write(dir.join("scene.md"), "eine Szene").unwrap();
        ensure_repo(&dir).unwrap();
        let before = gix::open(&dir).unwrap().head_id().unwrap().to_string();

        // scene.md wird durch einen Ordner mit mehreren Teil-Dateien ersetzt.
        std::fs::remove_file(dir.join("scene.md")).unwrap();
        std::fs::create_dir_all(dir.join("scene")).unwrap();
        std::fs::write(dir.join("scene/teil-1.md"), "Teil 1").unwrap();
        std::fs::write(dir.join("scene/teil-2.md"), "Teil 2").unwrap();
        commit_snapshot(&dir, "Szene aufgeteilt").unwrap();

        restore_snapshot(&dir, &before).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("scene.md")).unwrap(), "eine Szene");
        assert!(!dir.join("scene/teil-1.md").exists());
        assert!(!dir.join("scene/teil-2.md").exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restore_snapshot_sichert_nie_eingecheckte_manuelle_aenderung_vorher_ab() {
        let dir = temp_dir("restore_safety");
        std::fs::write(dir.join("story.md"), "v1").unwrap();
        ensure_repo(&dir).unwrap();
        let before = gix::open(&dir).unwrap().head_id().unwrap().to_string();

        std::fs::write(dir.join("story.md"), "v2").unwrap();
        commit_snapshot(&dir, "Zweiter Stand").unwrap();

        // Manuelle Änderung NACH dem letzten Checkpoint, nie selbst committet.
        std::fs::write(dir.join("story.md"), "manuell, nie eingecheckt").unwrap();

        restore_snapshot(&dir, &before).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("story.md")).unwrap(), "v1");

        // Die manuelle Änderung darf trotzdem nicht spurlos verschwunden sein
        // -- sie muss als Sicherheits-Checkpoint im Verlauf auffindbar sein.
        let repo = gix::open(&dir).unwrap();
        let mut found = false;
        let mut commit = repo.head_commit().unwrap();
        loop {
            let tree = commit.tree().unwrap();
            if let Some(entry) = tree.find_entry("story.md") {
                if entry.object().unwrap().data == b"manuell, nie eingecheckt" {
                    found = true;
                    break;
                }
            }
            let next_parent = commit.parent_ids().next().map(|id| id.detach());
            match next_parent {
                Some(parent_id) => commit = repo.find_commit(parent_id).unwrap(),
                None => break,
            }
        }
        assert!(found, "nie eingecheckte manuelle Änderung muss im Sicherheits-Checkpoint auffindbar bleiben");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restore_snapshot_auf_aktuellen_head_ist_no_op() {
        let dir = temp_dir("restore_noop");
        std::fs::write(dir.join("story.md"), "content").unwrap();
        ensure_repo(&dir).unwrap();
        let head = gix::open(&dir).unwrap().head_id().unwrap().to_string();

        let result = restore_snapshot(&dir, &head).unwrap();
        assert!(result.is_none(), "Wiederherstellung auf den aktuellen Stand darf keinen neuen Commit erzeugen");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn log_listet_punkte_neueste_zuerst_und_erkennt_eigene() {
        let dir = temp_dir("log");
        std::fs::write(dir.join("a.md"), "1").unwrap();
        ensure_repo(&dir).unwrap();
        std::fs::write(dir.join("a.md"), "2").unwrap();
        commit_snapshot(&dir, "Nach Agent-Antwort").unwrap().unwrap();
        std::fs::write(dir.join("a.md"), "3").unwrap();
        let manual = commit_manual(&dir, "Kapitel 2 fertig").unwrap().unwrap();

        let entries = log(&dir, None, 10).unwrap();
        let summary: Vec<(&str, bool)> = entries.iter().map(|e| (e.message.as_str(), e.manual)).collect();
        assert_eq!(
            summary,
            vec![("Kapitel 2 fertig", true), ("Nach Agent-Antwort", false), ("Initial-Checkpoint", false)]
        );
        assert_eq!(entries[0].id, manual.id);
        assert_eq!(entries[0].parent.as_deref(), Some(entries[1].id.as_str()));
        assert!(entries[2].parent.is_none());

        // Seitenweise: ab dem Elternteil des ersten weiter.
        let rest = log(&dir, entries[0].parent.as_deref(), 1).unwrap();
        assert_eq!(rest.len(), 1);
        assert_eq!(rest[0].message, "Nach Agent-Antwort");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restore_entry_holt_nur_diesen_eintrag_zurueck() {
        let dir = temp_dir("restore_entry");
        std::fs::write(dir.join("tom.md"), "---\ntype: character\nid: tom\ntitle: Tom\nrole: alt\n---\n").unwrap();
        std::fs::write(dir.join("ida.md"), "---\ntype: character\nid: ida\ntitle: Ida\nrole: alt\n---\n").unwrap();
        ensure_repo(&dir).unwrap();
        let old = gix::open(&dir).unwrap().head_id().unwrap().to_string();

        // Tom wird umbenannt (andere Datei) und geändert, Ida nur geändert.
        std::fs::remove_file(dir.join("tom.md")).unwrap();
        std::fs::write(dir.join("thomas.md"), "---\ntype: character\nid: tom\ntitle: Thomas\nrole: neu\n---\n").unwrap();
        std::fs::write(dir.join("ida.md"), "---\ntype: character\nid: ida\ntitle: Ida\nrole: neu\n---\n").unwrap();

        let result = restore_entry(&dir, &old, "tom.md", "tom", "Tom").unwrap();
        assert!(result.is_some());
        assert!(std::fs::read_to_string(dir.join("tom.md")).unwrap().contains("role: alt"));
        assert!(!dir.join("thomas.md").exists(), "der umbenannte Eintrag darf nicht doppelt bleiben");
        assert!(std::fs::read_to_string(dir.join("ida.md")).unwrap().contains("role: neu"), "Ida bleibt unberührt");
        assert!(
            has_uncommitted_changes(&dir).unwrap(),
            "Idas Änderung bleibt ungesichert, statt beim Zurückholen von Tom mitgesichert zu werden"
        );
        let (_, open) = worktree_changes(&dir, &mut StatusCache::default()).unwrap();
        let open: Vec<&str> = open.iter().map(|c| c.path.as_str()).collect();
        assert_eq!(open, vec!["ida.md"], "Tom ist vollständig gesichert, nur Ida offen");

        // Der ungesicherte Stand steckt im Sicherheitspunkt davor.
        let entries = log(&dir, None, 10).unwrap();
        assert!(entries[0].message.starts_with("Wiederhergestellt: „Tom“"));
        assert_eq!(entries[1].message, "Vor Wiederherstellung von „Tom“");
        assert!(!entries[0].manual && !entries[1].manual);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Beats und Notizen haben keine eigene ID: die Texte anderer Szenen und die
    // Szene selbst sind andere Einträge und dürfen nicht verschwinden.
    #[test]
    fn restore_entry_laesst_texte_anderer_szenen_stehen() {
        let dir = temp_dir("restore_entry_texts");
        let write = |file: &str, entity_type: &str, scene: &str, text: &str| {
            let key = if entity_type == "scene" { "id" } else { "scene" };
            std::fs::write(dir.join(file), format!("---\ntype: {entity_type}\n{key}: {scene}\n---\n{text}\n")).unwrap();
        };
        write("hafen.md", "scene", "hafen", "alt");
        write("hafen-beats.md", "scene-beats", "hafen", "alt");
        write("hafen-notes.md", "scene-notes", "hafen", "alt");
        write("markt-beats.md", "scene-beats", "markt", "alt");
        ensure_repo(&dir).unwrap();
        let old = gix::open(&dir).unwrap().head_id().unwrap().to_string();

        // Die Beats liegen heute unter einem anderen Namen, der Rest ist geändert,
        // ein weiterer Text kam dazu.
        std::fs::remove_file(dir.join("hafen-beats.md")).unwrap();
        write("ankunft.md", "scene-beats", "hafen", "neu");
        write("hafen.md", "scene", "hafen", "neu");
        write("hafen-notes.md", "scene-notes", "hafen", "neu");
        write("markt-beats.md", "scene-beats", "markt", "neu");
        write("turm-beats.md", "scene-beats", "turm", "neu");

        restore_entry(&dir, &old, "hafen-beats.md", "hafen", "").unwrap();
        let read = |file: &str| std::fs::read_to_string(dir.join(file)).unwrap_or_default();
        assert!(read("hafen-beats.md").contains("alt"));
        assert!(!dir.join("ankunft.md").exists(), "derselbe Text darf nicht doppelt bleiben");
        for file in ["hafen.md", "hafen-notes.md", "markt-beats.md", "turm-beats.md"] {
            assert!(read(file).contains("neu"), "{file} bleibt unberührt");
        }

        // Ein Text, den es damals nicht gab: nur er verschwindet.
        restore_entry(&dir, &old, "turm-beats.md", "turm", "").unwrap();
        assert!(!dir.join("turm-beats.md").exists());
        assert!(dir.join("hafen-beats.md").exists() && dir.join("markt-beats.md").exists());

        // Die Szene zurückzuholen lässt ihre Beats und Notizen stehen.
        restore_entry(&dir, &old, "hafen.md", "hafen", "").unwrap();
        assert!(read("hafen.md").contains("alt") && read("hafen-notes.md").contains("neu") && dir.join("hafen-beats.md").exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Ein Stand im früheren Format und eine heutige Story im neuen.
    fn converted_story(name: &str) -> (PathBuf, String) {
        let dir = temp_dir(name);
        std::fs::write(dir.join("hafen.md"), "---\ntype: scene\nid: hafen\ntitle: Hafen\ndate: alt\nselected-version: V1\n---\n\n# Hafen\n\nKurz.\n").unwrap();
        std::fs::write(dir.join("hafen_V1.md"), "---\ntype: scene-version\nid: V1\nscene: hafen\n---\n\n## Beats\n\n- alt\n\n## Ausformulierung\n\nAlter Text\n").unwrap();
        std::fs::write(dir.join("ida.md"), "---\ntype: character\nid: ida\nrole: alt\n---\n").unwrap();
        ensure_repo(&dir).unwrap();
        let old = gix::open(&dir).unwrap().head_id().unwrap().to_string();
        crate::scene_format::migrate_story(&dir).unwrap();
        std::fs::write(dir.join("hafen.md"), "---\ntype: scene\nid: hafen\ntitle: Hafen\ndate: neu\n---\nHeutiger Text\n").unwrap();
        std::fs::write(dir.join("Scenes/hafen-notes.md"), "---\ntype: scene-notes\nscene: hafen\n---\nneu\n").unwrap();
        std::fs::write(dir.join("Scenes/hafen-beats.md"), "---\ntype: scene-beats\nscene: hafen\n---\nneu\n").unwrap();
        (dir, old)
    }

    #[test]
    fn restore_entry_wandelt_einen_frueheren_szenentext_um() {
        let (dir, old) = converted_story("restore_old_text");
        restore_entry(&dir, &old, "hafen_V1.md", "V1", "Hafen").unwrap().unwrap();
        let read = |file: &str| std::fs::read_to_string(dir.join(file)).unwrap();
        // Der Text von damals, die Metadaten von heute.
        assert_eq!(read("hafen.md"), "---\ntype: scene\nid: hafen\ntitle: Hafen\ndate: neu\n---\nAlter Text\n");
        assert!(read("Scenes/hafen-beats.md").ends_with("---\n- alt\n"));
        assert!(!dir.join("Scenes/hafen-notes.md").exists(), "damals gab es keine Notizen");
        assert!(!dir.join("hafen_V1.md").exists());
        assert!(!has_uncommitted_changes(&dir).unwrap());

        // Der verdrängte Stand steckt im Sicherungspunkt davor.
        let before = log(&dir, None, 2).unwrap()[1].id.clone();
        restore_snapshot(&dir, &before).unwrap();
        assert!(read("hafen.md").ends_with("Heutiger Text\n") && read("Scenes/hafen-notes.md").ends_with("neu\n"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restore_entry_holt_fruehere_metadaten_ohne_den_text_zu_aendern() {
        let (dir, old) = converted_story("restore_old_metadata");
        restore_entry(&dir, &old, "hafen.md", "hafen", "Hafen").unwrap().unwrap();
        let scene = std::fs::read_to_string(dir.join("hafen.md")).unwrap();
        assert_eq!(scene, "---\ntype: scene\nid: hafen\ntitle: Hafen\ndate: alt\nsummary: Kurz.\n---\nHeutiger Text\n");
        assert!(std::fs::read_to_string(dir.join("Scenes/hafen-beats.md")).unwrap().ends_with("neu\n"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restore_entry_holt_eine_geloeschte_szene_aus_dem_frueheren_format_ganz_zurueck() {
        let (dir, old) = converted_story("restore_old_deleted");
        crate::writer::delete_scene(&dir, "hafen").unwrap();
        restore_entry(&dir, &old, "hafen.md", "hafen", "Hafen").unwrap().unwrap();
        let scene = std::fs::read_to_string(dir.join("hafen.md")).unwrap();
        assert!(scene.contains("summary: Kurz.") && scene.ends_with("---\nAlter Text\n"));
        assert!(std::fs::read_to_string(dir.join("Scenes/hafen-beats.md")).unwrap().ends_with("- alt\n"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restore_entry_verweigert_was_im_anderen_format_kein_gegenstueck_hat() {
        let (dir, old) = converted_story("restore_other_format");
        let new = commit_snapshot(&dir, "neu").unwrap().unwrap().id;
        // Die Beats standen damals in der Versionsdatei; sie einfach zu löschen wäre falsch.
        assert!(matches!(restore_entry(&dir, &old, "Scenes/hafen-beats.md", "hafen", ""), Err(GitError::GitRestoreSceneFormat)));
        assert!(dir.join("Scenes/hafen-beats.md").exists());
        // Andere Einträge gehen wie immer.
        std::fs::write(dir.join("ida.md"), "---\ntype: character\nid: ida\nrole: neu\n---\n").unwrap();
        restore_entry(&dir, &old, "ida.md", "ida", "").unwrap();
        assert!(std::fs::read_to_string(dir.join("ida.md")).unwrap().contains("role: alt"));
        // Umgekehrt: eine Story im früheren Format nimmt keine neuen Szenendateien auf.
        restore_snapshot(&dir, &old).unwrap();
        assert!(matches!(restore_entry(&dir, &new, "hafen.md", "hafen", ""), Err(GitError::GitRestoreSceneFormat)));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
