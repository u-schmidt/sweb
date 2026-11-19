//! Revisions identify the complete bytes loaded; timestamps are display data only.
use crate::{model::Entity, parser, persistence, write_error::WriteError, writer};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::Path;

pub fn content_revision(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[derive(Debug, Serialize)]
pub struct RevisionContent {
    pub body: String,
    pub revision: String,
}
#[derive(Debug, Serialize)]
pub struct BodySaveError {
    pub kind: &'static str,
    #[serde(flatten)]
    pub error: WriteError,
    pub current: Option<RevisionContent>,
}
impl BodySaveError {
    fn io(error: WriteError) -> Self {
        Self {
            kind: "io",
            error,
            current: None,
        }
    }

    fn conflict(path: &Path, content: &str) -> Self {
        Self {
            kind: "conflict",
            error: WriteError::FileChanged {
                path: path.display().to_string(),
            },
            current: Some(RevisionContent {
                body: parser::extract_body(content),
                revision: content_revision(content.as_bytes()),
            }),
        }
    }
}
#[derive(Debug, Serialize)]
pub struct BodySaveReceipt {
    pub revision: String,
    pub modified_at: String,
}

fn same_identity(a: &Entity, b: &Entity) -> bool {
    match (a, b) {
        (Entity::SceneVersion(a), Entity::SceneVersion(b)) => {
            a.scene == b.scene && a.common.id == b.common.id
        }
        _ => a.entity_type() == b.entity_type() && a.id() == b.id(),
    }
}
fn read_target(path: &Path, entity: &Entity) -> Result<String, BodySaveError> {
    let content = std::fs::read_to_string(path)
        .map_err(|error| BodySaveError::io(WriteError::io(path, error)))?;
    let yaml = parser::extract_frontmatter(&content).ok_or_else(|| {
        BodySaveError::io(WriteError::InvalidFrontmatter {
            path: path.display().to_string(),
        })
    })?;
    let current = parser::parse_entity(&yaml)
        .map_err(|detail| BodySaveError::io(WriteError::from(detail)))?;
    if !same_identity(&current, entity) {
        return Err(BodySaveError::io(WriteError::FileChanged {
            path: path.display().to_string(),
        }));
    }
    Ok(content)
}

/// A text save never reserializes metadata or repoints structural chains.
/// A final byte comparison runs under Sweb's write lock, immediately before the in-place write.
/// Other processes do not share that lock, and plain filesystems offer no compare-and-write.
pub fn save_body(
    root: &Path,
    entity: &Entity,
    body: &str,
    expected_revision: &str,
) -> Result<BodySaveReceipt, BodySaveError> {
    let target = writer::resolve_entity_path(root, entity).map_err(BodySaveError::io)?;
    let original = read_target(&target, entity)?;
    if content_revision(original.as_bytes()) != expected_revision {
        return Err(BodySaveError::conflict(&target, &original));
    }
    // extract_frontmatter also accepts an unterminated block; replacing its "body" would drop the metadata.
    let offset = parser::body_offset(&original).ok_or_else(|| {
        BodySaveError::io(WriteError::InvalidFrontmatter {
            path: target.display().to_string(),
        })
    })?;
    let prefix = &original[..offset];
    // A closing delimiter at EOF needs a newline before the first body line.
    let separator = if prefix.ends_with('\n') {
        ""
    } else if prefix.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let replacement = format!("{prefix}{separator}{body}");
    if !persistence::write_if_unchanged(&target, original.as_bytes(), replacement.as_bytes())
        .map_err(|error| BodySaveError::io(WriteError::io(&target, error)))?
    {
        let current = read_target(&target, entity)?;
        return Err(BodySaveError::conflict(&target, &current));
    }
    let modified_at = std::fs::metadata(&target)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs().to_string())
        .unwrap_or_default();
    Ok(BodySaveReceipt {
        revision: content_revision(replacement.as_bytes()),
        modified_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    fn fixture(content: &str) -> (std::path::PathBuf, std::path::PathBuf, Entity) {
        let dir = std::env::temp_dir().join(format!(
            "sweb-revision-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.md");
        std::fs::write(&path, content).unwrap();
        let entity = parser::load_one(&path).unwrap().entity;
        (dir, path, entity)
    }
    const BASE: &str = "---\ntype: character\nid: a\ntitle: A\n---\nbase";
    #[test]
    fn stale_body_and_metadata_revisions_leave_external_file_intact() {
        for external in [
            BASE.replace("base", "external"),
            BASE.replace("title: A", "title: New"),
            format!("{BASE}\n"),
        ] {
            let (dir, path, entity) = fixture(BASE);
            let revision = parser::load_one(&path).unwrap().revision;
            std::fs::write(&path, &external).unwrap();
            let error = save_body(&dir, &entity, "local", &revision).unwrap_err();
            assert_eq!(error.kind, "conflict");
            let payload = serde_json::to_value(&error).unwrap();
            assert_eq!(payload["kind"], "conflict");
            assert_eq!(payload["code"], "file_changed");
            assert_eq!(payload["current"]["body"], parser::extract_body(&external));
            assert_eq!(std::fs::read_to_string(&path).unwrap(), external);
            assert_eq!(
                error.current.unwrap().revision,
                content_revision(external.as_bytes())
            );
            std::fs::remove_dir_all(dir).unwrap();
        }
    }
    #[test]
    fn preserves_exact_frontmatter_and_newline_bytes_despite_stale_entity_fields() {
        let original = "---\r\ntype: character\r\nid: a\r\ntitle: 'Original' # comment\r\ncustom: {nested: [one, two]}\r\n---\r\nbase";
        let (dir, path, mut entity) = fixture(original);
        if let Entity::Character(ref mut character) = entity {
            character.common.title = "STALE".into();
        }
        let receipt = save_body(
            &dir,
            &entity,
            "new body",
            &content_revision(original.as_bytes()),
        )
        .unwrap();
        let expected = original.replace("base", "new body");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), expected);
        assert_eq!(receipt.revision, parser::load_one(&path).unwrap().revision);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn explicit_retry_uses_new_revision_and_retains_new_metadata() {
        let (dir, path, entity) = fixture(BASE);
        let revision = content_revision(BASE.as_bytes());
        let external = BASE.replace("title: A", "title: New");
        std::fs::write(&path, &external).unwrap();
        let current = save_body(&dir, &entity, "local", &revision)
            .unwrap_err()
            .current
            .unwrap();
        let receipt = save_body(&dir, &entity, "local", &current.revision).unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            external.replace("base", "local")
        );
        assert_ne!(receipt.revision, current.revision);
        assert!(save_body(&dir, &entity, "again", &current.revision).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn deleted_or_reidentified_file_is_not_recreated_or_modified() {
        let (dir, path, entity) = fixture(BASE);
        std::fs::remove_file(&path).unwrap();
        assert!(save_body(&dir, &entity, "local", &content_revision(BASE.as_bytes())).is_err());
        assert!(!path.exists());
        let changed = BASE.replace("id: a", "id: other");
        std::fs::write(&path, &changed).unwrap();
        assert!(save_body(&dir, &entity, "local", &content_revision(BASE.as_bytes())).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), changed);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn two_sweb_writers_with_one_revision_cannot_both_succeed() {
        let (dir, path, entity) = fixture(BASE);
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
        let results = std::thread::scope(|scope| {
            let first = scope.spawn(|| {
                barrier.wait();
                save_body(&dir, &entity, "first", &content_revision(BASE.as_bytes()))
            });
            let second = scope.spawn(|| {
                barrier.wait();
                save_body(&dir, &entity, "second", &content_revision(BASE.as_bytes()))
            });
            [first.join().unwrap(), second.join().unwrap()]
        });
        assert_eq!(results.iter().filter(|result| result.is_ok()).count(), 1);
        let body = parser::load_one(&path).unwrap().body;
        assert!(body == "first" || body == "second");
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn unterminated_frontmatter_is_never_replaced_by_the_body() {
        let base = "---\ntype: character\nid: a\ntitle: A\nrole: hero\n";
        let (dir, path, entity) = fixture(base);
        let error =
            save_body(&dir, &entity, "text", &content_revision(base.as_bytes())).unwrap_err();
        assert_eq!(error.kind, "io");
        assert!(matches!(error.error, WriteError::InvalidFrontmatter { .. }));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), base);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn body_without_trailing_delimiter_newline_remains_parseable() {
        let base = "---\ntype: character\nid: a\n---";
        let (dir, path, entity) = fixture(base);
        save_body(&dir, &entity, "body", &content_revision(base.as_bytes())).unwrap();
        assert_eq!(parser::load_one(&path).unwrap().body, "body");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
