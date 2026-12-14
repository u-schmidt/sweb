//! Conversion of the earlier scene format. There, a scene file held its summary under a heading,
//! and a version file held beats, prose and notes as sections of one text. Today the scene file
//! holds the prose, its summary is a field, and beats and notes have files of their own.
//!
//! The migration never drops text: before it writes, every line of the old files has to turn up
//! in the new ones, the fixed headings aside. Version files go last, once the new files are on
//! disk, so an aborted run leaves everything in place and can be repeated.
use crate::model::Entity;
use crate::persistence::{self, BatchWrite};
use crate::versioning::{self, CommitSummary, GitError};
use crate::write_error::WriteError;
use crate::{parser, writer};
use serde::Serialize;
use serde_yaml::{Mapping, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

/// Sweb reads a story with version files, but does not write to it.
pub fn needs_migration<'a>(entities: impl IntoIterator<Item = &'a Entity>) -> bool {
    entities.into_iter().any(|entity| matches!(entity, Entity::SceneVersion(_)))
}

pub fn ensure_current<'a>(entities: impl IntoIterator<Item = &'a Entity>) -> Result<(), WriteError> {
    if needs_migration(entities) { Err(WriteError::StoryNeedsMigration) } else { Ok(()) }
}

// ============ One scene ============

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Notice {
    /// A section the old format kept next to the prose, such as rejected passages.
    SectionToNotes { heading: String, words: usize },
    /// Another version's text, or a text that differs from the scene's current one.
    VersionToNotes { version: String },
    /// The scene file's heading differed from its title.
    HeadingDropped { heading: String },
    /// A field of the version file that the scene already has with another value.
    FieldDropped { field: String, value: String },
    StatusTaken { status: String },
}

/// A scene's files as text. Empty beats or notes have no file.
pub(crate) struct SceneFiles {
    pub scene: String,
    pub beats: String,
    pub notes: String,
    pub notices: Vec<Notice>,
}

#[derive(Default, Debug, PartialEq)]
struct Texts {
    beats: String,
    prose: String,
    notes: String,
    moved: Vec<Notice>,
}

#[derive(Clone, Copy, PartialEq)]
enum Part { Beats, Prose, Notes }

fn second_level_heading(line: &str) -> Option<(String, &str)> {
    let rest = line.strip_prefix("## ")?.trim();
    let end = rest.find(|c: char| !c.is_alphanumeric()).unwrap_or(rest.len());
    Some((rest[..end].to_lowercase(), rest[end..].trim()))
}

fn is_version_heading(line: &str) -> bool { line.starts_with("# Version ") }

// "(nicht zur Anzeige im Kapitel)" told readers what the file itself says now.
fn says_nothing(suffix: &str) -> bool { suffix.is_empty() || suffix.starts_with("(nicht zur Anzeige") }

fn is_fixed_heading(line: &str) -> bool {
    matches!(second_level_heading(line), Some((name, suffix))
        if matches!(name.as_str(), "beats" | "ausformulierung" | "notizen") && says_nothing(suffix))
}

fn words(text: &str) -> usize { text.split_whitespace().count() }

// "1. " or "- " without anything after it: the prompt a new version started with.
fn is_list_prompt(line: &str) -> bool {
    let line = line.trim();
    line == "-" || line == "*" || line.strip_suffix('.').is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

fn trim_blank_lines(text: &str) -> &str {
    let mut rest = text;
    while let Some((line, tail)) = rest.split_once('\n') {
        if !line.trim().is_empty() { break; }
        rest = tail;
    }
    rest.trim_end()
}

fn join(parts: &[&str]) -> String {
    parts.iter().map(|part| trim_blank_lines(part)).filter(|part| !part.trim().is_empty()).collect::<Vec<_>>().join("\n\n")
}

// Headings other than the known ones belong to the section they stand in. Without a prose
// heading there is no structure to go by, and what stands outside the beats is the prose.
fn split_version(body: &str) -> Texts {
    let has_prose = body.lines().any(|line| matches!(second_level_heading(line), Some((name, _)) if name == "ausformulierung"));
    let mut chunks = vec![(if has_prose { Part::Notes } else { Part::Prose }, String::new())];
    let (mut beats_seen, mut prose_seen, mut closing_notes, mut text_seen) = (false, false, false, false);
    let mut moved_chunks: Vec<(usize, String)> = Vec::new();
    for line in body.lines() {
        if !text_seen && is_version_heading(line) { text_seen = true; continue; }
        text_seen |= !line.trim().is_empty();
        let heading = if closing_notes { None } else { second_level_heading(line) };
        let next = match &heading {
            Some((name, _)) => match name.as_str() {
                "beats" if !beats_seen && !prose_seen => { beats_seen = true; Some(Part::Beats) }
                "ausformulierung" if !prose_seen => { prose_seen = true; Some(Part::Prose) }
                "notizen" => { closing_notes = prose_seen; Some(Part::Notes) }
                "draft" | "drafts" | "rejected" | "verworfen" if prose_seen => {
                    moved_chunks.push((chunks.len(), line.trim_start_matches('#').trim().to_string()));
                    Some(Part::Notes)
                }
                _ => None,
            },
            None => None,
        };
        if let Some(part) = next { chunks.push((part, String::new())); }
        if next.is_none() || !is_fixed_heading(line) {
            let text = &mut chunks.last_mut().unwrap().1;
            text.push_str(line);
            text.push('\n');
        }
    }
    let of = |part: Part| join(&chunks.iter().filter(|(p, _)| *p == part).map(|(_, text)| text.as_str()).collect::<Vec<_>>());
    let moved = moved_chunks.into_iter()
        .map(|(i, heading)| Notice::SectionToNotes { heading, words: words(chunks[i].1.split_once('\n').map_or("", |(_, text)| text)) })
        .collect();
    let mut beats = of(Part::Beats);
    if beats.lines().all(|line| line.trim().is_empty() || is_list_prompt(line)) { beats.clear(); }
    Texts { beats, prose: of(Part::Prose), notes: of(Part::Notes), moved }
}

// Repeating the migration must not add a text twice.
fn add(existing: &str, text: &str) -> String {
    if format!("\n{}\n", existing.trim_end()).contains(&format!("\n{}\n", text.trim_end())) { existing.trim_end().to_string() } else { join(&[existing, text]) }
}

fn key(name: &str) -> Value { Value::String(name.into()) }

fn is_blank(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => true,
        Some(Value::String(text)) => text.trim().is_empty(),
        Some(Value::Sequence(list)) => list.is_empty(),
        _ => false,
    }
}

fn shown(value: &Value) -> String {
    value.as_str().map(str::to_string).unwrap_or_else(|| serde_yaml::to_string(value).unwrap_or_default().trim().to_string())
}

fn lf(text: &str) -> String { text.replace("\r\n", "\n") }

/// `chosen` is the version whose text becomes the scene's; the others go to the notes.
/// `beats` and `notes` are the texts that already have files.
pub(crate) fn convert(scene: &str, versions: &[&str], chosen: usize, beats: &str, notes: &str) -> Result<SceneFiles, String> {
    let (mut fields, body) = writer::frontmatter_parts(scene)?;
    let body = lf(body);
    let mut notices = Vec::new();
    let first = body.lines().find(|line| !line.trim().is_empty()).unwrap_or("");
    let old = fields.remove("selected-version").is_some() || first.starts_with("# ");
    let (mut beats, mut notes) = (lf(beats), lf(notes));
    let mut prose = trim_blank_lines(&body).to_string();

    let chosen_parts = versions.get(chosen).map(|version| writer::frontmatter_parts(version)).transpose()?;
    let chosen_texts = chosen_parts.as_ref().map(|(_, body)| split_version(&lf(body)));
    // A scene that already holds its text is left over from an aborted run; its body is no summary.
    let migrated = !old || chosen_texts.as_ref().is_some_and(|texts| !prose.is_empty() && texts.prose == prose);
    if !migrated {
        let mut summary = prose.as_str();
        if let Some(heading) = first.strip_prefix("# ") {
            summary = summary.split_once('\n').map_or("", |(_, rest)| rest);
            let title = fields.get("title").map(shown).unwrap_or_default();
            if heading.trim() != title.trim() { notices.push(Notice::HeadingDropped { heading: heading.trim().into() }); }
        }
        let summary = trim_blank_lines(summary);
        if !summary.is_empty() {
            let existing = fields.get("summary").filter(|value| !is_blank(Some(value))).map(shown).unwrap_or_default();
            fields.insert(key("summary"), Value::String(add(&existing, summary)));
        }
        prose = String::new();
    }

    if let (Some((version_fields, _)), Some(texts)) = (&chosen_parts, chosen_texts) {
        beats = add(&beats, &texts.beats);
        notes = add(&notes, &texts.notes);
        notices.extend(texts.moved);
        if prose.is_empty() {
            prose = texts.prose;
        } else if !texts.prose.is_empty() && texts.prose != prose {
            let name = version_name(version_fields);
            notes = add(&notes, &format!("## Fassung {name}\n\n{}", texts.prose));
            notices.push(Notice::VersionToNotes { version: name });
        }
        take_fields(&mut fields, version_fields, &mut notices);
    }
    for (_, version) in versions.iter().enumerate().filter(|(i, _)| *i != chosen) {
        let (version_fields, body) = writer::frontmatter_parts(version)?;
        let name = version_name(&version_fields);
        let texts = split_version(&lf(body));
        let mut section = join(&[&texts.prose, &titled("Beats", &texts.beats), &titled("Notizen", &texts.notes)]);
        if section.is_empty() { continue; }
        section = format!("## Fassung {name}\n\n{section}");
        notes = add(&notes, &section);
        notices.push(Notice::VersionToNotes { version: name });
    }

    let mut body = if prose.is_empty() { String::new() } else { format!("{prose}\n") };
    if scene.contains("\r\n") { body = body.replace('\n', "\r\n"); }
    Ok(SceneFiles { scene: writer::render_mapping(scene, &fields, &body)?, beats, notes, notices })
}

fn titled(heading: &str, text: &str) -> String {
    if text.is_empty() { String::new() } else { format!("### {heading}\n\n{text}") }
}

fn version_name(fields: &Mapping) -> String {
    let text = |name: &str| fields.get(name).map(shown).unwrap_or_default();
    let (id, label) = (text("id"), text("label"));
    if label.is_empty() || label == id { id } else { format!("{id} ({label})") }
}

// What only the version file knew. Its label, title and dates described the version itself.
fn take_fields(scene: &mut Mapping, version: &Mapping, notices: &mut Vec<Notice>) {
    for (name, value) in version {
        let field = name.as_str().unwrap_or_default();
        if matches!(field, "type" | "id" | "scene" | "label" | "title" | "story" | "created") || is_blank(Some(value)) { continue; }
        if is_blank(scene.get(name)) {
            scene.insert(name.clone(), value.clone());
            if field == "status" { notices.push(Notice::StatusTaken { status: shown(value) }); }
        } else if field != "status" && scene.get(name) != Some(value) {
            notices.push(Notice::FieldDropped { field: field.into(), value: shown(value) });
        }
    }
}

// ============ Plan for a story ============

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SceneNotices {
    pub scene: String,
    pub notices: Vec<Notice>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Problem {
    UnreadableFile { file: String },
    SceneMissing { file: String, scene: String },
    DuplicateScene { scene: String, files: Vec<String> },
    TextLost { scene: String, lines: usize },
}

/// What the migration would do, without doing it.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Preview {
    pub scenes: usize,
    pub beats: usize,
    pub notes: usize,
    pub version_files: usize,
    /// Words of scene text before and after. They differ by what moves to the notes.
    pub prose_words: usize,
    pub notices: Vec<SceneNotices>,
    /// Files whose text names a version file. They stay as they are.
    pub mentions: Vec<String>,
    /// Any of these keeps the migration from starting.
    pub problems: Vec<Problem>,
}

struct Source {
    path: PathBuf,
    content: String,
    entity: Option<Entity>,
}

struct NewSideText {
    entity_type: &'static str,
    scene: String,
    body: String,
}

#[derive(Default)]
struct Plan {
    preview: Preview,
    create: Vec<NewSideText>,
    update: Vec<BatchWrite>,
    remove: Vec<(PathBuf, String)>,
}

fn relative(root: &Path, path: &Path) -> String {
    path.strip_prefix(root).unwrap_or(path).to_string_lossy().into_owned()
}

fn read_sources(root: &Path) -> (Vec<Source>, Vec<Problem>) {
    let (mut sources, mut problems) = (Vec::new(), Vec::new());
    let mut paths = parser::collect_md_files(root);
    paths.sort();
    for path in paths {
        let Ok(content) = std::fs::read_to_string(&path) else {
            problems.push(Problem::UnreadableFile { file: relative(root, &path) });
            continue;
        };
        let frontmatter = parser::extract_frontmatter(&content);
        let entity = frontmatter.as_ref().and_then(|yaml| parser::parse_entity(yaml).ok());
        // Skipping a broken scene file would leave its text behind unnoticed.
        let names_a_scene = || frontmatter.iter().flat_map(|yaml| yaml.lines()).any(|line| {
            line.strip_prefix("type:").is_some_and(|kind| kind.trim().trim_matches(['"', '\'']).starts_with("scene"))
        });
        let is_scene_file = matches!(&entity, Some(entity) if matches!(entity, Entity::Scene(_)) || entity.scene_of_text().is_some());
        if (entity.is_none() && names_a_scene()) || (is_scene_file && parser::body_offset(&content).is_none()) {
            problems.push(Problem::UnreadableFile { file: relative(root, &path) });
        }
        sources.push(Source { path, content, entity });
    }
    (sources, problems)
}

fn body_of(content: &str) -> &str { parser::body_offset(content).map_or("", |offset| &content[offset..]) }

// Lines of `file` that are missing from `after`, as often as they are missing. The fixed
// headings and empty list prompts of the old format are not text.
fn lost_lines(file: &str, after: &[&str], dropped_heading: bool) -> usize {
    let mut left: HashMap<&str, usize> = HashMap::new();
    for line in after.iter().flat_map(|text| text.lines()).map(str::trim) { *left.entry(line).or_default() += 1; }
    let mut heading_open = dropped_heading;
    file.lines().filter(|line| {
        let text = line.trim();
        if text.is_empty() || is_list_prompt(text) { return false; }
        if let Some(count) = left.get_mut(text).filter(|count| **count > 0) { *count -= 1; return false; }
        if is_fixed_heading(line) || is_version_heading(line) { return false; }
        if heading_open && line.starts_with("# ") { heading_open = false; return false; }
        true
    }).count()
}

// The version the scene names; else the last one, which is the newest by the usual numbering.
pub(crate) fn chosen_version(scene: &str, versions: &[&str]) -> usize {
    let field = |content: &str, name: &str| writer::frontmatter_parts(content).ok()
        .and_then(|(fields, _)| fields.get(name).map(shown)).unwrap_or_default();
    let selected = field(scene, "selected-version");
    versions.iter().position(|version| field(version, "id") == selected).unwrap_or(versions.len().saturating_sub(1))
}

fn plan(root: &Path) -> Plan {
    let (sources, problems) = read_sources(root);
    let mut plan = Plan { preview: Preview { problems, ..Preview::default() }, ..Plan::default() };
    if !needs_migration(sources.iter().filter_map(|source| source.entity.as_ref())) { return plan; }
    let preview = &mut plan.preview;

    let mut scenes: BTreeMap<&str, Vec<&Source>> = BTreeMap::new();
    let mut versions: BTreeMap<&str, Vec<&Source>> = BTreeMap::new();
    let mut side: HashMap<(&str, &str), Vec<&Source>> = HashMap::new();
    for source in &sources {
        match &source.entity {
            Some(Entity::Scene(scene)) => scenes.entry(&scene.common.id).or_default().push(source),
            Some(Entity::SceneVersion(version)) => versions.entry(&version.scene).or_default().push(source),
            Some(entity @ (Entity::SceneBeats(text) | Entity::SceneNotes(text))) => {
                side.entry((entity.entity_type(), &text.scene)).or_default().push(source);
            }
            _ => {}
        }
    }
    for group in versions.values_mut() { group.sort_by_key(|source| source.entity.as_ref().map(|entity| entity.id().to_string())); }
    for (id, group) in &versions {
        if scenes.contains_key(id) { continue; }
        preview.problems.extend(group.iter().map(|source| Problem::SceneMissing { file: relative(root, &source.path), scene: id.to_string() }));
    }

    for (id, group) in &scenes {
        let doubled = [Some(group), side.get(&("scene-beats", *id)), side.get(&("scene-notes", *id))].into_iter().flatten().find(|files| files.len() > 1);
        if let Some(files) = doubled {
            preview.problems.push(Problem::DuplicateScene { scene: id.to_string(), files: files.iter().map(|source| relative(root, &source.path)).collect() });
            continue;
        }
        let source = group[0];
        let own = versions.get(id).map(Vec::as_slice).unwrap_or_default();
        let existing = |kind: &'static str| side.get(&(kind, *id)).map(|files| files[0]);
        let body = |kind| existing(kind).map_or("", |source| body_of(&source.content));
        let texts: Vec<&str> = own.iter().map(|source| source.content.as_str()).collect();
        let files = match convert(&source.content, &texts, chosen_version(&source.content, &texts), body("scene-beats"), body("scene-notes")) {
            Ok(files) => files,
            Err(_) => {
                preview.problems.push(Problem::UnreadableFile { file: relative(root, &source.path) });
                continue;
            }
        };

        // The summary is looked up in the rendered file: that is what Sweb will read.
        let summary = match parser::extract_frontmatter(&files.scene).map(|yaml| parser::parse_entity(&yaml)) {
            Some(Ok(Entity::Scene(scene))) => scene.summary.unwrap_or_default(),
            _ => String::new(),
        };
        let after = [body_of(&files.scene), summary.as_str(), files.beats.as_str(), files.notes.as_str()];
        let lost = lost_lines(body_of(&source.content), &after, true)
            + texts.iter().map(|text| lost_lines(body_of(text), &after, false)).sum::<usize>()
            + ["scene-beats", "scene-notes"].into_iter().map(|kind| lost_lines(body(kind), &after, false)).sum::<usize>();
        if lost > 0 { preview.problems.push(Problem::TextLost { scene: id.to_string(), lines: lost }); }

        preview.scenes += 1;
        preview.version_files += own.len();
        preview.prose_words += words(body_of(&files.scene));
        for (kind, text) in [("scene-beats", &files.beats), ("scene-notes", &files.notes)] {
            if text.is_empty() { continue; }
            if kind == "scene-beats" { preview.beats += 1 } else { preview.notes += 1 }
            let text = format!("{text}\n");
            match existing(kind) {
                None => plan.create.push(NewSideText { entity_type: kind, scene: id.to_string(), body: text }),
                Some(source) if lf(body_of(&source.content)).trim_end() == text.trim_end() => {}
                Some(source) => {
                    let offset = parser::body_offset(&source.content).unwrap_or(0);
                    plan.update.push(BatchWrite { path: source.path.clone(), original: source.content.clone(), content: format!("{}{text}", &source.content[..offset]) });
                }
            }
        }
        if files.scene != source.content {
            plan.update.push(BatchWrite { path: source.path.clone(), original: source.content.clone(), content: files.scene });
        }
        plan.remove.extend(own.iter().map(|source| (source.path.clone(), source.content.clone())));
        if !files.notices.is_empty() { preview.notices.push(SceneNotices { scene: id.to_string(), notices: files.notices }); }
    }

    let stems: Vec<String> = plan.remove.iter().filter_map(|(path, _)| Some(path.file_stem()?.to_string_lossy().into_owned())).collect();
    preview.mentions = sources.iter()
        .filter(|source| !matches!(source.entity, Some(Entity::SceneVersion(_))) && stems.iter().any(|stem| source.content.contains(stem.as_str())))
        .map(|source| relative(root, &source.path))
        .collect();
    plan
}

pub fn preview(root: &Path) -> Preview { plan(root).preview }

// ============ Migration ============

#[derive(Debug, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum MigrationError {
    MigrationBlocked { problems: Vec<Problem> },
    /// What was written is undone; `detail` names any file where that failed.
    MigrationFailed { detail: String },
    /// The new files are complete, but old ones are still there. Running it again removes them.
    MigrationCleanupIncomplete { detail: String },
    #[serde(untagged)]
    Git(GitError),
}

impl From<GitError> for MigrationError {
    fn from(error: GitError) -> Self { Self::Git(error) }
}

/// Migrates between two checkpoints. Without the first one nothing is changed.
/// The caller holds the repository's lock.
pub fn migrate_story(root: &Path) -> Result<Option<CommitSummary>, MigrationError> {
    let checkpoint = |message: &str| versioning::commit_snapshot(root, message)
        .map_err(|detail| GitError::GitCheckpointFailed { detail });
    versioning::ensure_repo(root).map_err(|detail| GitError::GitRepositoryUnavailable { detail })?;
    checkpoint("Vor Umstellung der Szenendateien")?;
    migrate(root)?;
    Ok(checkpoint("Szenendateien umgestellt")?)
}

fn migrate(root: &Path) -> Result<(), MigrationError> {
    let plan = plan(root);
    if !plan.preview.problems.is_empty() { return Err(MigrationError::MigrationBlocked { problems: plan.preview.problems }); }
    let failed = |detail: String| MigrationError::MigrationFailed { detail };

    let mut created: Vec<(PathBuf, String)> = Vec::new();
    // Removes only what this run wrote; a file changed since then is someone else's.
    let undo = |created: &[(PathBuf, String)]| for (path, content) in created { let _ = persistence::remove_if_unchanged(path, content.as_bytes()); };
    for text in &plan.create {
        match writer::create_side_file(root, text.entity_type, &text.scene, &text.body) {
            Ok(file) => created.push(file),
            Err(error) => { undo(&created); return Err(failed(error.to_string())); }
        }
    }
    if let Err(error) = persistence::write_batch(&plan.update) { undo(&created); return Err(failed(error)); }

    // Nothing old is removed before the new files read back as written.
    let written = created.iter().map(|(path, content)| (path, content)).chain(plan.update.iter().map(|update| (&update.path, &update.content)));
    for (path, content) in written {
        if !std::fs::read_to_string(path).is_ok_and(|current| current == *content) {
            return Err(MigrationError::MigrationCleanupIncomplete { detail: path.display().to_string() });
        }
    }
    let mut left = Vec::new();
    for (path, content) in &plan.remove {
        match persistence::remove_if_unchanged(path, content.as_bytes()) {
            Ok(true) => {}
            Ok(false) => left.push(path.display().to_string()),
            Err(error) => left.push(format!("{}: {error}", path.display())),
        }
        // Only an empty folder goes.
        if let Some(folder) = path.parent().filter(|folder| *folder != root) { let _ = std::fs::remove_dir(folder); }
    }
    if left.is_empty() { Ok(()) } else { Err(MigrationError::MigrationCleanupIncomplete { detail: left.join("; ") }) }
}

#[cfg(test)]
mod tests {
    use super::*;

    const VERSION: &str = "---\ntype: scene-version\nid: V1\nscene: hafen\nlabel: Erste\nstatus: draft\n---\n\n";

    fn version(body: &str) -> String { format!("{VERSION}{body}") }

    fn scene(fields: &str, body: &str) -> String { format!("---\ntype: scene\nid: hafen\ntitle: Am Hafen\n{fields}---\n{body}") }

    fn story(name: &str, files: &[(&str, &str)]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sweb_scene_format_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for (file, content) in files {
            let path = dir.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, content).unwrap();
        }
        dir
    }

    fn snapshot(dir: &Path) -> BTreeMap<String, String> {
        parser::collect_md_files(dir).into_iter().map(|path| (relative(dir, &path), std::fs::read_to_string(path).unwrap())).collect()
    }

    fn texts(body: &str) -> (String, String, String) {
        let texts = split_version(body);
        (texts.beats, texts.prose, texts.notes)
    }

    fn s(beats: &str, prose: &str, notes: &str) -> (String, String, String) { (beats.into(), prose.into(), notes.into()) }

    // ============ Sections ============

    #[test]
    fn sections_become_texts_of_their_own() {
        assert_eq!(
            texts("\n# Version V1 — Am Hafen\n\n## Beats\n\n1. Ankunft\n2. Streit\n\n## Ausformulierung\n\nEins.  \n\n---\n\n### Später\n\nZwei.\n\n## Notizen (nicht zur Anzeige im Kapitel)\n\nWetter?\n"),
            s("1. Ankunft\n2. Streit", "Eins.  \n\n---\n\n### Später\n\nZwei.", "Wetter?"),
        );
        // The list prompt of a new version is no beat.
        assert_eq!(texts("# Version V1 — X\n\n## Beats\n\n1. \n\n## Ausformulierung\n\n"), s("", "", ""));
        assert_eq!(texts("## Beats\n\n### Teil A\n\n- x\n\n## Ausformulierung\nText"), s("### Teil A\n\n- x", "Text", ""));
    }

    #[test]
    fn notes_before_the_prose_and_set_aside_sections_go_to_the_notes() {
        assert_eq!(
            texts("## Beats\n1. A\n## Notizen (Ablauf)\nFrüh.\n## Ausformulierung\nText.\n## Zwischenspiel\nMehr Text.\n## Rejected Part\nAlt.\n\n---\n\nÄlter.\n## Notizen\nSpät.\n## Beats\nNotiz dazu."),
            s("1. A", "Text.\n## Zwischenspiel\nMehr Text.", "## Notizen (Ablauf)\nFrüh.\n\n## Rejected Part\nAlt.\n\n---\n\nÄlter.\n\nSpät.\n## Beats\nNotiz dazu."),
        );
        assert_eq!(split_version("## Ausformulierung\nA\n## DRAFTS\nzwei Wörter").moved, vec![Notice::SectionToNotes { heading: "DRAFTS".into(), words: 2 }]);
    }

    #[test]
    fn text_without_the_usual_headings_is_the_prose() {
        assert_eq!(texts("Nur Text.\n\n## Szene zwei\n\nMehr."), s("", "Nur Text.\n\n## Szene zwei\n\nMehr.", ""));
        assert_eq!(texts("Vorab.\n\n## Beats\n\n- x"), s("- x", "Vorab.", ""));
        assert_eq!(texts("# Eigene Überschrift\n\n## Ausformulierung\n\nText"), s("", "Text", "# Eigene Überschrift"));
    }

    // ============ One scene ============

    #[test]
    fn scene_takes_summary_text_and_status() {
        let old = scene("status: ''\nselected-version: V1\nmein-feld: [a, b] # bleibt\n", "\n# Am Hafen\n\nZwei Leute.\n\nEin Boot.\n");
        let files = convert(&old, &[&version("## Beats\n\n- x\n\n## Ausformulierung\n\nText.\n")], 0, "", "").unwrap();
        assert!(files.scene.ends_with("\n---\nText.\n"), "{}", files.scene);
        assert!(files.scene.contains("mein-feld: [a, b] # bleibt\n") && !files.scene.contains("selected-version"));
        let Entity::Scene(scene) = parser::parse_entity(&parser::extract_frontmatter(&files.scene).unwrap()).unwrap() else { panic!() };
        assert_eq!((scene.summary.as_deref(), scene.common.status.as_str()), (Some("Zwei Leute.\n\nEin Boot."), "draft"));
        assert_eq!((files.beats.as_str(), files.notes.as_str()), ("- x", ""));
        assert_eq!(files.notices, vec![Notice::StatusTaken { status: "draft".into() }]);
    }

    #[test]
    fn other_versions_and_unknown_fields_are_kept_or_named() {
        let old = scene("status: fertig\ntags: [a]\nselected-version: V1\n", "# Alter Titel\n");
        let chosen = version("## Ausformulierung\nJetzt.").replace("label: Erste", "label: Erste\ntags: [b]\nquelle: Brief");
        let other = version("## Beats\n- y\n## Ausformulierung\nDamals.").replace("id: V1", "id: V0");
        let files = convert(&old, &[&other, &chosen], 1, "", "").unwrap();
        assert!(files.scene.ends_with("---\nJetzt.\n") && files.scene.contains("quelle: Brief") && files.scene.contains("status: fertig"));
        assert!(!files.scene.contains("summary"));
        assert_eq!(files.notes, "## Fassung V0 (Erste)\n\nDamals.\n\n### Beats\n\n- y");
        assert_eq!(files.notices, vec![
            Notice::HeadingDropped { heading: "Alter Titel".into() },
            Notice::FieldDropped { field: "tags".into(), value: "- b".into() },
            Notice::VersionToNotes { version: "V0 (Erste)".into() },
        ]);
    }

    #[test]
    fn windows_line_endings_stay_in_the_scene_file() {
        let crlf = |text: String| text.replace('\n', "\r\n");
        let files = convert(&crlf(scene("", "\n# Am Hafen\n\nKurz.\n")), &[&crlf(version("## Beats\n- x\n## Ausformulierung\nEins.\n\nZwei.\n"))], 0, "", "").unwrap();
        assert!(files.scene.ends_with("---\r\nEins.\r\n\r\nZwei.\r\n"), "{:?}", files.scene);
        assert!(!files.scene.replace("\r\n", "").contains('\n'));
        assert_eq!(files.beats, "- x");
    }

    // ============ A story ============

    const TEXT: &str = "# Version V1 — Am Hafen\n\n## Beats\n\n1. Ankunft\n\n## Ausformulierung\n\nText am Kai.\n\n## Rejected\n\nWeg damit.\n";

    fn harbour(name: &str) -> PathBuf {
        story(name, &[
            ("Scenes/hafen.md", &scene("selected-version: V1\n", "\n# Am Hafen\n\nZwei Leute.\n")),
            ("Versions/hafen_V1.md", &version(TEXT)),
            ("Characters/ida.md", "---\ntype: character\nid: ida\n---\nSiehe hafen_V1.\n"),
            ("Liste.md", "Ohne Frontmatter\n"),
        ])
    }

    #[test]
    fn preview_names_what_moves_and_changes_nothing() {
        let dir = harbour("preview");
        let before = snapshot(&dir);
        let preview = preview(&dir);
        assert_eq!((preview.scenes, preview.beats, preview.notes, preview.version_files, preview.prose_words), (1, 1, 1, 1, 3));
        assert_eq!(preview.problems, vec![]);
        assert_eq!(preview.mentions, vec!["Characters/ida.md"]);
        assert_eq!(preview.notices[0].notices[0], Notice::SectionToNotes { heading: "Rejected".into(), words: 2 });
        assert_eq!(snapshot(&dir), before);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn migration_replaces_the_files_between_two_checkpoints() {
        let dir = harbour("migrate");
        let before = snapshot(&dir);
        migrate_story(&dir).unwrap().unwrap();
        let after = snapshot(&dir);
        assert_eq!(after.keys().map(String::as_str).collect::<Vec<_>>(), ["Characters/ida.md", "Liste.md", "Scenes/hafen-beats.md", "Scenes/hafen-notes.md", "Scenes/hafen.md"]);
        assert_eq!(after["Scenes/hafen.md"], scene("summary: Zwei Leute.\nstatus: draft\n", "Text am Kai.\n"));
        assert_eq!(after["Scenes/hafen-beats.md"], "---\ntype: scene-beats\nscene: hafen\n---\n1. Ankunft\n");
        assert_eq!(after["Scenes/hafen-notes.md"], "---\ntype: scene-notes\nscene: hafen\n---\n## Rejected\n\nWeg damit.\n");
        assert_eq!(after["Characters/ida.md"], before["Characters/ida.md"]);
        assert!(!dir.join("Versions").exists());

        // A second run has nothing to do, and the checkpoint before leads all the way back.
        assert!(migrate_story(&dir).unwrap().is_none());
        assert_eq!(snapshot(&dir), after);
        let log = versioning::log(&dir, None, 10).unwrap();
        assert_eq!(log.iter().map(|entry| entry.message.as_str()).collect::<Vec<_>>(), ["Szenendateien umgestellt", "Initial-Checkpoint"]);
        versioning::restore_snapshot(&dir, &log[1].id).unwrap();
        assert_eq!(snapshot(&dir), before);
        std::fs::remove_dir_all(dir).unwrap();
    }

    // Whatever a run got done before it stopped, the next one ends at the same files.
    #[test]
    fn an_aborted_migration_can_be_repeated_from_every_step() {
        let dir = harbour("steps");
        let before = snapshot(&dir);
        migrate(&dir).unwrap();
        let after = snapshot(&dir);
        let steps: [&[&str]; 4] = [
            &["Scenes/hafen-beats.md"],
            &["Scenes/hafen-beats.md", "Scenes/hafen-notes.md"],
            &["Scenes/hafen.md"],
            &["Scenes/hafen-beats.md", "Scenes/hafen-notes.md", "Scenes/hafen.md"],
        ];
        for done in steps {
            std::fs::remove_dir_all(&dir).unwrap();
            for (file, content) in before.iter().chain(after.iter().filter(|(file, _)| done.contains(&file.as_str()))) {
                let path = dir.join(file);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, content).unwrap();
            }
            migrate(&dir).unwrap();
            assert_eq!(snapshot(&dir), after, "after {done:?}");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_version_file_that_turns_up_later_does_not_replace_the_scene_text() {
        let dir = harbour("later");
        migrate(&dir).unwrap();
        std::fs::write(dir.join("hafen_V2.md"), version("## Beats\n\n1. Ankunft\n\n## Ausformulierung\n\nNeu vom Agenten.\n")).unwrap();
        migrate(&dir).unwrap();
        let after = snapshot(&dir);
        assert!(after["Scenes/hafen.md"].ends_with("---\nText am Kai.\n") && after["Scenes/hafen.md"].contains("summary: Zwei Leute.\n"));
        assert!(after["Scenes/hafen-beats.md"].ends_with("---\n1. Ankunft\n"));
        assert!(after["Scenes/hafen-notes.md"].ends_with("Weg damit.\n\n## Fassung V1 (Erste)\n\nNeu vom Agenten.\n"), "{}", after["Scenes/hafen-notes.md"]);
        assert!(!dir.join("hafen_V2.md").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unclear_files_block_the_migration_and_nothing_changes() {
        let dir = harbour("blocked");
        std::fs::write(dir.join("turm_V1.md"), version("Text").replace("hafen", "turm")).unwrap();
        std::fs::write(dir.join("kaputt.md"), "---\ntype: scene-version\nid: [\n---\nText\n").unwrap();
        std::fs::write(dir.join("Kopie.md"), scene("", "")).unwrap();
        let before = snapshot(&dir);
        let Err(MigrationError::MigrationBlocked { problems }) = migrate_story(&dir) else { panic!() };
        assert_eq!(problems, vec![
            Problem::UnreadableFile { file: "kaputt.md".into() },
            Problem::SceneMissing { file: "turm_V1.md".into(), scene: "turm".into() },
            Problem::DuplicateScene { scene: "hafen".into(), files: vec!["Kopie.md".into(), "Scenes/hafen.md".into()] },
        ]);
        assert_eq!(snapshot(&dir), before);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn without_a_checkpoint_nothing_is_migrated() {
        let dir = harbour("no_checkpoint");
        std::fs::write(dir.join(".git"), "not a repository").unwrap();
        let before = snapshot(&dir);
        assert!(matches!(migrate_story(&dir), Err(MigrationError::Git(_))));
        assert_eq!(snapshot(&dir), before);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_write_puts_everything_back() {
        use std::os::unix::fs::PermissionsExt;
        let dir = harbour("readonly");
        let path = dir.join("Scenes/hafen.md");
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o444)).unwrap();
        let before = snapshot(&dir);
        assert!(matches!(migrate(&dir), Err(MigrationError::MigrationFailed { .. })));
        assert_eq!(snapshot(&dir), before);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn lost_lines_are_counted_as_often_as_they_are_missing() {
        let old = "# Titel\n\n## Beats\n1. \nja\nja\n\n## Ausformulierung\nText\n---\n";
        assert_eq!(lost_lines(old, &["ja\nja\nText\n---"], true), 0);
        assert_eq!(lost_lines(old, &["ja\nText"], true), 2);
        assert_eq!(lost_lines(old, &["ja\nja\nText\n---"], false), 1);
    }

    #[test]
    fn a_story_with_version_files_is_not_writable() {
        let entity = |content: &str| parser::parse_entity(&parser::extract_frontmatter(content).unwrap()).unwrap();
        let (new, old) = (entity(&scene("", "")), entity(&version("")));
        assert!(ensure_current([&new]).is_ok());
        assert!(matches!(ensure_current([&new, &old]), Err(WriteError::StoryNeedsMigration)));
    }

    #[test]
    fn errors_carry_a_code_for_the_interface() {
        let code = |error: MigrationError| serde_json::to_value(error).unwrap()["code"].clone();
        assert_eq!(code(GitError::GitDisabled.into()), "git_disabled");
        assert_eq!(code(MigrationError::MigrationBlocked { problems: vec![] }), "migration_blocked");
    }
}
