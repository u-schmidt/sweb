use std::path::Path;

// ============ Versioning ============
// Unsichtbares Sicherheitsnetz: jede Story bekommt ein lokales Git-Repo, das
// vor/nach jedem Chat-Turn einen Checkpoint bekommt (siehe git_checkpoint in
// src-tauri/src/lib.rs). Kein Merge, kein Remote, kein Netzwerk — nur Init,
// Objekte schreiben und committen. Bewusst NICHT git2/libgit2: gix ist reines
// Rust ohne C-Compiler-Abhängigkeit beim Bauen, und genau dieser schmale
// Funktionsumfang (Init + Objekt-DB-Schreiben) ist gix' stabilster, am besten
// erprobter Bereich — Checkout/Index/Status (gix' unreifere Ecken) werden
// bewusst nie angefasst, weil Wiederherstellung in dieser Version extern über
// die normale git-CLI/einen GUI-Client passiert, nicht in der App.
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

// Dateien, die nie Teil eines Checkpoints werden — reiner Betriebssystem-Müll,
// kein Story-Inhalt (Bilder unter `images/` sind echter Inhalt und werden
// bewusst NICHT ausgeschlossen).
const IGNORED_FILENAMES: &[&str] = &[".DS_Store", "Thumbs.db", "desktop.ini"];

#[derive(serde::Serialize)]
pub struct CommitSummary {
    pub short_id: String,
    pub timestamp: i64,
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
    let repo = gix::open(root).map_err(|e| format!("Git-Repo konnte nicht geöffnet werden: {e}"))?;

    let empty_tree_id = gix::ObjectId::empty_tree(repo.object_hash());
    let mut editor = repo
        .edit_tree(empty_tree_id)
        .map_err(|e| format!("Tree-Editor konnte nicht erstellt werden: {e}"))?;

    write_dir_into_tree(&repo, &mut editor, root, root)?;

    let tree_id = editor
        .write()
        .map_err(|e| format!("Tree konnte nicht geschrieben werden: {e}"))?
        .detach();

    // Der Tree-Editor (siehe oben) schreibt direkt Objekte, ohne über den
    // Git-Index zu gehen — bewusst, um gix' unreifere Index/Status-Schicht zu
    // umgehen. Ohne diesen Schritt bliebe `.git/index` leer/veraltet, und
    // externe Tools (git status/add/commit) hielten fälschlich ALLE Dateien
    // für "gelöscht, zum Commit vorgemerkt" — reine Index-Inkonsistenz, keine
    // echten Datenverluste, aber genau die Art Verwirrung, die diese Funktion
    // eigentlich vermeiden soll (Wiederherstellung passiert extern per CLI).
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

    let time_raw = gix::date::Time::now_local_or_utc().to_string();
    let sig = gix::actor::SignatureRef {
        name: CHECKPOINT_AUTHOR_NAME.into(),
        email: CHECKPOINT_AUTHOR_EMAIL.into(),
        time: &time_raw,
    };
    let message = sanitize_message(message);
    let commit_id = repo
        .commit_as(sig, sig, "HEAD", &message, tree_id, parent)
        .map_err(|e| format!("Commit fehlgeschlagen: {e}"))?;

    Ok(Some(CommitSummary {
        short_id: commit_id.to_hex_with_len(10).to_string(),
        timestamp: now_ts(),
    }))
}

// Unix-Sekunden seit Epoch — gleiches Muster wie now_ts() in src-tauri/src/lib.rs.
fn now_ts() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

// Läuft `dir` rekursiv ab und fügt jede Datei (außer `.git` und dem
// OS-Müll-Denylist) unter ihrem zu `root` relativen Pfad in den Tree-Editor
// ein. Verzeichnisse entstehen implizit durch verschachtelte Pfade — der
// Editor legt Zwischen-Trees selbst an.
fn write_dir_into_tree(
    repo: &gix::Repository,
    editor: &mut gix::object::tree::Editor<'_>,
    root: &Path,
    dir: &Path,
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
            write_dir_into_tree(repo, editor, root, &path)?;
            continue;
        }
        if !file_type.is_file() {
            continue; // Symlinks u.ä. bewusst übersprungen — Story-Ordner enthalten normalerweise keine.
        }

        let bytes = std::fs::read(&path).map_err(|e| format!("Datei {} konnte nicht gelesen werden: {e}", path.display()))?;
        let blob_id = repo
            .write_blob(bytes)
            .map_err(|e| format!("Blob konnte nicht geschrieben werden: {e}"))?;

        let rel_path = path
            .strip_prefix(root)
            .map_err(|e| format!("Relativer Pfad konnte nicht gebildet werden: {e}"))?
            .to_string_lossy()
            .replace('\\', "/"); // Windows-Pfadtrenner -> Git-Tree-Konvention (immer '/')

        editor
            .upsert(rel_path.as_str(), gix::objs::tree::EntryKind::Blob, blob_id)
            .map_err(|e| format!("Datei konnte nicht in den Tree eingefügt werden: {e}"))?;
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
}
