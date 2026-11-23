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
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

const HASH_LEN: usize = 12;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct CullImage {
    pub hash: String,
    pub cull_id: i64,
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

    // One rating and one grading per image in practice; the newest wins if not.
    let mut stmt = conn
        .prepare(
            "SELECT i.id, i.file_hash, p.name, i.prompt, i.model,
                    (SELECT r.score FROM ratings r WHERE r.image_id = i.id ORDER BY r.id DESC LIMIT 1),
                    g.score, g.critique, g.score_prompt, g.score_quality, g.score_coherence, g.score_guidance
             FROM images i
             LEFT JOIN projects p ON p.id = i.project_id
             LEFT JOIN ai_gradings g ON g.id = (SELECT MAX(g2.id) FROM ai_gradings g2 WHERE g2.image_id = i.id)
             WHERE i.file_hash IS NOT NULL AND length(i.file_hash) >= 12",
        )
        .map_err(unreadable)?;
    let rows = stmt
        .query_map([], |row| {
            let id: i64 = row.get(0)?;
            let file_hash: String = row.get(1)?;
            Ok(CullImage {
                hash: file_hash[..HASH_LEN].to_ascii_lowercase(),
                cull_id: id,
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
