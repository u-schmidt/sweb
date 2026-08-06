use crate::model::{Character, Chapter, Common, Concept, Entity, Event, Location, Scene, SceneVersion, Story, Storyline};
use std::path::{Path, PathBuf};

// ============ Ordner laden ============

// Scannt root rekursiv nach *.md-Dateien und parst jede als Entity.
// KEINE Annahme über die Ordnerstruktur: Dateien werden nur über ihr `type:`-Frontmatter
// klassifiziert. Fehlerhafte/entitätslose Dateien werden gemeldet und übersprungen.
pub fn load_entities(root: &Path) -> Vec<(PathBuf, Entity)> {
    let mut entities = Vec::new();
    for path in collect_md_files(root) {
        let Ok(content) = std::fs::read_to_string(&path) else { continue };
        let Some(frontmatter) = extract_frontmatter(&content) else { continue };
        match parse_entity(&frontmatter) {
            Ok(entity) => entities.push((path, entity)),
            Err(msg) => eprintln!("Übersprungen — {}: {}", path.display(), msg),
        }
    }
    entities
}

// Sammelt rekursiv alle Dateien mit .md-Endung unterhalb von dir.
fn collect_md_files(dir: &Path) -> Vec<PathBuf> {
    let mut result = Vec::new();
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                result.extend(collect_md_files(&path));
            } else if path.extension().map(|e| e == "md").unwrap_or(false) {
                result.push(path);
            }
        }
    }
    result
}

// ============ Parser ============

// Extrahiert den YAML-Block zwischen den --- Markern.
fn extract_frontmatter(content: &str) -> Option<String> {
    let mut lines = content.lines();
    // Erste --- Zeile überspringen
    lines.next()?;
    // Sammeln bis zur zweiten --- Zeile
    let mut result = String::new();
    for line in lines {
        if line.trim() == "---" {
            break;
        }
        result.push_str(line);
        result.push('\n');
    }
    Some(result)
}

// Versucht, das YAML als eine der bekannten Entitäten zu parsen.
// Liefert Err statt zu crashen, damit ein kaputtes Dokument den Scan nicht stoppt.
pub fn parse_entity(frontmatter: &str) -> Result<Entity, String> {
    // Zuerst den "type" auslesen, um zu wissen, welche Variante es ist.
    let common: Common = serde_yaml::from_str(frontmatter)
        .map_err(|e| format!("kein gültiges YAML: {e}"))?;

    match common.entity_type.as_str() {
        "scene" => serde_yaml::from_str::<Scene>(frontmatter)
            .map(Entity::Scene)
            .map_err(|e| format!("keine gültige Scene: {e}")),
        "character" => serde_yaml::from_str::<Character>(frontmatter)
            .map(Entity::Character)
            .map_err(|e| format!("kein gültiger Character: {e}")),
        "location" => serde_yaml::from_str::<Location>(frontmatter)
            .map(Entity::Location)
            .map_err(|e| format!("keine gültige Location: {e}")),
        "scene-version" => serde_yaml::from_str::<SceneVersion>(frontmatter)
            .map(Entity::SceneVersion)
            .map_err(|e| format!("keine gültige Scene-Version: {e}")),
        "story" => serde_yaml::from_str::<Story>(frontmatter)
            .map(Entity::Story)
            .map_err(|e| format!("keine gültige Story: {e}")),
        "chapter" => serde_yaml::from_str::<Chapter>(frontmatter)
            .map(Entity::Chapter)
            .map_err(|e| format!("kein gültiges Chapter: {e}")),
        "event" => serde_yaml::from_str::<Event>(frontmatter)
            .map(Entity::Event)
            .map_err(|e| format!("kein gültiges Event: {e}")),
        "storyline" => serde_yaml::from_str::<Storyline>(frontmatter)
            .map(Entity::Storyline)
            .map_err(|e| format!("keine gültige Storyline: {e}")),
        "concept" => serde_yaml::from_str::<Concept>(frontmatter)
            .map(Entity::Concept)
            .map_err(|e| format!("kein gültiges Concept: {e}")),
        other => Err(format!("unbekannter Entitätstyp: {other}")),
    }
}
