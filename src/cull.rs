// ============ cull ============
// cull (a separate image organizer) keeps prompts, ratings, projects,
// collections and AI grades for the images in its folder. Both tools hash an
// image with SHA-256 over the file contents, so Sweb's short hash is the start
// of cull's `file_hash`: no import or mapping table is needed.
//
// Sweb only ever reads cull's database, opened read-only, so it works while
// cull is not running and never interferes with it. If cull changes its schema
// in a way these queries no longer fit, Sweb reports that and simply shows no
// cull data.

use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

const HASH_LEN: usize = 12;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct CullImage {
    pub hash: String,
    pub cull_id: i64,
    pub archived: bool,
    pub project: Option<String>,
    pub rating: Option<u8>,
    pub grade: Option<u8>,
    pub collections: Vec<String>,
    pub prompt: Option<String>,
    pub model: Option<String>,
    // cull's AI evaluation behind `grade`: the critique text and the scores
    // per aspect (1–10). `grade_guidance` only exists for images made from an
    // edit hint.
    pub critique: Option<String>,
    pub grade_prompt: Option<u8>,
    pub grade_quality: Option<u8>,
    pub grade_coherence: Option<u8>,
    pub grade_guidance: Option<u8>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CullData {
    pub images: Vec<CullImage>,
    pub projects: Vec<String>,
    pub collections: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum CullError {
    CullUnreadable { path: String, detail: String },
    // Handing a prompt over to cull (see `Handoff`).
    CullHandoffEmpty,
    CullInvalidAddress,
    CullAppMissing,
    CullStartTimeout,
    CullHttp { status: u16 },
    CullRequestFailed,
    // Marking usage only happens while cull runs; it is not started for it.
    CullNotRunning,
}

// The address cull's server listens on unless the settings say otherwise
// (cull's own default port).
pub const DEFAULT_URL: &str = "http://127.0.0.1:8280";

// A prompt for cull's Generate form, as the chat agent writes it in a ```cull
// block (see docs/agent-skills/sweb-cull-prompt). cull fills the form from it
// (prompt, negative prompt, preset) and shows where it comes from; nothing is
// generated until the user sends it there. Field names match cull's
// POST /api/handoff.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct Handoff {
    pub prompt: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub neg_prompt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goal: Option<String>,
    // cull project to generate in (by name); none = cull's active project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    // Handed on to the generated images: a collection (who or what is in
    // them, e.g. "Ada") and tags ("sweb").
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection: Option<String>,
}

impl Handoff {
    // Trimmed, with empty optional fields left out; an empty prompt is refused.
    pub fn normalized(self) -> Result<Handoff, CullError> {
        let text = |v: Option<String>| v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let prompt = self.prompt.trim().to_string();
        if prompt.is_empty() {
            return Err(CullError::CullHandoffEmpty);
        }
        Ok(Handoff {
            prompt,
            neg_prompt: self.neg_prompt.trim().to_string(),
            preset: text(self.preset),
            origin: text(self.origin),
            goal: text(self.goal),
            project: text(self.project),
            tags: self.tags.into_iter().fold(Vec::new(), |mut tags, tag| {
                let tag = tag.trim().to_lowercase();
                if !tag.is_empty() && !tags.contains(&tag) {
                    tags.push(tag);
                }
                tags
            }),
            collection: text(self.collection),
        })
    }
}

// One image the story uses, for cull's usage list (PUT /api/usage/sweb):
// the short hash and what it is used for ("Charakter Ada (Cover)").
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ImageUseEntry {
    pub hash: String,
    pub label: String,
}

// What cull answered: how many images the list names and how many of them
// cull knows (the rest were e.g. imported into Sweb from a file).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct UsageSyncResult {
    pub images: u32,
    pub matched: u32,
}

// cull's base URL from the setting: trailing slashes removed, empty = default.
pub fn base_url(setting: Option<&str>) -> Result<String, CullError> {
    let url = setting.map(str::trim).filter(|u| !u.is_empty()).unwrap_or(DEFAULT_URL).trim_end_matches('/');
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(CullError::CullInvalidAddress);
    }
    Ok(url.to_string())
}

// What the handoff card offers to pick from: cull's presets, projects and
// collections (names only).
#[derive(Debug, Clone, Serialize, PartialEq, Default)]
pub struct CullChoices {
    pub presets: Vec<String>,
    pub projects: Vec<String>,
    pub collections: Vec<String>,
}

pub fn choices(db_path: &Path) -> Result<CullChoices, CullError> {
    let unreadable = |error: rusqlite::Error| CullError::CullUnreadable {
        path: db_path.display().to_string(),
        detail: error.to_string(),
    };
    let conn = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
        .map_err(unreadable)?;
    let names = |sql: &str| -> Result<Vec<String>, CullError> {
        let mut stmt = conn.prepare(sql).map_err(unreadable)?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0)).map_err(unreadable)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(unreadable)
    };
    Ok(CullChoices {
        presets: presets(db_path)?,
        projects: names("SELECT name FROM projects ORDER BY name COLLATE NOCASE")?,
        collections: names("SELECT name FROM collections ORDER BY name COLLATE NOCASE")?,
    })
}

// Names of cull's generation presets (named model settings), for the chat
// context and the handoff card. An older cull without presets has none.
pub fn presets(db_path: &Path) -> Result<Vec<String>, CullError> {
    let unreadable = |error: rusqlite::Error| CullError::CullUnreadable {
        path: db_path.display().to_string(),
        detail: error.to_string(),
    };
    let conn = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
        .map_err(unreadable)?;
    let has_table: bool = conn
        .query_row("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'generation_presets'", [], |row| {
            row.get::<_, i64>(0)
        })
        .map_err(unreadable)?
        > 0;
    if !has_table {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare("SELECT name FROM generation_presets ORDER BY name COLLATE NOCASE").map_err(unreadable)?;
    let rows = stmt.query_map([], |row| row.get::<_, String>(0)).map_err(unreadable)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(unreadable)
}

// cull keeps its database next to its image folder (data/images, data/cull.db).
pub fn database_for_pool(pool_dir: &Path) -> Option<PathBuf> {
    let db = pool_dir.parent()?.join("cull.db");
    db.is_file().then_some(db)
}

// A 1–10 score column; anything else counts as missing.
fn grade_at(row: &rusqlite::Row<'_>, index: usize) -> rusqlite::Result<Option<u8>> {
    Ok(row.get::<_, Option<i64>>(index)?.and_then(|s| u8::try_from(s).ok()).filter(|s| (1..=10).contains(s)))
}

pub fn load(db_path: &Path) -> Result<CullData, CullError> {
    let unreadable = |error: rusqlite::Error| CullError::CullUnreadable {
        path: db_path.display().to_string(),
        detail: error.to_string(),
    };
    let conn = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
        .map_err(unreadable)?;

    let mut collections_by_image: HashMap<i64, Vec<String>> = HashMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT ic.image_id, c.name FROM image_collections ic JOIN collections c ON c.id = ic.collection_id ORDER BY c.name")
            .map_err(unreadable)?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)))
            .map_err(unreadable)?;
        for row in rows {
            let (image_id, name) = row.map_err(unreadable)?;
            collections_by_image.entry(image_id).or_default().push(name);
        }
    }

    // Older Cull databases have no archive state.
    let has_archive: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('images') WHERE name = 'archived')",
            [],
            |row| row.get(0),
        )
        .map_err(unreadable)?;
    let archive_column = if has_archive { "i.archived" } else { "0" };

    // One rating and one grading per image in practice; the newest wins if not.
    let mut stmt = conn
        .prepare(
            &format!("SELECT i.id, i.file_hash, p.name, i.prompt, i.model,
                    (SELECT r.score FROM ratings r WHERE r.image_id = i.id ORDER BY r.id DESC LIMIT 1),
                    g.score, g.critique, g.score_prompt, g.score_quality, g.score_coherence, g.score_guidance, {archive_column}
             FROM images i
             LEFT JOIN projects p ON p.id = i.project_id
             LEFT JOIN ai_gradings g ON g.id = (SELECT MAX(g2.id) FROM ai_gradings g2 WHERE g2.image_id = i.id)
             WHERE i.file_hash IS NOT NULL AND length(i.file_hash) >= 12"),
        )
        .map_err(unreadable)?;
    let rows = stmt
        .query_map([], |row| {
            let id: i64 = row.get(0)?;
            let file_hash: String = row.get(1)?;
            Ok(CullImage {
                hash: file_hash[..HASH_LEN].to_ascii_lowercase(),
                cull_id: id,
                archived: row.get(12)?,
                project: row.get(2)?,
                prompt: row.get::<_, Option<String>>(3)?.filter(|p| !p.trim().is_empty()),
                model: row.get::<_, Option<String>>(4)?.filter(|m| !m.trim().is_empty()),
                rating: row.get::<_, Option<i64>>(5)?.and_then(|s| u8::try_from(s).ok()).filter(|s| (1..=5).contains(s)),
                grade: grade_at(row, 6)?,
                critique: row.get::<_, Option<String>>(7)?.map(|c| c.trim().to_string()).filter(|c| !c.is_empty()),
                grade_prompt: grade_at(row, 8)?,
                grade_quality: grade_at(row, 9)?,
                grade_coherence: grade_at(row, 10)?,
                grade_guidance: grade_at(row, 11)?,
                collections: Vec::new(),
            })
        })
        .map_err(unreadable)?;
    let mut images = Vec::new();
    for row in rows {
        let mut image = row.map_err(unreadable)?;
        image.collections = collections_by_image.remove(&image.cull_id).unwrap_or_default();
        images.push(image);
    }

    let names = |sql: &str| -> Result<Vec<String>, CullError> {
        let mut stmt = conn.prepare(sql).map_err(unreadable)?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0)).map_err(unreadable)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(unreadable)
    };
    Ok(CullData {
        images,
        projects: names("SELECT name FROM projects ORDER BY name")?,
        collections: names("SELECT name FROM collections ORDER BY name")?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_db(name: &str) -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("sweb_cull_{}_{}", name, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("images")).unwrap();
        let db = dir.join("cull.db");
        let conn = Connection::open(&db).unwrap();
        conn.execute_batch(
            "CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
             CREATE TABLE images (id INTEGER PRIMARY KEY, file_hash TEXT, project_id INTEGER, prompt TEXT, model TEXT);
             CREATE TABLE ratings (id INTEGER PRIMARY KEY, image_id INTEGER, score INTEGER);
             CREATE TABLE ai_gradings (id INTEGER PRIMARY KEY, image_id INTEGER, score INTEGER, critique TEXT,
                                       score_prompt INTEGER, score_quality INTEGER, score_coherence INTEGER, score_guidance INTEGER);
             CREATE TABLE collections (id INTEGER PRIMARY KEY, name TEXT);
             CREATE TABLE image_collections (image_id INTEGER, collection_id INTEGER);
             INSERT INTO projects VALUES (1, 'Demo 01'), (2, 'Examples');
             INSERT INTO images VALUES (1, 'ABCDEF0123456789aaaa', 1, 'a portrait', 'flux'),
                                       (2, '0123456789abffff', 2, '  ', NULL),
                                       (3, NULL, 1, 'no hash', NULL);
             INSERT INTO ratings VALUES (1, 1, 3), (2, 1, 4);
             INSERT INTO ai_gradings VALUES (1, 2, 5, 'old', 1, 1, 1, NULL), (2, 2, 7, '  Prompt match: good.  ', 8, 6, 0, NULL);
             INSERT INTO collections VALUES (1, 'Favourites');
             INSERT INTO image_collections VALUES (1, 1);",
        )
        .unwrap();
        (dir, db)
    }

    #[test]
    fn reads_cull_data_by_short_hash() {
        let (dir, db) = test_db("load");
        assert_eq!(database_for_pool(&dir.join("images")), Some(db.clone()));

        let data = load(&db).unwrap();
        assert_eq!(data.projects, vec!["Demo 01", "Examples"]);
        assert_eq!(data.collections, vec!["Favourites"]);
        assert_eq!(data.images.len(), 2); // the image without a hash is left out
        let first = data.images.iter().find(|i| i.cull_id == 1).unwrap();
        assert_eq!(first.hash, "abcdef012345");
        assert!(!first.archived);
        assert_eq!(first.project.as_deref(), Some("Demo 01"));
        assert_eq!(first.rating, Some(4)); // newest rating wins
        assert_eq!(first.grade, None);
        assert_eq!(first.collections, vec!["Favourites"]);
        assert_eq!(first.prompt.as_deref(), Some("a portrait"));
        let second = data.images.iter().find(|i| i.cull_id == 2).unwrap();
        assert_eq!((second.rating, second.grade, second.prompt.as_deref()), (None, Some(7), None));
        // The newest grading wins; out-of-range scores count as missing.
        assert_eq!(second.critique.as_deref(), Some("Prompt match: good."));
        assert_eq!((second.grade_prompt, second.grade_quality, second.grade_coherence, second.grade_guidance), (Some(8), Some(6), None, None));
        assert_eq!((first.critique.as_deref(), first.grade_prompt), (None, None));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reads_archive_state_by_hash() {
        let (dir, db) = test_db("archive");
        Connection::open(&db)
            .unwrap()
            .execute_batch(
                "ALTER TABLE images ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
                 UPDATE images SET archived = 1 WHERE id = 1;",
            )
            .unwrap();
        let data = load(&db).unwrap();
        assert!(data.images.iter().any(|i| i.hash == "abcdef012345" && i.archived));
        assert!(data.images.iter().any(|i| i.hash == "0123456789ab" && !i.archived));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reads_preset_names_and_copes_with_an_older_cull() {
        let (dir, db) = test_db("presets");
        assert_eq!(presets(&db).unwrap(), Vec::<String>::new());
        Connection::open(&db)
            .unwrap()
            .execute_batch(
                "CREATE TABLE generation_presets (id INTEGER PRIMARY KEY, name TEXT, settings_json TEXT);
                 INSERT INTO generation_presets (name, settings_json) VALUES ('comic 02', '{}'), ('Comic 01', '{}'), ('Anime', '{}');",
            )
            .unwrap();
        assert_eq!(presets(&db).unwrap(), vec!["Anime", "Comic 01", "comic 02"]);
        let all = choices(&db).unwrap();
        assert_eq!((all.projects, all.collections), (vec!["Demo 01".to_string(), "Examples".to_string()], vec!["Favourites".to_string()]));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn normalizes_a_handoff_and_refuses_an_empty_prompt() {
        let handoff: Handoff = serde_json::from_str(
            r#"{"prompt": "  a lighthouse  ", "preset": " ", "origin": "Sweb: Ada", "tags": ["sweb", " "], "unknown": 1}"#,
        )
        .unwrap();
        let normalized = handoff.normalized().unwrap();
        assert_eq!(normalized.prompt, "a lighthouse");
        assert_eq!(normalized.preset, None);
        assert_eq!(normalized.tags, vec!["sweb"]);
        let tags: Handoff = serde_json::from_str(r#"{"prompt": "x", "tags": ["Sweb", "sweb", " Portrait "], "project": " Demo 03 "}"#).unwrap();
        let tags = tags.normalized().unwrap();
        assert_eq!((tags.tags, tags.project.as_deref()), (vec!["sweb".to_string(), "portrait".to_string()], Some("Demo 03")));
        assert_eq!(
            serde_json::to_value(&normalized).unwrap(),
            serde_json::json!({"prompt": "a lighthouse", "origin": "Sweb: Ada", "tags": ["sweb"]})
        );
        assert!(matches!(Handoff { prompt: " ".into(), ..Default::default() }.normalized(), Err(CullError::CullHandoffEmpty)));
    }

    #[test]
    fn base_url_defaults_and_checks_the_scheme() {
        assert_eq!(base_url(None).unwrap(), DEFAULT_URL);
        assert_eq!(base_url(Some("  ")).unwrap(), DEFAULT_URL);
        assert_eq!(base_url(Some("http://localhost:8290/")).unwrap(), "http://localhost:8290");
        assert!(matches!(base_url(Some("localhost:8290")), Err(CullError::CullInvalidAddress)));
    }

    #[test]
    fn reports_an_unexpected_schema_instead_of_failing_silently() {
        let dir = std::env::temp_dir().join(format!("sweb_cull_schema_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("cull.db");
        Connection::open(&db).unwrap().execute_batch("CREATE TABLE something_else (id INTEGER);").unwrap();
        assert!(matches!(load(&db), Err(CullError::CullUnreadable { .. })));
        assert_eq!(database_for_pool(&dir.join("missing").join("images")), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
