use crate::model::{
    Chapter, Character, Common, Concept, Document, Entity, Event, Location, Relationship, Scene,
    SceneVersion, Story,
};
use crate::parser::{self, extract_body, extract_frontmatter};
use std::collections::{HashMap, HashSet};
use std::path::Path;

// ============ "Was hat sich geändert?"-Diff ============
// Baut auf dem git-Sicherheitsnetz auf (siehe versioning.rs): jeder Chat-Turn
// ist bereits von einem "Vorher"- und einem "Nachher"-Checkpoint-Commit
// eingerahmt. Statt einen rohen Text-/YAML-Diff zu zeigen, wird jede
// geänderte Datei re-geparst (wie load_entities es auch tut) und Feld für
// Feld verglichen — so liest sich das Ergebnis in Begriffen der Entitäten
// ("Charakter Tom: Rolle geändert"), nicht in Frontmatter-Zeilen.

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum DiffKind {
    Added,
    Removed,
    Modified,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FieldDiff {
    Scalar {
        field: String,
        before: Option<String>,
        after: Option<String>,
    },
    List {
        field: String,
        added: Vec<String>,
        removed: Vec<String>,
    },
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct EntityDiff {
    pub entity_id: String,
    pub entity_type: String,
    pub title: String,
    // Datei des Eintrags (im "nachher"-Stand, bei Entfernten im "vorher"-Stand)
    // — für "nur diesen Eintrag zurückholen". Ältere gespeicherte Diffs im
    // Chat-Verlauf haben das Feld noch nicht.
    #[serde(default)]
    pub path: String,
    pub kind: DiffKind,
    pub fields: Vec<FieldDiff>,
    pub body_changed: bool,
    // Nur befüllt, wenn body_changed (bzw. bei Added/Removed immer der
    // jeweils einzige vorhandene Stand) -- roher Body-Text für den
    // Zeilen-Diff-Viewer im ChatPanel (siehe BodyDiffModal.tsx). Bei reinen
    // Feld-Änderungen ohne Body-Änderung bleiben beide None, um die ohnehin
    // schon große Diff-Antwort nicht mit ungenutztem Text aufzublähen.
    pub body_before: Option<String>,
    pub body_after: Option<String>,
}

// Vergleicht zwei Checkpoint-Commits und liefert eine Liste geänderter
// Entitäten. Rührt NIE an HEAD/Index (anders als restore_snapshot) — beide
// Commit-IDs sind zum Zeitpunkt des Aufrufs bereits vollständig geschriebene,
// bereits abgeschlossene Checkpoints, deshalb ohne Sperre aufrufbar (siehe
// git_diff_turn in src-tauri/src/lib.rs).
pub fn diff_commits(
    root: &Path,
    before_id: &str,
    after_id: &str,
) -> Result<Vec<EntityDiff>, crate::versioning::GitError> {
    use crate::versioning::{checkpoint_tree, GitError};

    let repo = gix::open(root).map_err(|e| GitError::GitRepositoryUnavailable { detail: e.to_string() })?;
    let before_tree = checkpoint_tree(&repo, before_id)?;
    let after_tree = checkpoint_tree(&repo, after_id)?;

    let changes = repo
        .diff_tree_to_tree(Some(&before_tree), Some(&after_tree), Some(gix::diff::Options::default()))
        .map_err(|e| GitError::GitDiffFailed { detail: e.to_string() })?;

    let mut result = Vec::new();
    for change in changes {
        use gix::bstr::ByteSlice;
        use gix::object::tree::diff::ChangeDetached;
        let (location, before, after) = match change {
            ChangeDetached::Addition { location, id, .. } => (location, None, Some(id)),
            ChangeDetached::Deletion { location, id, .. } => (location, Some(id), None),
            ChangeDetached::Modification { location, id, previous_id, .. } => (location, Some(previous_id), Some(id)),
            ChangeDetached::Rewrite { .. } => {
                unreachable!("Rewrite-Tracking ist mit Options::default() deaktiviert")
            }
        };
        if !is_md_path(&location) {
            continue;
        }
        let read = |id: Option<gix::ObjectId>| -> Result<Option<Vec<u8>>, ()> {
            match id {
                None => Ok(None),
                Some(id) => repo.find_blob(id).map(|blob| Some(blob.data.clone())).map_err(|_| ()),
            }
        };
        let (Ok(before), Ok(after)) = (read(before), read(after)) else { continue };
        let path = location.to_str_lossy().into_owned();
        if let Some(diff) = entity_diff(&path, before.as_deref(), after.as_deref(), true) {
            result.push(diff);
        }
    }
    Ok(result)
}

// Was hat sich seit dem letzten Sicherungspunkt geändert? Gleiche Darstellung
// wie diff_commits, nur ist "nachher" der Ordner auf der Platte. Andere
// Dateien (Bilder …) kommen nur als Pfad zurück.
#[derive(Debug, serde::Serialize)]
pub struct WorktreeDiff {
    // Der Stand, mit dem verglichen wurde (für "Änderung verwerfen").
    pub head: Option<String>,
    pub entities: Vec<EntityDiff>,
    pub other_files: Vec<String>,
}

pub fn diff_worktree(
    root: &Path,
    cache: &mut crate::versioning::StatusCache,
) -> Result<WorktreeDiff, crate::versioning::GitError> {
    use crate::versioning::GitError;
    let (head, changes) = crate::versioning::worktree_changes(root, cache)
        .map_err(|detail| GitError::GitStatusFailed { detail })?;
    let repo = gix::open(root).map_err(|e| GitError::GitRepositoryUnavailable { detail: e.to_string() })?;
    let mut entities = Vec::new();
    let mut other_files = Vec::new();
    for change in changes {
        if !change.path.ends_with(".md") {
            other_files.push(change.path);
            continue;
        }
        let before = match change.head {
            Some(id) => match repo.find_blob(id) {
                Ok(blob) => Some(blob.data.clone()),
                Err(_) => continue,
            },
            None => None,
        };
        let after = if change.exists_on_disk {
            match std::fs::read(root.join(&change.path)) {
                Ok(bytes) => Some(bytes),
                Err(_) => continue,
            }
        } else {
            None
        };
        match entity_diff(&change.path, before.as_deref(), after.as_deref(), true) {
            Some(diff) => entities.push(diff),
            // Keine lesbare Entität (z.B. Markdown ohne Frontmatter) — trotzdem zeigen.
            None => other_files.push(change.path),
        }
    }
    Ok(WorktreeDiff { head, entities, other_files })
}

// Eine Datei vorher/nachher als Entitäts-Änderung (None: unlesbar oder ohne
// inhaltlichen Unterschied).
// `keep_unlisted`: auch dann liefern, wenn sich nur Angaben geändert haben, die
// der Feldvergleich nicht kennt — im Verlauf soll keine geänderte Datei
// stillschweigend fehlen.
fn entity_diff(path: &str, before: Option<&[u8]>, after: Option<&[u8]>, keep_unlisted: bool) -> Option<EntityDiff> {
    match (before, after) {
        (None, Some(after)) => {
            let (entity, body) = parse_blob(after)?;
            Some(EntityDiff {
                entity_id: entity.id().to_string(),
                entity_type: entity.entity_type().to_string(),
                title: entity.title().to_string(),
                path: path.to_string(),
                kind: DiffKind::Added,
                fields: Vec::new(),
                body_changed: true,
                body_before: None,
                body_after: Some(body),
            })
        }
        (Some(before), None) => {
            let (entity, body) = parse_blob(before)?;
            Some(EntityDiff {
                entity_id: entity.id().to_string(),
                entity_type: entity.entity_type().to_string(),
                title: entity.title().to_string(),
                path: path.to_string(),
                kind: DiffKind::Removed,
                fields: Vec::new(),
                body_changed: false,
                body_before: Some(body),
                body_after: None,
            })
        }
        (Some(before), Some(after)) => {
            let (before_entity, before_body) = parse_blob(before)?;
            let (after_entity, after_body) = parse_blob(after)?;
            let fields = diff_entity_fields(&before_entity, &after_entity);
            let body_changed = before_body != after_body;
            if fields.is_empty() && !body_changed && !keep_unlisted {
                return None;
            }
            Some(EntityDiff {
                entity_id: after_entity.id().to_string(),
                entity_type: after_entity.entity_type().to_string(),
                title: after_entity.title().to_string(),
                path: path.to_string(),
                kind: DiffKind::Modified,
                fields,
                body_changed,
                body_before: body_changed.then(|| before_body.clone()),
                body_after: body_changed.then(|| after_body.clone()),
            })
        }
        (None, None) => None,
    }
}

fn is_md_path(location: &gix::bstr::BString) -> bool {
    use gix::bstr::ByteSlice;
    location.to_str().map(|s| s.ends_with(".md")).unwrap_or(false)
}

// Liest Frontmatter + Body aus rohen Blob-Bytes, exakt derselbe Pfad wie
// load_entities() für Dateien auf Disk (parser::extract_frontmatter ->
// parser::parse_entity -> parser::extract_body). Kaputte/unbekannte Blobs
// werden übersprungen statt die ganze Diff-Berechnung scheitern zu lassen —
// gleiche Fehlertoleranz wie load_entities.
fn parse_blob(bytes: &[u8]) -> Option<(Entity, String)> {
    let content = String::from_utf8_lossy(bytes);
    let frontmatter = extract_frontmatter(&content)?;
    match parser::parse_entity(&frontmatter) {
        Ok(entity) => Some((entity, extract_body(&content))),
        Err(msg) => {
            eprintln!("Diff: Blob übersprungen ({msg})");
            None
        }
    }
}

fn diff_entity_fields(before: &Entity, after: &Entity) -> Vec<FieldDiff> {
    match (before, after) {
        (Entity::Scene(b), Entity::Scene(a)) => diff_scene(b, a),
        (Entity::Character(b), Entity::Character(a)) => diff_character(b, a),
        (Entity::Location(b), Entity::Location(a)) => diff_location(b, a),
        (Entity::SceneVersion(b), Entity::SceneVersion(a)) => diff_scene_version(b, a),
        // Außer der Szene nur Text; der steht im Body-Vergleich.
        (Entity::SceneBeats(b), Entity::SceneBeats(a)) | (Entity::SceneNotes(b), Entity::SceneNotes(a))
        | (Entity::SceneRemarks(b), Entity::SceneRemarks(a)) =>
            diff_scalar("Szene", Some(&b.scene), Some(&a.scene)).into_iter().collect(),
        (Entity::Story(b), Entity::Story(a)) => diff_story(b, a),
        (Entity::Chapter(b), Entity::Chapter(a)) => diff_chapter(b, a),
        (Entity::Event(b), Entity::Event(a)) => diff_event(b, a),
        (Entity::Concept(b), Entity::Concept(a)) => diff_concept(b, a),
        (Entity::Document(b), Entity::Document(a)) => diff_document(b, a),
        // Sollte praktisch nie vorkommen (gleiche id, unterschiedlicher Typ) —
        // statt zu crashen, einen einzelnen synthetischen Feld-Diff zeigen.
        _ => vec![FieldDiff::Scalar {
            field: "Typ".to_string(),
            before: Some(before.entity_type().to_string()),
            after: Some(after.entity_type().to_string()),
        }],
    }
}

fn non_empty(s: &str) -> Option<&str> {
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

fn diff_scalar(field: &'static str, before: Option<&str>, after: Option<&str>) -> Option<FieldDiff> {
    if before == after {
        return None;
    }
    Some(FieldDiff::Scalar {
        field: field.to_string(),
        before: before.map(String::from),
        after: after.map(String::from),
    })
}

fn diff_list(field: &'static str, before: &[String], after: &[String]) -> Option<FieldDiff> {
    let before_set: HashSet<&String> = before.iter().collect();
    let after_set: HashSet<&String> = after.iter().collect();
    let added: Vec<String> = after.iter().filter(|x| !before_set.contains(x)).cloned().collect();
    let removed: Vec<String> = before.iter().filter(|x| !after_set.contains(x)).cloned().collect();
    if added.is_empty() && removed.is_empty() {
        return None;
    }
    Some(FieldDiff::List { field: field.to_string(), added, removed })
}

// Beziehungen sind Structs, kein Klartext — (target, label, reverse_label)
// zusammen bilden die Identität für den Set-Diff. Eine reine Label-Änderung
// auf demselben target zeigt sich deshalb als "alt entfernt, neu hinzugefügt",
// nicht als eigene "geändert"-Variante — bewusst einfach gehalten.
fn relationship_display(r: &Relationship) -> String {
    if r.label.is_empty() {
        r.target.clone()
    } else {
        format!("{} ({})", r.label, r.target)
    }
}

fn relationship_key(r: &Relationship) -> String {
    format!("{}\u{0}{}\u{0}{}", r.target, r.label, r.reverse_label.as_deref().unwrap_or(""))
}

fn diff_relationships(field: &'static str, before: &[Relationship], after: &[Relationship]) -> Option<FieldDiff> {
    let before_keys: HashMap<String, ()> = before.iter().map(|r| (relationship_key(r), ())).collect();
    let after_keys: HashMap<String, ()> = after.iter().map(|r| (relationship_key(r), ())).collect();
    let added: Vec<String> = after
        .iter()
        .filter(|r| !before_keys.contains_key(&relationship_key(r)))
        .map(relationship_display)
        .collect();
    let removed: Vec<String> = before
        .iter()
        .filter(|r| !after_keys.contains_key(&relationship_key(r)))
        .map(relationship_display)
        .collect();
    if added.is_empty() && removed.is_empty() {
        return None;
    }
    Some(FieldDiff::List { field: field.to_string(), added, removed })
}

fn diff_common(before: &Common, after: &Common) -> Vec<FieldDiff> {
    [
        diff_scalar("Titel", non_empty(&before.title), non_empty(&after.title)),
        diff_scalar("Status", non_empty(&before.status), non_empty(&after.status)),
    ]
    .into_iter()
    .flatten()
    .collect()
}

fn diff_scene(before: &Scene, after: &Scene) -> Vec<FieldDiff> {
    let mut fields = diff_common(&before.common, &after.common);
    fields.extend(
        [
            diff_scalar("Fokus", before.focus.as_deref(), after.focus.as_deref()),
            diff_list("Charaktere", &before.characters, &after.characters),
            diff_scalar("Ort", before.location.as_deref(), after.location.as_deref()),
            diff_scalar("Kapitel", before.chapter.as_deref(), after.chapter.as_deref()),
            diff_scalar(
                "Zeitlicher Vorgänger",
                before.timeline_after.as_deref(),
                after.timeline_after.as_deref(),
            ),
            diff_scalar("Event", before.event.as_deref(), after.event.as_deref()),
            diff_scalar("Datum", non_empty(&before.date), non_empty(&after.date)),
            diff_scalar("Zusammenfassung", before.summary.as_deref(), after.summary.as_deref()),
        ]
        .into_iter()
        .flatten(),
    );
    fields
}

fn diff_character(before: &Character, after: &Character) -> Vec<FieldDiff> {
    let mut fields = diff_common(&before.common, &after.common);
    fields.extend(
        [
            diff_scalar("Rolle", before.role.as_deref(), after.role.as_deref()),
            diff_scalar("Art", before.kind.as_deref(), after.kind.as_deref()),
            diff_list("Aliase", &before.aliases, &after.aliases),
        ]
        .into_iter()
        .flatten(),
    );
    if let Some(rel) = diff_relationships("Beziehungen", &before.relationships, &after.relationships) {
        fields.push(rel);
    }
    fields
}

fn diff_location(before: &Location, after: &Location) -> Vec<FieldDiff> {
    let mut fields = diff_common(&before.common, &after.common);
    fields.extend(
        [diff_scalar(
            "Übergeordneter Ort",
            before.parent.as_deref(),
            after.parent.as_deref(),
        )]
        .into_iter()
        .flatten(),
    );
    fields
}

fn diff_scene_version(before: &SceneVersion, after: &SceneVersion) -> Vec<FieldDiff> {
    let mut fields = diff_common(&before.common, &after.common);
    fields.extend(
        [
            diff_scalar("Szene", non_empty(&before.scene), non_empty(&after.scene)),
            diff_scalar("Label", non_empty(&before.label), non_empty(&after.label)),
        ]
        .into_iter()
        .flatten(),
    );
    fields
}

fn pronunciations(story: &Story) -> Vec<String> {
    story.pronunciation.iter().map(|(word, spoken)| format!("{word} → {spoken}")).collect()
}

fn diff_story(before: &Story, after: &Story) -> Vec<FieldDiff> {
    let mut fields = diff_common(&before.common, &after.common);
    fields.extend(
        [
            diff_scalar("Genre", non_empty(&before.genre), non_empty(&after.genre)),
            diff_list("Welt-Lore", &before.world_lore, &after.world_lore),
            diff_list("Guidelines", &before.guidelines, &after.guidelines),
            diff_list("Aussprache", &pronunciations(before), &pronunciations(after)),
        ]
        .into_iter()
        .flatten(),
    );
    fields
}

fn diff_chapter(before: &Chapter, after: &Chapter) -> Vec<FieldDiff> {
    let mut fields = diff_common(&before.common, &after.common);
    fields.extend(
        [
            diff_list("Reihenfolge", &before.order, &after.order),
            diff_scalar("Vorgänger-Kapitel", before.after.as_deref(), after.after.as_deref()),
        ]
        .into_iter()
        .flatten(),
    );
    fields
}

fn diff_event(before: &Event, after: &Event) -> Vec<FieldDiff> {
    let mut fields = diff_common(&before.common, &after.common);
    let before_importance = before.importance.map(|v| v.to_string());
    let after_importance = after.importance.map(|v| v.to_string());
    fields.extend(
        [
            diff_scalar(
                "Zeitlicher Vorgänger",
                before.timeline_after.as_deref(),
                after.timeline_after.as_deref(),
            ),
            diff_scalar("Beschreibung", non_empty(&before.description), non_empty(&after.description)),
            diff_scalar("Datum", non_empty(&before.date), non_empty(&after.date)),
            diff_scalar("Wichtigkeit", before_importance.as_deref(), after_importance.as_deref()),
            diff_scalar("Kategorie", before.category.as_deref(), after.category.as_deref()),
        ]
        .into_iter()
        .flatten(),
    );
    fields
}

fn diff_concept(before: &Concept, after: &Concept) -> Vec<FieldDiff> {
    let mut fields = diff_common(&before.common, &after.common);
    fields.extend([diff_scalar("Art", before.kind.as_deref(), after.kind.as_deref())].into_iter().flatten());
    fields
}

fn diff_document(before: &Document, after: &Document) -> Vec<FieldDiff> {
    diff_common(&before.common, &after.common)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::versioning::{commit_snapshot, ensure_repo};

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("sweb_diff_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn head_id(dir: &Path) -> String {
        gix::open(dir).unwrap().head_id().unwrap().to_string()
    }

    #[test]
    fn erkennt_geaendertes_skalares_feld() {
        let dir = temp_dir("scalar");
        std::fs::create_dir_all(dir.join("Characters")).unwrap();
        std::fs::write(
            dir.join("Characters/tom.md"),
            "---\ntype: character\nid: tom\ntitle: Tom\nrole: Protagonist\n---\n",
        )
        .unwrap();
        ensure_repo(&dir).unwrap();
        let before = head_id(&dir);

        std::fs::write(
            dir.join("Characters/tom.md"),
            "---\ntype: character\nid: tom\ntitle: Tom\nrole: Protagonist, Reisender\n---\n",
        )
        .unwrap();
        let after = commit_snapshot(&dir, "Rolle geändert").unwrap().unwrap().id;

        let diffs = diff_commits(&dir, &before, &after).unwrap();
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].entity_id, "tom");
        assert_eq!(diffs[0].fields.len(), 1);
        match &diffs[0].fields[0] {
            FieldDiff::Scalar { field, before, after } => {
                assert_eq!(*field, "Rolle");
                assert_eq!(before.as_deref(), Some("Protagonist"));
                assert_eq!(after.as_deref(), Some("Protagonist, Reisender"));
            }
            other => panic!("erwartete Scalar, bekam {other:?}"),
        }

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn erkennt_liste_hinzugefuegt_und_entfernt() {
        let dir = temp_dir("list");
        std::fs::create_dir_all(dir.join("Characters")).unwrap();
        std::fs::write(
            dir.join("Characters/tom.md"),
            "---\ntype: character\nid: tom\ntitle: Tom\naliases: [J., Tomy]\n---\n",
        )
        .unwrap();
        ensure_repo(&dir).unwrap();
        let before = head_id(&dir);

        std::fs::write(
            dir.join("Characters/tom.md"),
            "---\ntype: character\nid: tom\ntitle: Tom\naliases: [J., Der Surfer]\n---\n",
        )
        .unwrap();
        let after = commit_snapshot(&dir, "Alias geändert").unwrap().unwrap().id;

        let diffs = diff_commits(&dir, &before, &after).unwrap();
        assert_eq!(diffs.len(), 1);
        match &diffs[0].fields[0] {
            FieldDiff::List { field, added, removed } => {
                assert_eq!(*field, "Aliase");
                assert_eq!(added, &vec!["Der Surfer".to_string()]);
                assert_eq!(removed, &vec!["Tomy".to_string()]);
            }
            other => panic!("erwartete List, bekam {other:?}"),
        }

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn erkennt_beziehung_hinzugefuegt() {
        let dir = temp_dir("relationship");
        std::fs::create_dir_all(dir.join("Characters")).unwrap();
        std::fs::write(
            dir.join("Characters/tom.md"),
            "---\ntype: character\nid: tom\ntitle: Tom\n---\n",
        )
        .unwrap();
        ensure_repo(&dir).unwrap();
        let before = head_id(&dir);

        std::fs::write(
            dir.join("Characters/tom.md"),
            "---\ntype: character\nid: tom\ntitle: Tom\nrelationships:\n  - target: felix\n    label: Mentor von\n---\n",
        )
        .unwrap();
        let after = commit_snapshot(&dir, "Beziehung hinzugefügt").unwrap().unwrap().id;

        let diffs = diff_commits(&dir, &before, &after).unwrap();
        assert_eq!(diffs.len(), 1);
        match &diffs[0].fields[0] {
            FieldDiff::List { field, added, removed } => {
                assert_eq!(*field, "Beziehungen");
                assert_eq!(added, &vec!["Mentor von (felix)".to_string()]);
                assert!(removed.is_empty());
            }
            other => panic!("erwartete List, bekam {other:?}"),
        }

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn erkennt_neue_entitaet() {
        let dir = temp_dir("added");
        ensure_repo(&dir).unwrap();
        let before = head_id(&dir);

        std::fs::create_dir_all(dir.join("Characters")).unwrap();
        std::fs::write(
            dir.join("Characters/felix.md"),
            "---\ntype: character\nid: felix\ntitle: Felix\n---\n",
        )
        .unwrap();
        let after = commit_snapshot(&dir, "Felix hinzugefügt").unwrap().unwrap().id;

        let diffs = diff_commits(&dir, &before, &after).unwrap();
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].entity_id, "felix");
        assert_eq!(diffs[0].kind, DiffKind::Added);
        assert_eq!(diffs[0].body_before, None);
        assert_eq!(diffs[0].body_after, Some(String::new()));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn erkennt_geloeschte_entitaet() {
        let dir = temp_dir("removed");
        std::fs::create_dir_all(dir.join("Characters")).unwrap();
        std::fs::write(
            dir.join("Characters/felix.md"),
            "---\ntype: character\nid: felix\ntitle: Felix\n---\n",
        )
        .unwrap();
        ensure_repo(&dir).unwrap();
        let before = head_id(&dir);

        std::fs::remove_file(dir.join("Characters/felix.md")).unwrap();
        let after = commit_snapshot(&dir, "Felix gelöscht").unwrap().unwrap().id;

        let diffs = diff_commits(&dir, &before, &after).unwrap();
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].entity_id, "felix");
        assert_eq!(diffs[0].kind, DiffKind::Removed);
        assert_eq!(diffs[0].body_before, Some(String::new()));
        assert_eq!(diffs[0].body_after, None);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn erkennt_geaenderten_body() {
        let dir = temp_dir("body");
        std::fs::create_dir_all(dir.join("Characters")).unwrap();
        std::fs::write(
            dir.join("Characters/tom.md"),
            "---\ntype: character\nid: tom\ntitle: Tom\n---\nZeile eins\nZeile zwei\n",
        )
        .unwrap();
        ensure_repo(&dir).unwrap();
        let before = head_id(&dir);

        std::fs::write(
            dir.join("Characters/tom.md"),
            "---\ntype: character\nid: tom\ntitle: Tom\n---\nZeile eins\nZeile ZWEI geändert\n",
        )
        .unwrap();
        let after = commit_snapshot(&dir, "Body geändert").unwrap().unwrap().id;

        let diffs = diff_commits(&dir, &before, &after).unwrap();
        assert_eq!(diffs.len(), 1);
        assert!(diffs[0].body_changed);
        assert_eq!(diffs[0].body_before.as_deref(), Some("Zeile eins\nZeile zwei"));
        assert_eq!(diffs[0].body_after.as_deref(), Some("Zeile eins\nZeile ZWEI geändert"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn body_bleibt_leer_wenn_nur_felder_sich_aendern() {
        // Reine Feld-Änderung ohne Body-Änderung soll body_before/body_after
        // NICHT befüllen -- sonst würde jede noch so kleine Metadaten-
        // Änderung unnötig den ganzen (potenziell langen) Body-Text
        // mitschicken (siehe Kommentar an EntityDiff.body_before).
        let dir = temp_dir("body_unchanged");
        std::fs::write(
            dir.join("story.md"),
            "---\ntype: character\nid: tom\ntitle: Tom\nrole: Protagonist\n---\nUnverändert.\n",
        )
        .unwrap();
        ensure_repo(&dir).unwrap();
        let before = head_id(&dir);

        std::fs::write(
            dir.join("story.md"),
            "---\ntype: character\nid: tom\ntitle: Tom\nrole: Reisender\n---\nUnverändert.\n",
        )
        .unwrap();
        let after = commit_snapshot(&dir, "Rolle geändert").unwrap().unwrap().id;

        let diffs = diff_commits(&dir, &before, &after).unwrap();
        assert_eq!(diffs.len(), 1);
        assert!(!diffs[0].body_changed);
        assert_eq!(diffs[0].body_before, None);
        assert_eq!(diffs[0].body_after, None);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn ignoriert_nicht_md_dateien() {
        let dir = temp_dir("nonmd");
        std::fs::create_dir_all(dir.join("images")).unwrap();
        std::fs::write(dir.join("images/pic.png"), "v1").unwrap();
        ensure_repo(&dir).unwrap();
        let before = head_id(&dir);

        std::fs::write(dir.join("images/pic.png"), "v2").unwrap();
        let after = commit_snapshot(&dir, "Bild geändert").unwrap().unwrap().id;

        let diffs = diff_commits(&dir, &before, &after).unwrap();
        assert!(diffs.is_empty(), "Bild-Änderungen dürfen nicht als Entity-Diff auftauchen");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn worktree_diff_zeigt_ungesicherte_eintraege_und_andere_dateien() {
        let dir = temp_dir("worktree");
        std::fs::create_dir_all(dir.join("Characters")).unwrap();
        std::fs::write(dir.join("Characters/tom.md"), "---\ntype: character\nid: tom\ntitle: Tom\nrole: A\n---\nText\n").unwrap();
        std::fs::write(dir.join("Characters/ida.md"), "---\ntype: character\nid: ida\ntitle: Ida\n---\n").unwrap();
        std::fs::write(dir.join("pic.png"), "v1").unwrap();
        ensure_repo(&dir).unwrap();
        let mut cache = crate::versioning::StatusCache::default();
        let clean = diff_worktree(&dir, &mut cache).unwrap();
        assert!(clean.entities.is_empty() && clean.other_files.is_empty());
        assert_eq!(clean.head.as_deref(), Some(head_id(&dir).as_str()));

        std::fs::write(dir.join("Characters/tom.md"), "---\ntype: character\nid: tom\ntitle: Tom\nrole: B\n---\nText\n").unwrap();
        std::fs::remove_file(dir.join("Characters/ida.md")).unwrap();
        std::fs::write(dir.join("Characters/max.md"), "---\ntype: character\nid: max\ntitle: Max\n---\n").unwrap();
        std::fs::write(dir.join("pic.png"), "v2").unwrap();

        let diff = diff_worktree(&dir, &mut cache).unwrap();
        let kinds: Vec<(&str, &DiffKind, &str)> =
            diff.entities.iter().map(|e| (e.entity_id.as_str(), &e.kind, e.path.as_str())).collect();
        assert_eq!(
            kinds,
            vec![
                ("ida", &DiffKind::Removed, "Characters/ida.md"),
                ("max", &DiffKind::Added, "Characters/max.md"),
                ("tom", &DiffKind::Modified, "Characters/tom.md"),
            ]
        );
        assert_eq!(diff.other_files, vec!["pic.png".to_string()]);

        std::fs::remove_dir_all(&dir).unwrap();
    }
}
