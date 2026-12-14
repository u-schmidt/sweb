use crate::write_error::WriteError;
use crate::model::Entity;
use crate::{frontmatter_edit, parser, persistence};
use std::path::{Path, PathBuf};

// ============ Writer ============
// Schreibt Frontmatter-Dateien. Der erste Schreib-Pfad von Sweb.
// Erzeugt deterministische, menschenlesbare YAML (Obsidian-kompatibel).
//
// WICHTIG (Design-Entscheidung, Entities.md 2026-08-05): Die Timeline ist eine
// VERKETTETE LISTE. Beim Einfügen eines Events "nach X" wird der bisherige
// Nachfolger von X automatisch auf das neue Event umgehängt (Auto-Repoint).
// So bleibt die Timeline linear — kein manuelles Umhängen nötig.

// Baut einen einzelnen YAML-Skalar-Wert korrekt gequotet/escaped (per
// serde_yaml), statt ihn roh in eine handgebaute "key: value"-Zeile
// einzusetzen. Ohne das bricht z.B. ein Doppelpunkt im Titel ("Keller: Der nächste
// Tag") die Zeile in zwei ungültige YAML-Mappings auf --
// `parser::load_entities` überspringt eine so kaputte Datei danach still
// (siehe parser.rs, `Übersprungen — ...`), ohne dass beim Schreiben irgendein
// Fehler auftritt. Für bereits unkritische Werte (kein Doppelpunkt/Raute/
// führendes Sonderzeichen) ist die Ausgabe identisch zum bisherigen rohen
// Text (z.B. "Kapitel 1 — Anfang" bleibt unquotiert) — reiner Bugfix, keine
// Formatänderung für die bisher schon funktionierenden Fälle.
fn yaml_scalar(value: &str) -> String {
    serde_yaml::to_string(value)
        .map(|s| s.trim_end().to_string())
        .unwrap_or_else(|_| format!("{value:?}"))
}

// Der kanonische Unterordner für neu ANGELEGTE Dateien eines Entity-Typs
// (siehe Story-Dateibaum in der sweb-story-authoring-Skill). Nur eine
// Empfehlung für NEUE Dateien, keine Migration bestehender: `load_entities`
// scannt ohnehin rekursiv und ist völlig ordnerunabhängig (siehe parser.rs),
// eine Datei in der Story-Wurzel bleibt also genauso lesbar/editierbar wie
// eine in ihrem Unterordner. `story`/`document` bleiben bewusst außen vor —
// die liegen als Root-Singletons (Story.md, World-Lore.md, Guidelines.md).
fn canonical_subfolder(entity_type: &str) -> Option<&'static str> {
    match entity_type {
        "scene" => Some("Scenes"),
        "character" => Some("Characters"),
        "location" => Some("Locations"),
        "event" => Some("Events"),
        "chapter" => Some("Chapters"),
        "concept" => Some("Concepts"),
        "scene-version" => Some("Versions"),
        _ => None,
    }
}

// Ermittelt den Zielordner für eine neue Datei eines Entity-Typs und legt ihn
// bei Bedarf an (`create_dir_all` ist ein No-Op, wenn er schon existiert).
// Ohne canonical_subfolder-Eintrag (story/document) bleibt es bei `root`.
fn target_dir(root: &Path, entity_type: &str) -> Result<PathBuf, String> {
    let Some(sub) = canonical_subfolder(entity_type) else {
        return Ok(root.to_path_buf());
    };
    let dir = root.join(sub);
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Ordner {} konnte nicht angelegt werden: {e}", dir.display()))?;
    Ok(dir)
}

// Schreibt eine komplette Entitäts-Datei: Frontmatter (aus der Entity via serde
// generiert) + Body. Findet den Dateipfad über die ID im Story-Root.
// Für Scene-Versionen wird stattdessen `write_scene_version` genutzt, weil deren
// reine ID (`v1`, `v2`) über Szenen hinweg kollidiert.
// Ordinary IDs are global; version IDs are scoped to their scene.
pub(crate) fn same_identity(a: &Entity, b: &Entity) -> bool {
    match (a, b) {
        (Entity::SceneVersion(a), Entity::SceneVersion(b)) => a.scene == b.scene && a.common.id == b.common.id,
        (Entity::SceneVersion(_), _) | (_, Entity::SceneVersion(_)) => false,
        _ => a.id() == b.id(),
    }
}

fn unique<'a>(loaded: &'a [parser::LoadedEntity], id: &str, matches: impl Fn(&Entity) -> bool) -> Result<&'a parser::LoadedEntity, WriteError> {
    let mut found = loaded.iter().filter(|le| matches(&le.entity));
    let first = found.next().ok_or_else(|| WriteError::EntityNotFound { id: id.into() })?;
    if let Some(second) = found.next() {
        return Err(WriteError::AmbiguousEntity { id: id.into(), detail: format!("{} / {}", first.path.display(), second.path.display()) });
    }
    Ok(first)
}

pub fn resolve_entity_path(root: &Path, entity: &Entity) -> Result<PathBuf, WriteError> {
    let loaded = parser::load_entities(root);
    let found = unique(&loaded, entity.id(), |candidate| same_identity(candidate, entity))?;
    if found.entity.entity_type() != entity.entity_type() {
        return Err(WriteError::EntityTypeMismatch { id: entity.id().into(), expected: entity.entity_type().into(), actual: found.entity.entity_type().into() });
    }
    Ok(found.path.clone())
}

pub fn resolve_id_path(root: &Path, id: &str, expected_type: &str) -> Result<PathBuf, WriteError> {
    let loaded = parser::load_entities(root);
    Ok(unique_of_type(&loaded, id, expected_type)?.path.clone())
}

fn unique_of_type<'a>(
    loaded: &'a [parser::LoadedEntity],
    id: &str,
    expected_type: &str,
) -> Result<&'a parser::LoadedEntity, WriteError> {
    let found = unique(loaded, id, |candidate| {
        !matches!(candidate, Entity::SceneVersion(_)) && candidate.id() == id
    })?;
    let actual = found.entity.entity_type();
    if actual != expected_type {
        return Err(WriteError::EntityTypeMismatch {
            id: id.into(),
            expected: expected_type.into(),
            actual: actual.into(),
        });
    }
    Ok(found)
}

fn validate_id(id: &str) -> Result<(), WriteError> {
    if id.trim().is_empty() || id == "." || id == ".." || id.chars().any(|c| c == '/' || c == '\\' || c.is_control()) {
        return Err(WriteError::InvalidEntityId { id: id.into() });
    }
    Ok(())
}

fn ensure_new_id(root: &Path, id: &str) -> Result<(), WriteError> {
    validate_id(id)?;
    if parser::load_entities(root).iter().any(|le| !matches!(le.entity, Entity::SceneVersion(_)) && le.entity.id() == id) {
        return Err(WriteError::EntityIdTaken { id: id.into() });
    }
    Ok(())
}

pub fn write_entity(root: &Path, entity: &Entity, body: &str) -> Result<PathBuf, String> {
    let path = resolve_entity_path(root, entity)?;
    write_entity_to(&path, entity, body)?;
    Ok(path)
}

pub fn write_scene_version(root: &Path, entity: &Entity, body: &str) -> Result<PathBuf, String> {
    if !matches!(entity, Entity::SceneVersion(_)) {
        return Err("write_scene_version erwartet eine SceneVersion-Entity".into());
    }
    write_entity(root, entity, body)
}

// The frontmatter an entity save leaves: schema-owned fields replaced or removed, custom YAML
// keys from disk kept. `existing` is the file's current text, if it exists.
fn desired_frontmatter(path: &Path, existing: Option<&str>, entity: &Entity) -> Result<serde_yaml::Mapping, String> {
    let mut mapping = match existing.map(|content| (content, parser::extract_frontmatter(content))) {
        Some((content, Some(frontmatter))) => {
            frontmatter_parts(content)?;
            let existing = parser::parse_entity(&frontmatter)?;
            if !same_identity(&existing, entity) || existing.entity_type() != entity.entity_type() {
                return Err(format!("Identität von {} stimmt nicht mit dem Update überein", path.display()));
            }
            serde_yaml::from_str::<serde_yaml::Mapping>(&frontmatter).map_err(|e| e.to_string())?
        }
        _ => serde_yaml::Mapping::new(),
    };
    let common = ["type", "id", "title", "story", "created", "status", "tags"];
    let fields: &[&str] = match entity {
        Entity::Scene(_) => &["focus", "characters", "location", "chapter", "timeline-after", "event", "images", "date", "selected-version"],
        Entity::Character(_) => &["role", "kind", "aliases", "images", "relationships"],
        Entity::Location(_) => &["parent", "images"],
        Entity::SceneVersion(_) => &["scene", "label"],
        Entity::Story(_) => &["genre", "slug", "world-lore", "guidelines", "glossary", "images"],
        Entity::Chapter(_) => &["order", "after", "images"],
        Entity::Event(_) => &["timeline-after", "description", "images", "date", "importance", "category"],
        Entity::Concept(_) => &["kind", "images"],
        Entity::Document(_) => &[],
    };
    let previous_relationships = mapping.get(serde_yaml::Value::String("relationships".into())).cloned();
    for key in common.iter().chain(fields.iter()) { mapping.remove(serde_yaml::Value::String((*key).into())); }
    let serde_yaml::Value::Mapping(mut updated) = serde_yaml::to_value(entity).map_err(|e| e.to_string())? else {
        return Err("Frontmatter ist kein Mapping".into());
    };
    if let (Some(serde_yaml::Value::Sequence(previous)), Some(serde_yaml::Value::Sequence(current))) =
        (previous_relationships, updated.get_mut(serde_yaml::Value::String("relationships".into()))) {
        for relationship in current {
            let Some(fields) = relationship.as_mapping_mut() else { continue };
            let target = fields.get(serde_yaml::Value::String("target".into()));
            let matches: Vec<_> = previous.iter().filter_map(|value| value.as_mapping()).filter(|old| old.get(serde_yaml::Value::String("target".into())) == target).collect();
            if matches.len() == 1 {
                for (key, value) in matches[0] {
                    if !matches!(key.as_str(), Some("target" | "label" | "reverse_label")) {
                        fields.entry(key.clone()).or_insert_with(|| value.clone());
                    }
                }
            }
        }
    }
    mapping.extend(updated);
    Ok(mapping)
}

// Schreibt die Entity + Body in eine bekannte Datei (kein Lookup nötig).
// Schema-Felder werden ersetzt, eigene YAML-Felder bleiben erhalten. Only changed fields are
// rewritten; untouched entries keep their text and comments (see frontmatter_edit.rs).
fn render_entity(path: &Path, entity: &Entity, body: &str) -> Result<String, String> {
    let existing = match std::fs::read_to_string(path) {
        Ok(content) => Some(content),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(format!("{}: {e}", path.display())),
    };
    let mapping = desired_frontmatter(path, existing.as_deref(), entity)?;
    let yaml = frontmatter_edit::edit(lf_yaml(existing.as_deref().unwrap_or("")), &mapping)?;
    let mut content = String::from("---\n");
    content.push_str(&yaml);
    content.push_str("---\n");
    // Body nur anhängen, wenn er nicht leer ist.
    // WICHTIG: `body.trim_start()` (nicht `.trim()`) — der Parser liefert den
    // Body inkl. führender Leerzeilen nach dem schließenden `---` (z.B.
    // "\n\n## ..."). Ohne das Trimmen würden diese führenden Leerzeilen bei
    // jedem Speichern akkumulieren (Leerzeilen-Wachstum im Content-Block),
    // denn wir fügen selbst schon genau EINE saubere Leerzeile nach dem `---`
    // ein. Trailing Whitespace dagegen bewusst NICHT anfassen: beim Autosave
    // während des Tippens (siehe EditorView.tsx) ist ein Leerzeichen am Ende
    // oft nur ein kurzzeitiger Zwischenstand (Pause vor dem nächsten Wort) --
    // ein `.trim()` hier würde es rausschneiden, der externe-Änderung-Abgleich
    // im Editor übernähme den getrimmten Stand zurück, und das gerade
    // getippte Leerzeichen verschwände sichtbar unter dem Cursor.
    if !body.trim_start().is_empty() {
        content.push_str("\n");
        content.push_str(body.trim_start());
        content.push('\n');
    }
    Ok(content)
}

pub fn write_entity_to(path: &Path, entity: &Entity, body: &str) -> Result<(), WriteError> {
    let content = render_entity(path, entity, body)?;
    persistence::write(path, content).map_err(|error| WriteError::io(path, error))
}

// A metadata save as the UI sends it: the entity it wants, and optionally the entity as it read
// it. With a base only the fields that differ between the two are written; every other field
// keeps what the file holds now, even if the UI never saw that state.
pub struct MetadataUpdate {
    pub entity: Entity,
    pub base: Option<Entity>,
}

fn fields_of(entity: &Entity) -> Result<serde_yaml::Mapping, WriteError> {
    match serde_yaml::to_value(entity).map_err(|e| e.to_string())? {
        serde_yaml::Value::Mapping(mapping) => Ok(mapping),
        _ => Err("Frontmatter ist kein Mapping".to_string().into()),
    }
}

// The entity a based save leaves: the file's current entity with the fields `base` -> `entity`
// changed. A changed field the file holds with a third value is a conflict; nothing is merged
// then. Fields are compared as the entity serializes them, so a list counts as one field.
fn merge_changes(path: &Path, original: &str, base: &Entity, entity: &Entity) -> Result<Entity, WriteError> {
    let invalid = || WriteError::InvalidFrontmatter { path: path.display().to_string() };
    let current = parser::parse_entity(&parser::extract_frontmatter(original).ok_or_else(invalid)?)?;
    for other in [base, &current] {
        if !same_identity(other, entity) || other.entity_type() != entity.entity_type() {
            return Err(WriteError::EntityTypeMismatch {
                id: entity.id().into(),
                expected: entity.entity_type().into(),
                actual: other.entity_type().into(),
            });
        }
    }
    let (base, wanted, mut merged) = (fields_of(base)?, fields_of(entity)?, fields_of(&current)?);
    let mut changed: Vec<serde_yaml::Value> = Vec::new();
    for key in base.keys().chain(wanted.keys()) {
        if base.get(key) != wanted.get(key) && !changed.contains(key) {
            changed.push(key.clone());
        }
    }
    let conflicts: Vec<String> = changed.iter()
        .filter(|key| { let now = merged.get(*key); now != base.get(*key) && now != wanted.get(*key) })
        .map(|key| key.as_str().map(str::to_string).unwrap_or_else(|| format!("{key:?}")))
        .collect();
    if !conflicts.is_empty() {
        return Err(WriteError::FieldsChanged { path: path.display().to_string(), fields: conflicts });
    }
    for key in changed {
        match wanted.get(&key) {
            Some(value) => { merged.insert(key, value.clone()); }
            None => { merged.remove(&key); }
        }
    }
    serde_yaml::from_value(serde_yaml::Value::Mapping(merged)).map_err(|e| WriteError::from(e.to_string()))
}

/// Refuses a based save whose changed fields someone else changed differently, without writing.
/// Lets a caller check before side effects such as repointing a neighbour in the timeline.
pub fn check_metadata_update(path: &Path, base: &Entity, entity: &Entity) -> Result<(), WriteError> {
    let original = std::fs::read_to_string(path).map_err(|error| WriteError::io(path, error))?;
    merge_changes(path, &original, base, entity).map(|_| ())
}

// Metadata saves never carry text: the UI's cached body may be older than the file (agent or
// editor edits). Everything after the closing delimiter is kept byte for byte.
fn render_metadata(path: &Path, entity: &Entity, base: Option<&Entity>) -> Result<(String, String), WriteError> {
    let original = std::fs::read_to_string(path).map_err(|error| WriteError::io(path, error))?;
    let offset = parser::body_offset(&original)
        .ok_or_else(|| WriteError::InvalidFrontmatter { path: path.display().to_string() })?;
    let merged;
    let entity = match base {
        Some(base) => { merged = merge_changes(path, &original, base, entity)?; &merged }
        None => entity,
    };
    let mapping = desired_frontmatter(path, Some(&original), entity)?;
    let content = render_mapping(&original, &mapping, &original[offset..])?;
    Ok((original, content))
}

// Refuses instead of overwriting when the file changes between reading and replacing it.
pub fn write_entity_metadata_to(path: &Path, entity: &Entity) -> Result<(), WriteError> {
    write_metadata_update_to(path, entity, None)
}

pub fn write_metadata_update_to(path: &Path, entity: &Entity, base: Option<&Entity>) -> Result<(), WriteError> {
    let (original, content) = render_metadata(path, entity, base)?;
    match persistence::write_if_unchanged(path, original.as_bytes(), content.as_bytes()) {
        Ok(true) => Ok(()),
        Ok(false) => Err(WriteError::FileChanged { path: path.display().to_string() }),
        Err(e) => Err(WriteError::io(path, e)),
    }
}

pub fn write_entities_metadata_batch(root: &Path, entities: &[Entity]) -> Result<Vec<PathBuf>, WriteError> {
    let updates: Vec<MetadataUpdate> = entities.iter().map(|entity| MetadataUpdate { entity: entity.clone(), base: None }).collect();
    write_metadata_updates(root, &updates)
}

// All entries are checked, conflicts included, before the first file is written.
pub fn write_metadata_updates(root: &Path, updates: &[MetadataUpdate]) -> Result<Vec<PathBuf>, WriteError> {
    let loaded = parser::load_entities(root);
    let mut rendered = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for MetadataUpdate { entity, base } in updates {
        let found = unique(&loaded, entity.id(), |candidate| same_identity(candidate, entity))?;
        if !seen.insert(found.path.clone()) { return Err(WriteError::DuplicateBatchEntry { id: entity.id().into() }); }
        // The bytes each replacement was prepared from travel with it: write_batch refuses a
        // file that no longer has them instead of overwriting a newer edit.
        let (original, content) = render_metadata(&found.path, entity, base.as_ref())?;
        rendered.push(persistence::BatchWrite { path: found.path.clone(), original, content });
    }
    persistence::write_batch(&rendered)?;
    Ok(rendered.into_iter().map(|update| update.path).collect())
}

// Baut das Frontmatter eines Events als YAML-String.
// Leere optionale Felder (after, date) werden weggelassen.
fn event_frontmatter(id: &str, story: &str, title: &str, description: &str, after: &str, date: &str, importance: Option<u8>, category: &str, status: &str) -> String {
    let mut s = String::from("---\n");
    s.push_str(&format!("type: event\n"));
    s.push_str(&format!("id: {}\n", yaml_scalar(id)));
    if !story.is_empty() {
        s.push_str(&format!("story: {}\n", yaml_scalar(story)));
    }
    s.push_str(&format!("title: {}\n", yaml_scalar(title)));
    if !after.is_empty() {
        s.push_str(&format!("timeline-after: {}\n", yaml_scalar(after)));
    }
    if !description.is_empty() {
        s.push_str(&format!("description: {}\n", yaml_scalar(description)));
    }
    if !date.is_empty() {
        s.push_str(&format!("date: {}\n", yaml_scalar(date)));
    }
    if let Some(importance) = importance {
        s.push_str(&format!("importance: {importance}\n"));
    }
    if !category.is_empty() {
        s.push_str(&format!("category: {}\n", yaml_scalar(category)));
    }
    if !status.is_empty() {
        s.push_str(&format!("status: {}\n", yaml_scalar(status)));
    }
    s.push_str("images: []\n");
    s.push_str("---\n");
    s
}

// Der Standard-Body für ein neues Event.
fn event_body(title: &str) -> String {
    format!("\n# Event: {title}\n\nWeltenlauf-Marker.\n")
}

// Findet den direkten Nachfolger von `after_id` auf der gemeinsamen Timeline
// -- ein Event ODER eine Szene, je nachdem, wessen `timeline-after` auf
// `after_id` zeigt. Gibt den Dateipfad + die ID des Nachfolgers zurück. None,
// wenn niemand `after_id` als Vorgänger hat.
//
// WICHTIG, sonst entsteht ein Fork: Events und eventlose Szenen teilen sich
// EINE Kette (siehe full_timeline() in graph.rs) -- ein Auto-Repoint beim
// Einfügen/Verschieben/Löschen muss deshalb typübergreifend suchen. Frühere
// Versionen hatten hier zwei getrennte, typ-scoped Funktionen
// (find_successor nur für Events, find_scene_successor nur für Szenen); das
// ließ z.B. eine neu angelegte Szene, die nach einem Event eingefügt wurde,
// den bisherigen Event-Nachfolger nicht verdrängen -- beide beanspruchten
// danach denselben Vorgänger, und full_timeline() musste den Fork per
// Tie-Break auflösen, statt dass der Nutzer je eine bewusste Entscheidung
// dazu getroffen hätte.
fn find_timeline_successor(loaded: &[parser::LoadedEntity], after_id: &str) -> Option<(PathBuf, String)> {
    loaded
        .iter()
        .find(|le| match &le.entity {
            Entity::Event(ev) => ev.timeline_after.as_deref() == Some(after_id),
            Entity::Scene(s) => s.timeline_after.as_deref() == Some(after_id),
            _ => false,
        })
        .map(|le| (le.path.clone(), le.entity.id().to_string()))
}

// Der eigene `timeline-after`-Wert einer Entität (Event ODER Scene), als
// String normalisiert ("" statt None, wie extract_field es auch tut) --
// gebraucht, um bei einem Predecessor-Wechsel zu erkennen, ob gerade ein
// bereits vorhandener Knoten sich direkt vor mich geschoben hat (siehe
// is_insertion in update_event/repoint_scene_timeline).
fn entity_timeline_after(loaded: &[parser::LoadedEntity], id: &str) -> String {
    loaded
        .iter()
        .find_map(|le| match &le.entity {
            Entity::Event(ev) if ev.common.id == id => Some(ev.timeline_after.clone().unwrap_or_default()),
            Entity::Scene(s) if s.common.id == id => Some(s.timeline_after.clone().unwrap_or_default()),
            _ => None,
        })
        .unwrap_or_default()
}

// Parse only the delimited frontmatter. Never edit a similarly named body or nested key.
fn frontmatter_parts(content: &str) -> Result<(serde_yaml::Mapping, &str), String> {
    let count = parser::frontmatter_line_count(content);
    if count == 0 { return Err("Kein abgeschlossenes Frontmatter".into()); }
    let offset: usize = content.split_inclusive('\n').take(count).map(str::len).sum();
    let yaml = parser::extract_frontmatter(content).ok_or("Kein Frontmatter")?;
    let mapping = serde_yaml::from_str(&yaml).map_err(|e| format!("Ungültiges Frontmatter: {e}"))?;
    Ok((mapping, &content[offset..]))
}

// `content` with its frontmatter changed to read as `mapping` and `body` after the closing
// delimiter. Delimiters, line endings and untouched entries stay as they are.
fn render_mapping(content: &str, mapping: &serde_yaml::Mapping, body: &str) -> Result<String, String> {
    let range = frontmatter_edit::yaml_range(content).ok_or("Kein abgeschlossenes Frontmatter")?;
    let offset = parser::body_offset(content).ok_or("Kein abgeschlossenes Frontmatter")?;
    let yaml = frontmatter_edit::edit(&content[range.clone()], mapping)?;
    Ok(format!("{}{yaml}{}{body}", &content[..range.start], &content[range.end..offset]))
}

// A new file whose frontmatter starts from `template`'s, written with LF line endings like the
// rest of a file Sweb creates.
fn render_new(template: &str, mapping: &serde_yaml::Mapping, body: &str) -> Result<String, String> {
    let yaml = frontmatter_edit::edit(lf_yaml(template), mapping)?;
    Ok(format!("---\n{yaml}---\n{body}"))
}

// The frontmatter text of `content` when it can be carried into an LF file, else nothing.
fn lf_yaml(content: &str) -> &str {
    frontmatter_edit::yaml_range(content)
        .map(|range| &content[range])
        .filter(|yaml| !yaml.contains('\r'))
        .unwrap_or("")
}

// A change to one frontmatter field, prepared from the file as it is now; None removes the
// field. Everything else, the text included, stays byte for byte.
fn field_update(path: &Path, field: &str, value: Option<serde_yaml::Value>) -> Result<persistence::BatchWrite, WriteError> {
    let original = read_text(path)?;
    let (mut mapping, body) = frontmatter_parts(&original)?;
    let key = serde_yaml::Value::String(field.into());
    match value {
        Some(value) => { mapping.insert(key, value); }
        None => { mapping.remove(&key); }
    }
    let content = render_mapping(&original, &mapping, body)?;
    Ok(persistence::BatchWrite { path: path.to_path_buf(), original, content })
}

fn set_frontmatter_field(path: &Path, field: &str, value: &str) -> Result<(), String> {
    let content = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let (mut mapping, body) = frontmatter_parts(&content)?;
    let key = serde_yaml::Value::String(field.into());
    if value.is_empty() { mapping.remove(&key); }
    else { mapping.insert(key, serde_yaml::Value::String(value.into())); }
    persistence::write(path, render_mapping(&content, &mapping, body)?).map_err(|e| format!("{}: {e}", path.display()))
}

// Ändert das `timeline-after`-Feld einer Datei auf einen neuen Wert.
// `new_after` leer = Feld entfernen. Der Body bleibt erhalten.
// Ändert NUR die timeline-after-Zeile — der Rest der Datei (auch bei Szenen
// mit vielen Feldern) bleibt unangetastet.
fn set_timeline_after(path: &Path, new_after: &str) -> Result<(), String> {
    set_frontmatter_field(path, "timeline-after", new_after)
}

// Findet das aktuelle Ende der Event-Kette (das Event, auf das kein anderes
// Event mehr zeigt). Gibt (Pfad, ID) zurück oder None, wenn keine Events
// existieren.
fn find_chain_end(loaded: &[parser::LoadedEntity]) -> Option<(PathBuf, String)> {
    let events: Vec<_> = loaded
        .iter()
        .filter(|le| matches!(&le.entity, Entity::Event(_)))
        .collect();
    events
        .iter()
        .find(|candidate| {
            !events.iter().any(|other| {
                other.entity.id() != candidate.entity.id()
                    && matches!(
                        &other.entity,
                        Entity::Event(ev) if ev.timeline_after.as_deref() == Some(candidate.entity.id())
                    )
            })
        })
        .map(|le| (le.path.clone(), le.entity.id().to_string()))
}

// Prüft, ob das Setzen von `from_id -> after_id` einen Zyklus erzeugen würde.
// Dabei wird der aktuelle Graph verwendet, aber die Kante von `from_id` selbst
// wird ausgelassen (die wird ja gerade neu gesetzt). Ein Zyklus entsteht
// genau dann, wenn `after_id` von `from_id` aus über bestehende timeline-after
// Kanten erreichbar ist. Läuft über Events UND Szenen (gemeinsame Kette,
// siehe find_timeline_successor) -- rein Event-basiert würde einen Zyklus
// übersehen, der über eine Szene zurückführt.
fn would_create_cycle(loaded: &[parser::LoadedEntity], from_id: &str, after_id: &str) -> bool {
    if from_id == after_id || after_id.is_empty() {
        return after_id == from_id;
    }
    let edges: Vec<(String, String)> = loaded
        .iter()
        .filter_map(|le| match &le.entity {
            Entity::Event(ev) if ev.common.id != from_id => {
                ev.timeline_after.clone().map(|t| (ev.common.id.clone(), t))
            }
            Entity::Scene(s) if s.common.id != from_id => {
                s.timeline_after.clone().map(|t| (s.common.id.clone(), t))
            }
            _ => None,
        })
        .collect();

    let mut visited: std::collections::HashSet<&str> = std::collections::HashSet::new();
    let mut current = from_id;
    while !current.is_empty() {
        if current == after_id {
            return true;
        }
        if !visited.insert(current) {
            return true; // bereits besuchter Knoten -> Zyklus
        }
        current = edges
            .iter()
            .find(|(from, _)| from == current)
            .map(|(_, to)| to.as_str())
            .unwrap_or("");
    }
    false
}

// Legt eine neue Event-Datei an: `<id>.md` im kanonischen Unterordner `Events/`.
// `id` trägt seinen Typ-Präfix ("event-...") bereits selbst -- wie bei
// create_scene ("scene-...") entscheidet die aufrufende Seite (Frontend) das
// beim Anlegen, damit die Id (nicht nur der Dateiname) typübergreifend
// eindeutig bleibt. Frühere Versionen hängten das Präfix hier zusätzlich an
// den Dateinamen (aber nicht an die Id) -- das ließ z.B. ein Kapitel und ein
// Event mit gleich benanntem Titel dieselbe Id teilen.
// Wenn `after` leer ist, wird das Event ans Ende der bestehenden Kette gehängt.
// Wenn `after` gesetzt ist, wird der bisherige Nachfolger von `after` automatisch
// auf das neue Event umgehängt (Auto-Repoint, verkettete Liste).
// Gibt alle berührten Dateipfade zurück (Index 0 = die neue Datei selbst;
// ggf. Index 1 = ein umgehängter Nachfolger) — für den Cache-Patch im
// Tauri-Layer (siehe src-tauri/src/lib.rs, EntityCache::patch_path).
pub fn create_event(root: &Path, id: &str, story: &str, title: &str, description: &str, after: &str, date: &str, importance: Option<u8>, category: &str, status: &str) -> Result<Vec<PathBuf>, WriteError> {
    ensure_new_id(root, id)?;
    let path = target_dir(root, "event")?.join(format!("{id}.md"));
    if path.exists() {
        return Err(WriteError::exists(&path));
    }

    // Einmal laden, statt für jeden der folgenden Lookups den Ordner erneut
    // zu scannen — effective_after/would_create_cycle/successor betrachten
    // alle denselben (unveränderten) Stand, VOR dem Schreiben unten.
    let loaded = parser::load_entities(root);

    // Wenn kein Vorgänger gewählt wurde, automatisch ans Ende der Kette hängen.
    let effective_after = if after.is_empty() {
        find_chain_end(&loaded).map(|(_, id)| id).unwrap_or_default()
    } else {
        after.to_string()
    };

    if !effective_after.is_empty() {
        if would_create_cycle(&loaded, id, &effective_after) {
            return Err(WriteError::TimelineCycle { id: effective_after });
        }
    }

    // Auto-Repoint: den bisherigen Nachfolger von `effective_after` VOR dem
    // Schreiben finden. (Nach dem Schreiben würde die neue Datei selbst als
    // Nachfolger gefunden.)
    let successor = if effective_after.is_empty() {
        None
    } else {
        find_timeline_successor(&loaded, &effective_after)
    };

    let content = format!(
        "{}{}",
        event_frontmatter(id, story, title, description, &effective_after, date, importance, category, status),
        event_body(title)
    );
    persistence::create(&path, content)
        .map_err(|error| WriteError::io(&path, error))?;

    // Den bisherigen Nachfolger auf das neue Event umhängen.
    let mut touched = vec![path];
    if let Some((succ_path, _succ_id)) = successor {
        set_timeline_after(&succ_path, id)?;
        touched.push(succ_path);
    }
    Ok(touched)
}

// Aktualisiert das Frontmatter einer bestehenden Event-Datei.
// Der Body (nach dem schließenden ---) bleibt erhalten.
//
// Beim Umhängen (after ändert sich) wird das Event zuerst aus der alten
// Position herausgenommen (alter Nachfolger zeigt auf alten Vorgänger) und
// dann an der neuen Position eingefügt (neuer Nachfolger von `after` zeigt
// auf dieses Event). So bleibt die verkettete Liste immer konsistent und
// zyklenfrei.
// Gibt alle berührten Dateipfade zurück (Index 0 = `path` selbst; ggf.
// weitere = alter/neuer umgehängter Nachfolger) — siehe create_event.
pub fn update_event(
    root: &Path,
    path: &Path,
    title: &str,
    description: &str,
    after: &str,
    date: &str,
    importance: Option<u8>,
    category: &str,
    status: &str,
) -> Result<Vec<PathBuf>, WriteError> {
    let fields = EventFields {
        title: title.into(), description: description.into(), after: after.into(), date: date.into(),
        importance, category: category.into(), status: status.into(),
    };
    update_event_fields(root, path, &fields, None)
}

/// The fields of the event form, as it opened (`base`) or as it is saved.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(default)]
pub struct EventFields {
    pub title: String,
    pub description: String,
    pub after: String,
    pub date: String,
    pub importance: Option<u8>,
    pub category: String,
    pub status: String,
}

impl EventFields {
    fn of(event: &crate::model::Event) -> Self {
        Self {
            title: event.common.title.clone(),
            description: event.description.clone(),
            after: event.timeline_after.clone().unwrap_or_default(),
            date: event.date.clone(),
            importance: event.importance,
            category: event.category.clone().unwrap_or_default(),
            status: event.common.status.clone(),
        }
    }

    // (YAML key, value as compared). The form trims text, and shows a missing importance as 3.
    fn compared(&self) -> [(&'static str, String); 7] {
        [
            ("title", self.title.trim().into()),
            ("description", self.description.trim().into()),
            ("timeline-after", self.after.trim().into()),
            ("date", self.date.trim().into()),
            ("importance", self.importance.unwrap_or(3).to_string()),
            ("category", self.category.trim().into()),
            ("status", self.status.trim().into()),
        ]
    }
}

// What an event save writes: with the form's opening state, only the fields changed in the form
// are taken; the rest keep what the file holds. A changed field the file holds with a third value
// refuses the save (as merge_changes does for other entities).
fn merge_event_fields(path: &Path, current: &EventFields, wanted: &EventFields, base: Option<&EventFields>) -> Result<EventFields, WriteError> {
    let Some(base) = base else { return Ok(wanted.clone()) };
    let (now, before, after) = (current.compared(), base.compared(), wanted.compared());
    let changed: Vec<usize> = (0..now.len()).filter(|&i| before[i].1 != after[i].1).collect();
    let conflicts: Vec<String> = changed.iter()
        .filter(|&&i| now[i].1 != before[i].1 && now[i].1 != after[i].1)
        .map(|&i| now[i].0.to_string())
        .collect();
    if !conflicts.is_empty() {
        return Err(WriteError::FieldsChanged { path: path.display().to_string(), fields: conflicts });
    }
    let mut merged = current.clone();
    for i in changed {
        match i {
            0 => merged.title = wanted.title.clone(),
            1 => merged.description = wanted.description.clone(),
            2 => merged.after = wanted.after.clone(),
            3 => merged.date = wanted.date.clone(),
            4 => merged.importance = wanted.importance,
            5 => merged.category = wanted.category.clone(),
            _ => merged.status = wanted.status.clone(),
        }
    }
    Ok(merged)
}

/// update_event with the form's opening state: only the fields changed in the form are written,
/// and a conflict on one of them refuses the save before any neighbour is repointed.
pub fn update_event_fields(root: &Path, path: &Path, wanted: &EventFields, base: Option<&EventFields>) -> Result<Vec<PathBuf>, WriteError> {
    let content = std::fs::read_to_string(path)
        .map_err(|error| WriteError::io(path, error))?;

    let (mut frontmatter, original_body) = frontmatter_parts(&content)?;
    let existing = parser::parse_entity(&parser::extract_frontmatter(&content).unwrap())?;
    let Entity::Event(event) = &existing else {
        return Err(WriteError::EntityTypeMismatch {
            id: existing.id().into(),
            expected: "event".into(),
            actual: existing.entity_type().into(),
        });
    };
    if resolve_entity_path(root, &existing)? != path {
        return Err(WriteError::FileChanged { path: path.display().to_string() });
    }
    let fields = merge_event_fields(path, &EventFields::of(event), wanted, base)?;
    let EventFields { title, description, after, date, importance, category, status } = &fields;
    let (title, description, after, date, importance, category, status) =
        (title.as_str(), description.as_str(), after.as_str(), date.as_str(), *importance, category.as_str(), status.as_str());
    let id = event.common.id.clone();
    let old_after = event.timeline_after.clone().unwrap_or_default();
    let repositioned = after != old_after;

    // Einmal laden für alle folgenden Lookups (is_insertion/Schritt 1/Schritt
    // 2) — sie fragen alle den Stand VOR dem Schreiben unten ab. Schritt 1
    // schreibt zwar bereits eine andere Datei (succ_path), aber das betrifft
    // nie das Kriterium, das Schritt 2 sucht (wer zeigt auf `after`) -- die
    // ist nur relevant für die eigene Position von succ_path, nicht dafür,
    // ob es auf `after` zeigt (das tat es vorher nicht, sonst wäre es nicht
    // über "zeigt auf `id`" gefunden worden, da `id` != `after`).
    let loaded = parser::load_entities(root);

    // Nur repointen, wenn sich die Position tatsächlich ändert — sonst würde
    // Schritt 1 den alten Nachfolger schon umhängen, während dieses Event
    // selbst (noch nicht neu geschrieben) weiterhin auf denselben Vorgänger
    // zeigt. Schritt 2 kann dann beim Suchen "wer zeigt jetzt auf `after`"
    // nicht mehr zuverlässig zwischen dem echten Nachfolger und diesem Event
    // selbst unterscheiden — ein Treffer auf sich selbst wird zwar erkannt
    // und übersprungen, aber dann bleibt der echte Nachfolger fälschlich an
    // der alten Stelle hängen (Bug: eine reine Titel-Umbenennung riss das
    // Event aus der Kette). Analog zu repoint_scene_timeline/
    // repoint_chapter_timeline, die exakt diesen Guard schon haben.
    //
    // Zusätzlich: "Verschiebung" vs. "Einfügung" unterscheiden. Zeigt der
    // NEUE Vorgänger selbst schon auf meinen ALTEN Vorgänger, dann verlasse
    // ich meine Stelle in der Kette gar nicht wirklich -- ein bereits
    // existierender Knoten hat sich nur direkt vor mich geschoben (typischer
    // Fall: ein Fork wird aufgelöst, indem man sich hinter den echten
    // Vorgänger einreiht). In dem Fall darf Schritt 1 den alten Nachfolger
    // NICHT umhängen, damit er Teil der Kette bleibt. Nur bei einer echten
    // Verschiebung (neuer Vorgänger hat nichts mit meiner alten Position zu
    // tun) soll der alte Nachfolger die Lücke schließen.
    let is_insertion = repositioned
        && !after.is_empty()
        && entity_timeline_after(&loaded, after) == old_after;

    let mut touched = vec![path.to_path_buf()];

    // Schritt 1: Event aus der alten Position herausnehmen.
    // Der alte Nachfolger (S) zeigt jetzt auf den alten Vorgänger (old_after).
    if repositioned && !is_insertion {
        if let Some((succ_path, _)) = find_timeline_successor(&loaded, &id) {
            set_timeline_after(&succ_path, &old_after)?;
            touched.push(succ_path);
        }
    }

    // Schritt 2: Event an neuer Position einfügen.
    // Der neue Nachfolger (T) von `after` wird auf dieses Event umgebogen.
    let new_successor = if !repositioned || after.is_empty() {
        None
    } else {
        find_timeline_successor(&loaded, after)
    };

    for (key, value) in [("title", title), ("description", description), ("timeline-after", after), ("date", date), ("category", category), ("status", status)] {
        let key = serde_yaml::Value::String(key.into());
        if value.is_empty() { frontmatter.remove(&key); }
        else { frontmatter.insert(key, serde_yaml::Value::String(value.into())); }
    }
    let importance_key = serde_yaml::Value::String("importance".into());
    if let Some(value) = importance { frontmatter.insert(importance_key, serde_yaml::to_value(value).map_err(|e| e.to_string())?); }
    else { frontmatter.remove(&importance_key); }
    let new_content = render_mapping(&content, &frontmatter, original_body)?;
    persistence::write(path, new_content)
        .map_err(|error| WriteError::io(path, error))?;

    if let Some((succ_path, _)) = new_successor {
        // Nicht auf sich selbst umhängen.
        let succ_id = extract_field(
            &std::fs::read_to_string(&succ_path)
                .map_err(|e| format!("Fehler beim Lesen von {}: {e}", succ_path.display()))?,
            "id:",
        );
        if succ_id != id {
            set_timeline_after(&succ_path, &id)?;
            touched.push(succ_path);
        }
    }
    Ok(touched)
}

// Löscht eine Event-Datei. Beim Löschen wird der Nachfolger auf den Vorgänger
// umgehängt (verkettete Liste): A -> B -> S, B löschen -> S wird "nach A".
// Gibt alle berührten Dateipfade zurück (Index 0 = die gelöschte Datei; ggf.
// Index 1 = der umgehängte Nachfolger) — siehe create_event.
pub fn delete_event(root: &Path, id: &str) -> Result<Vec<PathBuf>, WriteError> {
    // Einmal laden — Datei-Lookup UND Nachfolger-Suche fragen denselben,
    // unveränderten Stand ab (beide VOR dem Löschen unten).
    let loaded = parser::load_entities(root);

    // Die Event-Datei finden.
    let event_path = unique_of_type(&loaded, id, "event")?.path.clone();

    // Vorgänger (B's timeline-after) und Nachfolger (wer zeigt auf B) VOR dem
    // Löschen bestimmen.
    let content = std::fs::read_to_string(&event_path)
        .map_err(|e| WriteError::io(&event_path, e))?;
    let predecessor = extract_field(&content, "timeline-after:");
    let successor = if predecessor.is_empty() {
        None
    } else {
        find_timeline_successor(&loaded, id)
    };

    // Datei löschen.
    std::fs::remove_file(&event_path)
        .map_err(|e| WriteError::io(&event_path, e))?;
    let mut touched = vec![event_path];

    // Nachfolger auf den Vorgänger umhängen.
    if let Some((succ_path, _succ_id)) = successor {
        set_timeline_after(&succ_path, &predecessor)?;
        touched.push(succ_path);
    }
    Ok(touched)
}

// ============ Generisches Erstellen/Löschen von Entitäten ============
// Für Character, Location, Chapter und Concept (kein Timeline-
// Auto-Repoint nötig — das ist nur bei Events relevant). Erstellt eine Datei
// `<id>.md` im kanonischen Unterordner des Typs (siehe canonical_subfolder),
// z.B. `Characters/char-felix.md`, wenn `id` bereits "char-felix" ist.
// `id` trägt seinen Typ-Präfix (falls gewünscht) selbst -- wie bei
// create_scene/create_event entscheidet das die aufrufende Seite (Frontend),
// damit die Id (nicht nur der Dateiname) typübergreifend eindeutig bleibt.
// Frühere Versionen bekamen hier zusätzlich einen `prefix`-Parameter, der nur
// in den Dateinamen einfloss, nicht in die Id -- das ließ z.B. ein Kapitel
// und einen Charakter mit gleich benanntem Titel dieselbe ID teilen.
// `type_` ist der YAML-`type`-Wert und bestimmt den Zielordner.
pub fn create_entity(
    root: &Path,
    type_: &str,
    id: &str,
    story: &str,
    title: &str,
) -> Result<PathBuf, WriteError> {
    ensure_new_id(root, id)?;
    if !matches!(type_, "character" | "location" | "chapter" | "concept") {
        return Err(WriteError::InvalidEntityType { entity_type: type_.into() });
    }
    let path = target_dir(root, type_)?.join(format!("{id}.md"));
    if path.exists() {
        return Err(WriteError::exists(&path));
    }

    let mut fm = String::from("---\n");
    fm.push_str(&format!("type: {type_}\n"));
    fm.push_str(&format!("id: {}\n", yaml_scalar(id)));
    if !story.is_empty() {
        fm.push_str(&format!("story: {}\n", yaml_scalar(story)));
    }
    fm.push_str(&format!("title: {}\n", yaml_scalar(title)));
    fm.push_str("images: []\n");
    fm.push_str("---\n");

    // Standard-Body: ein Heading mit dem Titel.
    let body = format!("\n# {title}\n");

    let content = format!("{fm}{body}");
    persistence::create(&path, content)
        .map_err(|error| WriteError::io(&path, error))?;
    Ok(path)
}

// Legt ein neues Kapitel an. `after` ist der relative Vorgänger in der
// Kapitel-Kette (Lese-Reihenfolge). Wenn gesetzt, wird `after:` geschrieben
// und der bisherige Nachfolger von `after` (ein anderes Kapitel mit
// `after == after`) wird automatisch auf das neue Kapitel umgehängt
// (Auto-Repoint, verkettete Liste — analog zu `create_scene`).
// Gibt alle berührten Dateipfade zurück (Index 0 = die neue Datei; ggf.
// Index 1 = der umgehängte Nachfolger) — siehe create_event.
pub fn create_chapter(
    root: &Path,
    chapter_id: &str,
    story: &str,
    title: &str,
    after: &str,
) -> Result<Vec<PathBuf>, WriteError> {
    ensure_new_id(root, chapter_id)?;
    let path = target_dir(root, "chapter")?.join(format!("{chapter_id}.md"));
    if path.exists() {
        return Err(WriteError::exists(&path));
    }

    // Auto-Repoint: den bisherigen Chapter-Nachfolger von `after` finden,
    // bevor die neue Datei geschrieben wird.
    let successor = if after.is_empty() {
        None
    } else {
        find_chapter_successor(&parser::load_entities(root), after)
    };

    let mut fm = String::from("---\n");
    fm.push_str("type: chapter\n");
    fm.push_str(&format!("id: {}\n", yaml_scalar(chapter_id)));
    if !story.is_empty() {
        fm.push_str(&format!("story: {}\n", yaml_scalar(story)));
    }
    fm.push_str(&format!("title: {}\n", yaml_scalar(title)));
    if !after.is_empty() {
        fm.push_str(&format!("after: {}\n", yaml_scalar(after)));
    }
    fm.push_str("order: []\n");
    fm.push_str("images: []\n");
    fm.push_str("---\n");

    let body = format!("\n# {title}\n");
    let content = format!("{fm}{body}");
    persistence::create(&path, content)
        .map_err(|error| WriteError::io(&path, error))?;

    // Den bisherigen Nachfolger auf das neue Kapitel umhängen.
    let mut touched = vec![path];
    if let Some((succ_path, _succ_id)) = successor {
        set_chapter_after(&succ_path, chapter_id)?;
        touched.push(succ_path);
    }

    Ok(touched)
}

// Legt ein neues Verweisdokument an (type: document) und verknüpft es an der
// Story. `role` bestimmt, an welche Story-Referenz die Dokument-ID gehängt wird:
//   "world-lore"  -> story.world_lore
//   "guidelines"  -> story.guidelines
//   "glossary"    -> story.glossary
// Die Datei heißt `<id>.md` im Story-Root. Existiert die Datei bereits oder ist
// die Rolle unbekannt, wird ein Fehler gemeldet.
// Gibt alle berührten Dateipfade zurück (Index 0 = das neue Dokument; ggf.
// Index 1 = die aktualisierte Story-Datei) — siehe create_event.
pub fn create_document(
    root: &Path,
    story: &str,
    id: &str,
    title: &str,
    role: &str,
) -> Result<Vec<PathBuf>, WriteError> {
    ensure_new_id(root, id)?;
    if role != "world-lore" && role != "guidelines" && role != "glossary" {
        return Err(WriteError::InvalidDocumentRole { role: role.into() });
    }
    let path = root.join(format!("{id}.md"));
    if path.exists() {
        return Err(WriteError::exists(&path));
    }

    // Dokument-Datei anlegen (Frontmatter + Body als Inhalt). Das Glossar
    // bekommt vorbelegte Kategorie-Überschriften (Personen/Begriffe/Orte) als
    // Startstruktur — rein als Body-Text, nichts, wonach der Code je sucht,
    // also frei erweiter-/umbenennbar, ohne dass etwas anderes davon abhängt.
    let body = if role == "glossary" {
        format!("# {title}\n\n## Personen\n\n## Begriffe\n\n## Orte\n")
    } else {
        format!("# {title}\n")
    };
    let content = format!("---\ntype: document\nid: {id}\nstory: {story}\ntitle: {title}\n---\n\n{body}");
    persistence::create(&path, &content)
        .map_err(|error| WriteError::io(&path, error))?;

    // Die Story finden und die Dokument-ID an die passende Referenz hängen.
    let loaded = parser::load_entities(root);
    let Some(loaded_story) = loaded
        .iter()
        .find(|le| matches!(&le.entity, Entity::Story(s) if s.common.id == story))
    else {
        // Kein Story-Erfolg nötig, wenn die Story fehlt — das Dokument existiert schon.
        return Ok(vec![path]);
    };
    let Entity::Story(story_entity) = loaded_story.entity.clone() else {
        return Ok(vec![path]);
    };
    let mut updated = story_entity;
    let target = match role {
        "world-lore" => &mut updated.world_lore,
        "guidelines" => &mut updated.guidelines,
        _ => &mut updated.glossary,
    };
    if !target.iter().any(|i| i == id) {
        target.push(id.to_string());
    }
    write_entity_metadata_to(&loaded_story.path, &Entity::Story(updated))?;

    Ok(vec![path, loaded_story.path.clone()])
}

// Wandelt Tage seit 1970-01-01 in ein (Jahr, Monat, Tag)-Tripel um.
// Proleptic-gregorianischer Algorithmus (Howard Hinnant, "chrono-Compatible
// Low-Level Date Algorithms"), korrekt auch über Schaltjahre hinweg. Kein
// Date-Crate als Abhängigkeit nötig für den einzigen Anwendungsfall (das
// heutige Datum beim Anlegen einer Story) — Daten sind sonst überall in Sweb
// freie Nutzer-Strings, nie berechnete Werte.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64; // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; // [0, 399]
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32; // [1, 31]
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32; // [1, 12]
    let year = if m <= 2 { y + 1 } else { y };
    (year, m, d)
}

// Das heutige Datum (UTC) als "YYYY-MM-DD".
fn today_iso() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let (y, m, d) = civil_from_days((secs / 86400) as i64);
    format!("{y:04}-{m:02}-{d:02}")
}

// Legt eine neue Story an: erzeugt eine Datei `<slug>.md` mit `type: story`
// im Story-Root und gibt deren Pfad zurück. Der Slug wird aus dem Titel
// abgeleitet (menschenlesbar, Obsidian-kompatibel). Existiert bereits eine
// Story-Datei im Ordner, wird ein Fehler gemeldet.
pub fn create_story(root: &Path, title: &str) -> Result<PathBuf, WriteError> {
    let slug = slugify(title);
    if slug.is_empty() {
        return Err(WriteError::InvalidStoryTitle);
    }
    ensure_new_id(root, &slug)?;
    let path = root.join(format!("{slug}.md"));
    if path.exists() {
        return Err(WriteError::exists(&path));
    }

    let created = today_iso();
    let content = format!(
        "---\ntype: story\nid: {slug}\ntitle: {title}\nstory: null\ncreated: {created}\ngenre: \nslug: {slug}\nworld-lore: []\nguidelines: []\nglossary: []\nimages: []\n---\n\n# {title}\n"
    );
    persistence::create(&path, content)
        .map_err(|error| WriteError::io(&path, error))?;
    Ok(path)
}

// Leitet einen menschenlesbaren Slug aus einem Titel ab: Kleinbuchstaben,
// nicht-alphanumerische Zeichen -> Bindestrich, führende/trailing entfernt.
pub fn slugify(s: &str) -> String {
    s.to_lowercase()
        .trim()
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join("-")
}

// Löscht eine Entitäts-Datei über ihre ID.
// Beim Löschen eines Chapters werden referenzierende
// Szenen mitbereinigt, damit keine Dangling References entstehen:
//   - Chapter gelöscht  -> scene.chapter des betroffenen Szenen auf None
// Für andere Entitätstypen (Character, Location, ...) wird nur die Datei
// selbst entfernt; Referenzen darauf bleiben (dangling) und werden vom Graph
// gemeldet (bewusst, da z.B. gelöschte Characters in vielen Szenen stehen).
// Gibt alle berührten Dateipfade zurück (Index 0 = die gelöschte Datei;
// danach ggf. bereinigte Szenen) — siehe create_event.
pub fn delete_entity(root: &Path, id: &str) -> Result<Vec<PathBuf>, WriteError> {
    let loaded = parser::load_entities(root);
    let found = unique(&loaded, id, |candidate| !matches!(candidate, Entity::SceneVersion(_)) && candidate.id() == id)?;
    let path = found.path.clone();
    let entity_type = Some(found.entity.entity_type());

    // Referenzierende Dateien bereinigen, BEVOR die Datei gelöscht wird: alle in
    // einer Charge und nur am betroffenen Feld, ihr Text bleibt unangetastet.
    let mut updates = Vec::new();
    match entity_type {
        Some("chapter") => {
            // Die Kapitel-Kette schließen: ein Nachfolger übernimmt das `after`
            // des gelöschten Kapitels, statt auf ein fehlendes Kapitel zu zeigen
            // (sonst stünde er als zweiter Anfang unsortiert neben dem ersten).
            let predecessor = match &found.entity { Entity::Chapter(c) => c.after.clone(), _ => None };
            for le in loaded.iter() {
                let Entity::Chapter(chapter) = &le.entity else { continue };
                if chapter.common.id == id || chapter.after.as_deref() != Some(id) { continue; }
                updates.push(field_update(&le.path, "after", predecessor.clone().map(serde_yaml::Value::String))?);
            }
            for le in loaded.iter() {
                let Entity::Scene(scene) = &le.entity else { continue };
                let needs_chapter = scene.chapter.as_deref() == Some(id);
                if !needs_chapter {
                    continue;
                }
                updates.push(field_update(&le.path, "chapter", None)?);
            }
        }
        _ => {}
    }
    persistence::write_batch(&updates)?;

    std::fs::remove_file(&path)
        .map_err(|e| WriteError::io(&path, e))?;
    let mut touched = vec![path];
    touched.extend(updates.into_iter().map(|update| update.path));
    Ok(touched)
}

// ============ Szenen ============
// Eine Szene ist eine Entity mit `type: scene` in einer Datei `scene-<id>.md`,
// im kanonischen Fall unter `Scenes/`.
//
// Legt eine neue Scene-Datei an. `scene_id` ist die vollständige ID (z.B. "scene-105").
// Wenn `after` gesetzt ist, wird `timeline-after` geschrieben und der bisherige
// Nachfolger von `after` (eine andere Szene mit `timeline-after == after`) wird
// automatisch auf die neue Szene umgehängt (Auto-Repoint, verkettete Liste —
// analog zu `create_event`). `after` kann ein Event oder eine andere Szene sein.
// Gibt alle berührten Dateipfade zurück (Index 0 = die neue Datei; ggf.
// Index 1 = der umgehängte Nachfolger) — siehe create_event.
pub fn create_scene(
    root: &Path,
    scene_id: &str,
    story: &str,
    title: &str,
    focus: &str,
    location: &str,
    characters: &[String],
    after: &str,
    event: &str,
) -> Result<Vec<PathBuf>, WriteError> {
    ensure_new_id(root, scene_id)?;
    let path = target_dir(root, "scene")?.join(format!("{scene_id}.md"));
    if path.exists() {
        return Err(WriteError::exists(&path));
    }

    // Auto-Repoint: den bisherigen Nachfolger (Event ODER Szene) von `after`
    // finden, bevor die neue Datei geschrieben wird -- Events und eventlose
    // Szenen teilen sich eine Kette (siehe find_timeline_successor).
    let successor = if after.is_empty() {
        None
    } else {
        find_timeline_successor(&parser::load_entities(root), after)
    };

    let mut fm = String::from("---\n");
    fm.push_str("type: scene\n");
    fm.push_str(&format!("id: {}\n", yaml_scalar(scene_id)));
    if !story.is_empty() {
        fm.push_str(&format!("story: {}\n", yaml_scalar(story)));
    }
    fm.push_str(&format!("title: {}\n", yaml_scalar(title)));
    if !focus.is_empty() {
        fm.push_str(&format!("focus: {}\n", yaml_scalar(focus)));
    }
    if !location.is_empty() {
        fm.push_str(&format!("location: {}\n", yaml_scalar(location)));
    }
    if !characters.is_empty() {
        fm.push_str("characters:\n");
        for c in characters {
            fm.push_str(&format!("  - {}\n", yaml_scalar(c)));
        }
    }
    if !after.is_empty() {
        fm.push_str(&format!("timeline-after: {}\n", yaml_scalar(after)));
    }
    if !event.is_empty() {
        fm.push_str(&format!("event: {}\n", yaml_scalar(event)));
    }
    fm.push_str("images: []\n");
    fm.push_str("---\n");

    let body = format!("\n# {title}\n");
    let content = format!("{fm}{body}");
    persistence::create(&path, content)
        .map_err(|error| WriteError::io(&path, error))?;

    // Den bisherigen Nachfolger auf die neue Szene umhängen.
    let mut touched = vec![path];
    if let Some((succ_path, _succ_id)) = successor {
        set_timeline_after(&succ_path, scene_id)?;
        touched.push(succ_path);
    }
    Ok(touched)
}

// Repointet die Scene-Kette, wenn eine Szene ihr `timeline-after` ändert.
// Analog zu `update_event`'s Zweischritt-Verfahren:
//   1. Herausnehmen: der alte Nachfolger zeigt auf den alten Vorgänger.
//   2. Einfügen: der neue Nachfolger (von `new_after`) zeigt auf diese Szene.
// Wird vor dem Schreiben der neuen Entity-Daten aufgerufen, damit die Kante
// im Frontmatter nicht schon auf den neuen Wert zeigt, während die Nachfolger
// noch auf den alten Vorgänger zeigen.
// `scene_id` = die Szene, die umgehängt wird.
// `old_after` = der bisherige `timeline-after`-Wert (leer = war Ketten-Anfang).
// `new_after` = der neue `timeline-after`-Wert (leer = wird Ketten-Anfang).
// Gibt alle berührten Dateipfade zurück (der alte und/oder neue Nachfolger,
// falls umgehängt — NICHT `scene_id`s eigene Datei, die schreibt der
// Aufrufer separat) — siehe create_event.
pub fn repoint_scene_timeline(
    root: &Path,
    scene_id: &str,
    old_after: &str,
    new_after: &str,
) -> Result<Vec<PathBuf>, String> {
    // Nur repointen, wenn sich after tatsächlich geändert hat.
    if old_after == new_after {
        return Ok(vec![]);
    }

    // Einmal laden für beide Lookups unten (is_insertion/Schritt 1/Schritt 2)
    // — wie bei update_event betrifft Schritt 1s Schreiben nie das Kriterium,
    // das Schritt 2 sucht.
    let loaded = parser::load_entities(root);

    // "Verschiebung" vs. "Einfügung" (analog zu update_event, siehe dort für
    // die ausführliche Begründung): zeigt der neue Vorgänger selbst schon auf
    // meinen alten Vorgänger, schiebt sich hier nur ein bereits vorhandener
    // Knoten direkt vor mich -- mein alter Nachfolger gehört nicht dazu und
    // darf nicht umgehängt werden.
    let is_insertion = !new_after.is_empty() && entity_timeline_after(&loaded, new_after) == old_after;

    let mut touched = Vec::new();

    // Schritt 1: alten Nachfolger auf alten Vorgänger umhängen.
    if !is_insertion {
        if let Some((succ_path, succ_id)) = find_timeline_successor(&loaded, scene_id) {
            // Nicht auf sich selbst umhängen (falls der Nachfolger die Szene selbst ist).
            if succ_id != scene_id {
                set_timeline_after(&succ_path, old_after)?;
                touched.push(succ_path);
            }
        }
    }

    // Schritt 2: neuen Nachfolger auf diese Szene umhängen.
    if !new_after.is_empty() {
        if let Some((succ_path, succ_id)) = find_timeline_successor(&loaded, new_after) {
            // Nicht auf sich selbst umhängen.
            if succ_id != scene_id {
                set_timeline_after(&succ_path, scene_id)?;
                touched.push(succ_path);
            }
        }
    }

    Ok(touched)
}

// ============ Kapitel-Kette (Lese-Reihenfolge) ============
// Kapitel haben eine eigene `after:`-Kette (relativer Vorgänger), analog zu
// `timeline-after` bei Events/Szenen, aber für die Lese-/Erzähl-Reihenfolge
// der Kapitel — nicht die In-Welt-Zeitachse. Feldname ist `after:` (ohne
// `timeline-`-Präfix), um die "drei Achsen getrennt"-Regel zu respektieren.

// ID des Nachfolgers zurück. None, wenn `after_id` keinen Chapter-Nachfolger hat.
fn find_chapter_successor(loaded: &[parser::LoadedEntity], after_id: &str) -> Option<(PathBuf, String)> {
    loaded
        .iter()
        .find(|le| match &le.entity {
            Entity::Chapter(c) => c.after.as_deref() == Some(after_id),
            _ => false,
        })
        .map(|le| (le.path.clone(), le.entity.id().to_string()))
}

// Ändert das `after`-Feld einer Chapter-Datei auf einen neuen Wert.
fn set_chapter_after(path: &Path, new_after: &str) -> Result<(), String> {
    set_frontmatter_field(path, "after", new_after)
}

// Repointet die Kapitel-Kette, wenn ein Kapitel sein `after` ändert.
// Analog zu `repoint_scene_timeline` (Zweischritt: herausnehmen + einfügen).
// Gibt alle berührten Dateipfade zurück (siehe repoint_scene_timeline).
pub fn repoint_chapter_timeline(
    root: &Path,
    chapter_id: &str,
    old_after: &str,
    new_after: &str,
) -> Result<Vec<PathBuf>, String> {
    if old_after == new_after {
        return Ok(vec![]);
    }

    // Einmal laden für beide Lookups (siehe repoint_scene_timeline).
    let loaded = parser::load_entities(root);
    let mut touched = Vec::new();

    // Schritt 1: alten Nachfolger auf alten Vorgänger umhängen.
    if let Some((succ_path, succ_id)) = find_chapter_successor(&loaded, chapter_id) {
        if succ_id != chapter_id {
            set_chapter_after(&succ_path, old_after)?;
            touched.push(succ_path);
        }
    }

    // Schritt 2: neuen Nachfolger auf dieses Kapitel umhängen.
    if !new_after.is_empty() {
        if let Some((succ_path, succ_id)) = find_chapter_successor(&loaded, new_after) {
            if succ_id != chapter_id {
                set_chapter_after(&succ_path, chapter_id)?;
                touched.push(succ_path);
            }
        }
    }

    Ok(touched)
}

// Löscht eine Szene und ALLE ihre Versionen. Bereinigt dabei — analog zu
// `delete_entity` bei Chapter — alle Referenzen AUF die gelöschte
// Szene, damit keine Dangling References in Listen-Feldern zurückbleiben:
//   - Chapter.order: die Szenen-ID wird entfernt
//   - andere Szenen mit timeline_after == scene_id: werden auf den Vorgänger
//     der gelöschten Szene umgehängt (Kette bleibt zusammenhängend, wie beim
//     Auto-Repoint in delete_event)
// Referenzen aus anderen Entitätstypen (z.B. Scene.event) bleiben bewusst
// dangling, wie auch sonst in Sweb (siehe delete_entity).
// Gibt alle berührten Dateipfade zurück (gelöschte Szene + Versionen,
// bereinigte Chapter/Szenen/Events) — siehe create_event.
pub fn delete_scene(root: &Path, scene_id: &str) -> Result<Vec<PathBuf>, WriteError> {
    let entities = parser::load_entities(root);
    let scene_entry = unique_of_type(&entities, scene_id, "scene")?;
    let scene_path = scene_entry.path.clone();
    // Vorgänger der gelöschten Szene auf der Timeline (für das Umhängen ihres
    // Nachfolgers, falls einer existiert).
    let predecessor = match &scene_entry.entity {
        Entity::Scene(s) => s.timeline_after.clone(),
        _ => None,
    };

    let version_paths: Vec<_> = entities
        .iter()
        .filter(|le| matches!(&le.entity,
            Entity::SceneVersion(v) if v.scene == scene_id
        ))
        .map(|le| le.path.clone())
        .collect();

    // Referenzierende Entitäten bereinigen, BEVOR die Datei gelöscht wird: alle in
    // einer Charge und nur am betroffenen Feld, ihr Text bleibt unangetastet.
    let new_after = predecessor.map(serde_yaml::Value::String);
    let mut updates = Vec::new();
    for le in entities.iter() {
        updates.push(match &le.entity {
            Entity::Chapter(ch) if ch.order.iter().any(|id| id == scene_id) => {
                let order: Vec<&String> = ch.order.iter().filter(|id| *id != scene_id).collect();
                field_update(&le.path, "order", Some(serde_yaml::to_value(order).map_err(|e| e.to_string())?))?
            }
            Entity::Scene(s) if s.common.id != scene_id && s.timeline_after.as_deref() == Some(scene_id) =>
                field_update(&le.path, "timeline-after", new_after.clone())?,
            // Ein Event kann die gelöschte Szene ebenso gut als Vorgänger
            // haben wie eine andere Szene (gemeinsame Kette, siehe
            // find_timeline_successor) -- sonst bliebe das Event mit einer
            // toten Referenz zurück, statt umgehängt zu werden.
            Entity::Event(ev) if ev.timeline_after.as_deref() == Some(scene_id) =>
                field_update(&le.path, "timeline-after", new_after.clone())?,
            _ => continue,
        });
    }
    persistence::write_batch(&updates)?;

    for p in &version_paths {
        std::fs::remove_file(p)
            .map_err(|e| WriteError::io(p, e))?;
    }
    std::fs::remove_file(&scene_path)
        .map_err(|e| WriteError::io(&scene_path, e))?;

    let mut touched = vec![scene_path];
    touched.extend(version_paths);
    touched.extend(updates.into_iter().map(|update| update.path));
    Ok(touched)
}

// Benennt eine Szene um. Titel, ID und Dateiname ändern sich gemeinsam, damit
// sie nicht auseinanderlaufen. Die Szene und ihre Versionen werden unter dem
// neuen Namen in ihrem kanonischen Ordner neu angelegt: der Text bleibt Byte für
// Byte erhalten, bis auf `id`/`title`/`scene` und eine Titelüberschrift, die
// noch genau dem alten Titel entspricht. Danach werden alle Frontmatter-Verweise
// umgeschrieben (`timeline-after` von Szenen und Events, Kapitel-`order`) und
// zuletzt die alten Dateien entfernt. So bleibt bei einem Fehler unterwegs nie
// ein Text verloren. Freitext, der die alte ID erwähnt (Notizen, Reviews),
// bleibt bewusst, wie er ist. Bleibt die ID gleich, ändert sich nur der Titel.
pub fn rename_scene(root: &Path, scene_id: &str, new_id: &str, new_title: &str) -> Result<Vec<PathBuf>, WriteError> {
    let new_title = new_title.trim();
    if new_title.is_empty() { return Err(WriteError::EmptySceneTitle); }
    validate_id(new_id)?;
    let loaded = parser::load_entities(root);
    let scene_entry = unique(&loaded, scene_id, |candidate| !matches!(candidate, Entity::SceneVersion(_)) && candidate.id() == scene_id)?;
    let Entity::Scene(scene) = &scene_entry.entity else {
        return Err(WriteError::EntityTypeMismatch {
            id: scene_id.into(),
            expected: "scene".into(),
            actual: scene_entry.entity.entity_type().into(),
        });
    };
    let old_title = scene.common.title.clone();
    let str_value = |v: &str| serde_yaml::Value::String(v.into());

    let scene_original = read_text(&scene_entry.path)?;
    let scene_content = with_fields(
        &scene_original,
        &[("id", str_value(new_id)), ("title", str_value(new_title))],
        &format!("# {old_title}"),
        &format!("# {new_title}"),
    )?;

    // Versionsdateien: Szenen-Verweis und Titelüberschrift nachziehen.
    let mut versions = Vec::new();
    for le in &loaded {
        let Entity::SceneVersion(version) = &le.entity else { continue };
        if version.scene != scene_id { continue; }
        let vid = &version.common.id;
        let original = read_text(&le.path)?;
        let old_heading = format!("# Version {vid} — {old_title}");
        let new_heading = format!("# Version {vid} — {new_title}");
        let content = if new_id == scene_id {
            let body_start = parser::body_offset(&original).ok_or_else(|| WriteError::InvalidFrontmatter {
                path: le.path.display().to_string(),
            })?;
            let Some(content) = replace_heading(&original, body_start, &old_heading, &new_heading) else {
                continue;
            };
            content
        } else {
            with_fields(&original, &[("scene", str_value(new_id))], &old_heading, &new_heading)?
        };
        versions.push((le.path.clone(), original, vid.clone(), content));
    }

    if new_id == scene_id {
        // Gleiche ID: alles bleibt an seinem Platz, nur Inhalte ändern sich.
        let mut updates = vec![persistence::BatchWrite { path: scene_entry.path.clone(), original: scene_original, content: scene_content }];
        updates.extend(versions.into_iter()
            .map(|(path, original, _, content)| persistence::BatchWrite { path, original, content }));
        persistence::write_batch(&updates)?;
        return Ok(updates.into_iter().map(|update| update.path).collect());
    }
    ensure_new_id(root, new_id)?;

    // Neue Dateien vorbereiten: (alter Pfad, alter Inhalt, neuer Pfad, neuer Inhalt).
    let mut moves = vec![(scene_entry.path.clone(), scene_original, target_dir(root, "scene")?.join(format!("{new_id}.md")), scene_content)];
    for (path, original, vid, content) in versions {
        moves.push((path, original, target_dir(root, "scene-version")?.join(format!("{new_id}_{vid}.md")), content));
    }
    if let Some((_, _, taken, _)) = moves.iter().find(|(_, _, to, _)| to.exists()) {
        return Err(WriteError::exists(taken));
    }

    // Verweise anderer Dateien auf die alte ID.
    let mut references = Vec::new();
    for le in &loaded {
        let field = match &le.entity {
            Entity::Scene(s) if s.common.id != scene_id && s.timeline_after.as_deref() == Some(scene_id) => ("timeline-after", str_value(new_id)),
            Entity::Event(e) if e.timeline_after.as_deref() == Some(scene_id) => ("timeline-after", str_value(new_id)),
            Entity::Chapter(ch) if ch.order.iter().any(|id| id == scene_id) => {
                let order: Vec<String> = ch.order.iter().map(|id| if id == scene_id { new_id.to_string() } else { id.clone() }).collect();
                ("order", serde_yaml::to_value(order).map_err(|e| e.to_string())?)
            }
            _ => continue,
        };
        let original = read_text(&le.path)?;
        let content = with_fields(&original, &[field], "", "")?;
        references.push(persistence::BatchWrite { path: le.path.clone(), original, content });
    }

    let mut created = Vec::new();
    let undo_created = |created: &[PathBuf]| for path in created { let _ = std::fs::remove_file(path); };
    for (_, _, to, content) in &moves {
        if let Err(e) = persistence::create(to, content) {
            undo_created(&created);
            return Err(WriteError::io(to, e));
        }
        created.push(to.clone());
    }
    if let Err(e) = persistence::write_batch(&references) {
        undo_created(&created);
        return Err(e.into());
    }
    // Erst jetzt die alten Dateien entfernen, und nur, wenn sie seit dem Lesen
    // unverändert sind; eine geänderte bleibt stehen statt Text zu verlieren.
    let mut kept = Vec::new();
    for (from, original, _, _) in &moves {
        if read_text(from).is_ok_and(|content| content == *original) {
            std::fs::remove_file(from).map_err(|e| WriteError::RenameCleanupIncomplete {
                detail: format!("{}: {e}", from.display()),
            })?;
        } else {
            kept.push(from.display().to_string());
        }
    }

    let mut touched: Vec<PathBuf> = created;
    touched.extend(moves.into_iter().map(|(from, _, _, _)| from));
    touched.extend(references.into_iter().map(|update| update.path));
    if !kept.is_empty() {
        return Err(WriteError::RenameCleanupIncomplete {
            detail: format!("Dateien wurden während des Umbenennens geändert: {}", kept.join(", ")),
        });
    }
    Ok(touched)
}

// Eine Trennlinie in der Ausformulierung (`---`, auch länger, Leerzeichen
// drumherum egal) markiert eine mögliche Szenengrenze.
pub fn is_split_marker(line: &str) -> bool {
    let t = line.trim();
    t.len() >= 3 && t.chars().all(|c| c == '-')
}

// Teilt eine Szene an der `marker`-ten Trennlinie (0-basiert) ihrer
// Ausformulierung. Der Text nach der Linie bis zur nächsten `## `-Überschrift
// (z.B. "## Notizen" oder "## Rejected Part") wird zu einer neuen Szene direkt
// danach: auf der Timeline (der bisherige Nachfolger hängt dann an ihr) und im
// Kapitel. Die neue Szene erbt die Eigenschaften (Tags, Fokus, Anwesende, Ort,
// Event, Kapitel) und die Beats; Notizen und alles ab der nächsten
// Überschrift bleiben nur bei der ursprünglichen Szene. Die Trennlinie selbst
// fällt weg. Neue Dateien entstehen zuerst; die Änderungen an bestehenden
// Dateien laufen danach als eine Charge, sonst werden die neuen wieder entfernt.
pub fn split_scene(
    root: &Path,
    scene_id: &str,
    version_id: &str,
    marker: usize,
    expected_revision: &str,
    new_id: &str,
    new_title: &str,
    new_focus: &str,
) -> Result<Vec<PathBuf>, WriteError> {
    let new_title = new_title.trim();
    if new_title.is_empty() { return Err(WriteError::EmptySceneTitle); }
    ensure_new_id(root, new_id)?;
    let loaded = parser::load_entities(root);
    let scene_entry = unique_of_type(&loaded, scene_id, "scene")?;
    let version_entry = unique(&loaded, version_id, |candidate| matches!(candidate, Entity::SceneVersion(v) if v.scene == scene_id && v.common.id == version_id))?;

    // Die Versionsdatei an der Trennlinie zerlegen.
    let version_original = read_text(&version_entry.path)?;
    if crate::revision::content_revision(version_original.as_bytes()) != expected_revision {
        return Err(WriteError::FileChanged { path: version_entry.path.display().to_string() });
    }
    let body_start = parser::body_offset(&version_original).ok_or_else(|| WriteError::InvalidFrontmatter { path: version_entry.path.display().to_string() })?;
    let mut offset = body_start;
    let mut beats_start = None;
    let mut beats_end = None;
    let mut prose_start = None;
    let mut prose_end = version_original.len();
    let mut markers = Vec::new();
    for line in version_original[body_start..].split_inclusive('\n') {
        let text = line.trim_end_matches(['\r', '\n']);
        if prose_start.is_none() {
            if beats_start.is_some() && beats_end.is_none() && text.starts_with("## ") { beats_end = Some(offset); }
            if beats_start.is_none() && text == "## Beats" { beats_start = Some(offset + line.len()); }
            if text == "## Ausformulierung" { prose_start = Some(offset + line.len()); }
        } else if text.starts_with("## ") {
            prose_end = offset;
            break;
        } else if is_split_marker(text) {
            markers.push((offset, offset + line.len()));
        }
        offset += line.len();
    }
    let prose_start = prose_start.ok_or(WriteError::SplitProseMissing)?;
    let (cut, after_marker) = *markers.get(marker).ok_or(WriteError::SplitMarkerMissing)?;
    let moved = version_original[after_marker..prose_end].trim();
    if moved.is_empty() { return Err(WriteError::SplitTextAfterMissing); }
    if version_original[prose_start..cut].trim().is_empty() { return Err(WriteError::SplitTextBeforeMissing); }
    let rest = &version_original[prose_end..];
    let kept = format!("{}\n{}{}", version_original[..cut].trim_end(), if rest.is_empty() { "" } else { "\n" }, rest);
    // Beats enden an der nächsten Überschrift: Notizen davor wie dahinter gehören
    // zur ursprünglichen Szene.
    let beats = beats_start.zip(beats_end)
        .map(|(start, end)| version_original[start..end].trim())
        .unwrap_or_default();

    // Neue Szene: Eigenschaften der alten, eigene Identität, direkt danach.
    let str_value = |v: &str| serde_yaml::Value::String(v.into());
    let scene_original = read_text(&scene_entry.path)?;
    let (mut scene_fm, _) = frontmatter_parts(&scene_original)?;
    scene_fm.insert(str_value("id"), str_value(new_id));
    scene_fm.insert(str_value("title"), str_value(new_title));
    scene_fm.insert(str_value("timeline-after"), str_value(scene_id));
    scene_fm.insert(str_value("selected-version"), str_value(version_id));
    // Ein festes Datum gehört zur ursprünglichen Szene; die neue hängt an ihr.
    scene_fm.remove(str_value("date"));
    if !new_focus.is_empty() { scene_fm.insert(str_value("focus"), str_value(new_focus)); }
    let new_scene = render_new(&scene_original, &scene_fm, &format!("\n# {new_title}\n"))?;

    let (mut version_fm, _) = frontmatter_parts(&version_original)?;
    version_fm.insert(str_value("scene"), str_value(new_id));
    let new_version = render_new(&version_original, &version_fm, &format!("\n# Version {version_id}\n\n## Beats\n\n{beats}\n\n## Ausformulierung\n\n{moved}\n"))?;

    let scene_path = target_dir(root, "scene")?.join(format!("{new_id}.md"));
    let version_path = target_dir(root, "scene-version")?.join(format!("{new_id}_{version_id}.md"));
    if let Some(taken) = [&scene_path, &version_path].into_iter().find(|p| p.exists()) {
        return Err(WriteError::exists(taken));
    }

    // Bestehende Dateien: gekürzte Version, umgehängter Nachfolger, Kapitel.
    let mut updates = vec![persistence::BatchWrite { path: version_entry.path.clone(), original: version_original.clone(), content: kept }];
    for le in &loaded {
        let field = match &le.entity {
            Entity::Scene(s) if s.common.id != scene_id && s.timeline_after.as_deref() == Some(scene_id) => ("timeline-after", str_value(new_id)),
            Entity::Event(e) if e.timeline_after.as_deref() == Some(scene_id) => ("timeline-after", str_value(new_id)),
            Entity::Chapter(ch) if ch.order.iter().any(|id| id == scene_id) => {
                let mut order = Vec::with_capacity(ch.order.len() + 1);
                for id in &ch.order {
                    order.push(id.clone());
                    if id == scene_id { order.push(new_id.to_string()); }
                }
                ("order", serde_yaml::to_value(order).map_err(|e| e.to_string())?)
            }
            _ => continue,
        };
        let original = read_text(&le.path)?;
        let content = with_fields(&original, &[field], "", "")?;
        updates.push(persistence::BatchWrite { path: le.path.clone(), original, content });
    }

    persistence::create(&scene_path, new_scene).map_err(|e| WriteError::io(&scene_path, e))?;
    if let Err(e) = persistence::create(&version_path, new_version) {
        let _ = std::fs::remove_file(&scene_path);
        return Err(WriteError::io(&version_path, e));
    }
    if let Err(e) = persistence::write_batch(&updates) {
        let _ = std::fs::remove_file(&scene_path);
        let _ = std::fs::remove_file(&version_path);
        return Err(e.into());
    }
    let mut touched = vec![scene_path, version_path];
    touched.extend(updates.into_iter().map(|update| update.path));
    Ok(touched)
}

fn read_text(path: &Path) -> Result<String, WriteError> {
    std::fs::read_to_string(path).map_err(|e| WriteError::io(path, e))
}

// Setzt Frontmatter-Felder und passt eine passende Titelüberschrift im Body an.
fn with_fields(content: &str, fields: &[(&str, serde_yaml::Value)], old_heading: &str, new_heading: &str) -> Result<String, String> {
    let (mut mapping, body) = frontmatter_parts(content)?;
    for (key, value) in fields {
        mapping.insert(serde_yaml::Value::String((*key).into()), value.clone());
    }
    let new_body = replace_heading(body, 0, old_heading, new_heading);
    render_mapping(content, &mapping, new_body.as_deref().unwrap_or(body))
}

// Ersetzt die erste nichtleere Body-Zeile, wenn sie genau der alten Überschrift
// entspricht. Frontmatter, Zeilenenden und der übrige Text bleiben bytegleich.
fn replace_heading(content: &str, body_start: usize, old_heading: &str, new_heading: &str) -> Option<String> {
    if old_heading.is_empty() || old_heading == new_heading {
        return None;
    }
    let mut start = body_start;
    for line in content[body_start..].split_inclusive('\n') {
        if line.trim().is_empty() {
            start += line.len();
            continue;
        }
        if line.trim_end_matches(['\r', '\n']) != old_heading {
            return None;
        }
        let mut updated = content.to_owned();
        updated.replace_range(start..start + old_heading.len(), new_heading);
        return Some(updated);
    }
    None
}

// Setzt das `selected-version`-Feld im Frontmatter einer Scene-Datei (analog
// zu set_timeline_after/set_chapter_after oben). Anders als dort ist der
// "Feld existiert noch nicht"-Fall hier der REGELFALL statt die Ausnahme --
// eine frisch angelegte Szene hat nie schon ein selected-version. Deshalb
// wird hier bewusst vor der LETZTEN `---`-Zeile eingefügt (der schließenden),
// nicht vor der ersten passenden wie in den beiden Funktionen oben (die für
// den "Feld existiert schon"-Fall geschrieben wurden und im "existiert
// noch nicht"-Zweig vor die ÖFFNENDE `---`-Zeile einfügen würden).
fn set_scene_selected_version(path: &Path, version_id: &str) -> Result<(), String> {
    set_frontmatter_field(path, "selected-version", version_id)
}

// Einmaliger Reparatur-Helfer für Bestandsdaten von vor `create_scene_version`s
// Auto-Select (siehe dort): Szenen mit GENAU einer Version, aber ohne
// gesetztes `selected-version`, bekommen ihre einzige Version nachträglich
// markiert. Rührt Szenen mit 0 oder >1 Versionen nicht an -- bei >1 Versionen
// wäre ein fehlendes selected-version potenziell eine bewusste Abwahl (Stern
// erneut geklickt), die nicht überschrieben werden soll. Gibt die IDs der
// reparierten Szenen zurück.
pub fn backfill_scene_selected_versions(root: &Path) -> Result<Vec<String>, String> {
    let loaded = parser::load_entities(root);

    let mut version_counts: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut single_version_id: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    for le in &loaded {
        if let Entity::SceneVersion(v) = &le.entity {
            *version_counts.entry(v.scene.clone()).or_insert(0) += 1;
            single_version_id.insert(v.scene.clone(), v.common.id.clone());
        }
    }

    let mut fixed = Vec::new();
    for le in &loaded {
        let Entity::Scene(s) = &le.entity else { continue };
        let has_selected = s.selected_version.as_deref().is_some_and(|v| !v.is_empty());
        if has_selected {
            continue;
        }
        if version_counts.get(&s.common.id).copied() != Some(1) {
            continue;
        }
        let version_id = single_version_id.get(&s.common.id).expect("count==1 impliziert Eintrag");
        set_scene_selected_version(&le.path, version_id)?;
        fixed.push(s.common.id.clone());
    }

    Ok(fixed)
}

// ============ Scene-Versionen ============
// Eine Scene-Version ist eine eigene Datei `<scene-id>_<version-id>.md`, im
// kanonischen Fall unter `Versions/`, die ihre Scene über `scene:` referenziert.
// Beats + Ausformulierung leben ATOMAR im Body der Version —
// sie sind nicht getrennt editierbar, sondern gehören zusammen.
// Gibt alle berührten Dateipfade zurück (Index 0 = die neue Version; ggf.
// Index 1 = die Scene-Datei, falls als erste Version markiert) — siehe
// create_event.
pub fn create_scene_version(
    root: &Path,
    scene_id: &str,
    version_id: &str,
    label: &str,
    status: &str,
) -> Result<Vec<PathBuf>, WriteError> {
    validate_id(scene_id)?;
    validate_id(version_id)?;
    let existing = parser::load_entities(root);
    if existing.iter().any(|le| matches!(&le.entity, Entity::SceneVersion(v) if v.scene == scene_id && v.common.id == version_id)) {
        return Err(WriteError::VersionIdTaken { id: version_id.into(), scene_id: scene_id.into() });
    }
    // If a parent exists, refuse an ambiguous or incorrectly typed identity before writing.
    if existing.iter().any(|le| !matches!(le.entity, Entity::SceneVersion(_)) && le.entity.id() == scene_id) {
        resolve_id_path(root, scene_id, "scene")?;
    }
    let path = target_dir(root, "scene-version")?.join(format!("{scene_id}_{version_id}.md"));
    if path.exists() {
        return Err(WriteError::exists(&path));
    }

    // Vor dem Schreiben laden (einmal, für beide Lookups unten) und prüfen,
    // ob dies die ERSTE Version dieser Szene ist -- danach würde load_entities
    // die neue Datei schon mitzählen. Eine Szene ohne markierte Version wäre
    // sonst inkonsistent: die UI zeigt den Stern erst, seit die Versions-Liste
    // sichtbar ist, setzt ihn aber nirgends automatisch (siehe ScenesView.tsx
    // effectiveVersion-Kommentar). Der Scene-Datei-Lookup unten (nach dem
    // Schreiben) nutzt denselben, hier schon geladenen Stand -- das Schreiben
    // betrifft nur die neue Versions-Datei, nie die Scene-Datei selbst.
    let loaded = parser::load_entities(root);
    let is_first_version = !loaded.iter().any(
        |le| matches!(&le.entity, Entity::SceneVersion(v) if v.scene == scene_id),
    );

    let mut fm = String::from("---\n");
    fm.push_str("type: scene-version\n");
    fm.push_str(&format!("id: {}\n", yaml_scalar(version_id)));
    fm.push_str(&format!("scene: {}\n", yaml_scalar(scene_id)));
    if !label.is_empty() {
        fm.push_str(&format!("label: {}\n", yaml_scalar(label)));
    }
    if !status.is_empty() {
        fm.push_str(&format!("status: {}\n", yaml_scalar(status)));
    }
    fm.push_str("---\n");

    // Standard-Body: Beats + Ausformulierung als leere Sektionen (atomar).
    let body = format!(
        "\n# Version {version_id}\n\n## Beats\n\n1. \n\n## Ausformulierung\n\n"
    );

    let content = format!("{fm}{body}");
    persistence::create(&path, content)
        .map_err(|error| WriteError::io(&path, error))?;

    let mut touched = vec![path];
    if is_first_version {
        if let Some(scene_path) = loaded
            .iter()
            .find(|le| matches!(&le.entity, Entity::Scene(s) if s.common.id == scene_id))
            .map(|le| le.path.clone())
        {
            set_scene_selected_version(&scene_path, version_id)?;
            touched.push(scene_path);
        }
    }

    Ok(touched)
}

// Löscht eine Scene-Version-Datei über Scene-ID + Versions-ID. Der Pfad wird
// über den Parser-Lookup gefunden (rekursiver Scan), weil die Datei in einem
// Unterordner (z.B. `Scenes/`) liegen kann — `root.join(...)` würde ihn falsch raten.
// Gibt den gelöschten Dateipfad zurück — siehe create_event.
pub fn delete_scene_version(root: &Path, scene_id: &str, version_id: &str) -> Result<Vec<PathBuf>, WriteError> {
    let loaded = parser::load_entities(root);
    let path = unique(&loaded, version_id, |candidate| matches!(candidate, Entity::SceneVersion(v) if v.scene == scene_id && v.common.id == version_id))?.path.clone();
    std::fs::remove_file(&path)
        .map_err(|e| WriteError::io(&path, e))?;
    Ok(vec![path])
}

// Liest den Wert eines Felds aus Frontmatter-Text (z.B. "story: beispielstory" -> "beispielstory").
fn extract_field(content: &str, key: &str) -> String {
    for line in content.lines() {
        if let Some(rest) = line.trim_start().strip_prefix(key) {
            return rest.trim().trim_matches('"').to_string();
        }
    }
    String::new()
}

// ============ Tests ============

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Common, Scene};

    #[test]
    fn duplicate_entry_returns_code_and_id_without_overwriting_file() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_error_codes_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = create_entity(&dir, "character", "char-a", "", "Original").unwrap();
        let error = create_entity(&dir, "location", "char-a", "", "Duplicate").unwrap_err();
        assert_eq!(serde_json::to_value(error).unwrap(), serde_json::json!({
            "code": "entity_id_taken",
            "id": "char-a",
        }));
        assert!(std::fs::read_to_string(path).unwrap().contains("title: Original"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn create_event_schreibt_datei() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = create_event(&dir, "erstkontakt", "beispielstory", "Erstkontakt", "Die Gäste kommen an.", "", "2024-05-04", None, "", "").unwrap()[0].clone();
        assert!(path.ends_with("erstkontakt.md"));

        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("type: event"));
        assert!(content.contains("id: erstkontakt"));
        assert!(content.contains("story: beispielstory"));
        assert!(content.contains("title: Erstkontakt"));
        assert!(content.contains("description: Die Gäste kommen an."));
        assert!(content.contains("date: 2024-05-04"));
        // Ohne `after` kein timeline-after-Feld.
        assert!(!content.contains("timeline-after"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_event_schreibt_importance() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_imp_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = create_event(&dir, "e1", "beispielstory", "T", "", "", "", Some(5), "", "").unwrap()[0].clone();
        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("importance: 5"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_event_schreibt_category() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_cat_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = create_event(&dir, "e1", "beispielstory", "T", "", "", "", None, "Politik", "").unwrap()[0].clone();
        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("category: Politik"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_event_ohne_category_laesst_feld_weg() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_nocat_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = create_event(&dir, "e1", "beispielstory", "T", "", "", "", None, "", "").unwrap()[0].clone();
        let content = std::fs::read_to_string(&path).unwrap();
        assert!(!content.contains("category"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_event_ohne_importance_laesst_feld_weg() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_noimp_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = create_event(&dir, "e1", "beispielstory", "T", "", "", "", None, "", "").unwrap()[0].clone();
        let content = std::fs::read_to_string(&path).unwrap();
        assert!(!content.contains("importance"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_event_doppelt_gibt_err() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_dup_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "e1", "beispielstory", "T", "", "", "", None, "", "").unwrap();
        let result = create_event(&dir, "e1", "beispielstory", "T", "", "", "", None, "", "");
        assert!(result.is_err());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn update_event_behaelt_body() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_upd_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = create_event(&dir, "e1", "beispielstory", "Alt", "alte Beschreibung", "raid", "", None, "", "").unwrap()[0].clone();
        // Body mit Inhalt ergänzen.
        let mut content = std::fs::read_to_string(&path).unwrap();
        content.push_str("\nExtra Body-Text.\n");
        std::fs::write(&path, content).unwrap();

        update_event(&dir, &path, "Neu", "neue Beschreibung", "raid2", "2024-06-01", None, "", "").unwrap();

        let updated = std::fs::read_to_string(&path).unwrap();
        assert!(updated.contains("title: Neu"));
        assert!(updated.contains("description: neue Beschreibung"));
        assert!(updated.contains("timeline-after: raid2"));
        assert!(updated.contains("date: 2024-06-01"));
        // Story + ID bleiben aus dem Original erhalten.
        assert!(updated.contains("story: beispielstory"));
        assert!(updated.contains("id: e1"));
        // Body bleibt erhalten.
        assert!(updated.contains("Extra Body-Text."));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn update_event_entfernt_leere_felder() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_clr_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = create_event(&dir, "e1", "beispielstory", "T", "desc", "raid", "2024-05-04", None, "", "").unwrap()[0].clone();
        // after + date leeren.
        update_event(&dir, &path, "T", "desc", "", "", None, "", "").unwrap();

        let updated = std::fs::read_to_string(&path).unwrap();
        assert!(!updated.contains("timeline-after"));
        assert!(!updated.contains("date:"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_event_hängt_nachfolger_automatisch_um() {
        // Kette: A, dann B "nach A". Dann kommt Event C "nach A" dazwischen.
        // Der bisherige Nachfolger von A (B) muss auf C umgebogen werden.
        let dir = std::env::temp_dir().join(format!("sweb_writer_repoint_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        create_event(&dir, "event-b", "beispielstory", "B", "", "", "", None, "", "").unwrap(); // haengt ans Ende -> nach A
        create_event(&dir, "event-c", "beispielstory", "C", "", "event-a", "", None, "", "").unwrap(); // dazwischen

        // B muss jetzt auf C zeigen; C auf A.
        let b = std::fs::read_to_string(dir.join("Events").join("event-b.md")).unwrap();
        assert!(b.contains("timeline-after: event-c"), "B muss auf C zeigen, war: {b}");
        let c = std::fs::read_to_string(dir.join("Events").join("event-c.md")).unwrap();
        assert!(c.contains("timeline-after: event-a"), "C muss auf A zeigen, war: {c}");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_event_ohne_after_hängt_ans_ende_der_kette() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_norepoint_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();

        // Event B OHNE after -> wird ans Ende (nach event-a) gehängt.
        create_event(&dir, "event-b", "beispielstory", "B", "", "", "", None, "", "").unwrap();

        // B zeigt auf A.
        let event_b = std::fs::read_to_string(dir.join("Events").join("event-b.md")).unwrap();
        assert!(event_b.contains("timeline-after: event-a"));

        // C OHNE after -> wird ans Ende (nach B) gehängt.
        create_event(&dir, "event-c", "beispielstory", "C", "", "", "", None, "", "").unwrap();
        let event_c = std::fs::read_to_string(dir.join("Events").join("event-c.md")).unwrap();
        assert!(event_c.contains("timeline-after: event-b"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn update_event_hängt_nachfolger_beim_umhängen_um() {
        // Aufbau: A, B (nach A), C (nach B). Reihenfolge: C -> B -> A.
        // B von "nach A" auf "nach C" umhängen:
        //   C (war "nach B") -> zurueck auf "nach A"
        //   B zeigt auf C
        let dir = std::env::temp_dir().join(format!("sweb_writer_upd_repoint_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        create_event(&dir, "event-b", "beispielstory", "B", "", "", "", None, "", "").unwrap(); // haengt ans Ende -> nach A
        create_event(&dir, "event-c", "beispielstory", "C", "", "", "", None, "", "").unwrap(); // haengt ans Ende -> nach B

        // B umhaengen: von "nach event-a" auf "nach event-c".
        let b_path = dir.join("Events").join("event-b.md");
        update_event(&dir, &b_path, "B", "", "event-c", "", None, "", "").unwrap();

        // C muss zurueck auf "nach event-a" (war Nachfolger von B).
        let c = std::fs::read_to_string(dir.join("Events").join("event-c.md")).unwrap();
        assert!(
            c.contains("timeline-after: event-a"),
            "C muss auf event-a zeigen, war: {c}"
        );
        // B selbst zeigt "nach event-c".
        let b = std::fs::read_to_string(&b_path).unwrap();
        assert!(b.contains("timeline-after: event-c"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Ein Fork wird aufgelöst, indem event-b sich hinter
    // die Szene einreiht, die bereits denselben Vorgänger (event-a)
    // beanspruchte. event-b "verlässt" seine Stelle dabei nicht wirklich --
    // event-c (sein echter Nachfolger) muss unangetastet bleiben, statt
    // auf event-a zurückzufallen.
    #[test]
    fn update_event_bei_einfuegung_laesst_alten_nachfolger_unangetastet() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_upd_einfuegung_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        create_event(&dir, "event-b", "beispielstory", "B", "", "event-a", "", None, "", "").unwrap();
        create_event(&dir, "event-c", "beispielstory", "C", "", "event-b", "", None, "", "").unwrap();

        // Fork absichtlich von Hand anlegen (nicht über create_scene, dessen
        // eigener Auto-Repoint diesen Fork erst gar nicht entstehen ließe) --
        // simuliert eine Szene, die schon vor diesem Fix so verlinkt wurde.
        std::fs::create_dir_all(dir.join("Scenes")).unwrap();
        std::fs::write(
            dir.join("Scenes").join("scene-1.md"),
            "---\ntype: scene\nid: scene-1\nstory: beispielstory\ntitle: S1\ntimeline-after: event-a\nimages: []\n---\n\n# S1\n",
        )
        .unwrap();

        // event-b: Vorgänger von event-a auf scene-1 umstellen (Fork auflösen).
        let b_path = dir.join("Events").join("event-b.md");
        update_event(&dir, &b_path, "B", "", "scene-1", "", None, "", "").unwrap();

        let b = std::fs::read_to_string(&b_path).unwrap();
        assert!(b.contains("timeline-after: scene-1"), "B muss auf scene-1 zeigen, war: {b}");

        // event-c (echter Nachfolger von B) darf NICHT umgehängt werden.
        let c = std::fs::read_to_string(dir.join("Events").join("event-c.md")).unwrap();
        assert!(
            c.contains("timeline-after: event-b"),
            "C muss weiterhin auf event-b zeigen (keine echte Verschiebung), war: {c}"
        );

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn update_event_ohne_positionswechsel_laesst_nachfolger_unangetastet() {
        // Regressionstest für den Bug aus dem Live-Report: A -> B -> C
        // (B nach A, C nach B). B umbenennen, OHNE `after` zu ändern (reines
        // Titel-Update) — C muss weiterhin auf B zeigen, nicht auf A
        // zurückfallen.
        let dir = std::env::temp_dir().join(format!("sweb_writer_upd_rename_only_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        create_event(&dir, "event-b", "beispielstory", "B", "", "", "", None, "", "").unwrap(); // haengt ans Ende -> nach A
        create_event(&dir, "event-c", "beispielstory", "C", "", "", "", None, "", "").unwrap(); // haengt ans Ende -> nach B

        // B umbenennen, `after` bleibt "event-a" (unverändert).
        let b_path = dir.join("Events").join("event-b.md");
        update_event(&dir, &b_path, "B umbenannt", "", "event-a", "", None, "", "").unwrap();

        // B selbst muss weiterhin auf event-a zeigen.
        let b = std::fs::read_to_string(&b_path).unwrap();
        assert!(b.contains("timeline-after: event-a"), "B muss weiter auf event-a zeigen, war: {b}");
        assert!(b.contains("title: B umbenannt"));

        // C darf NICHT auf event-a zurückfallen — muss weiter auf event-b zeigen.
        let c = std::fs::read_to_string(dir.join("Events").join("event-c.md")).unwrap();
        assert!(
            c.contains("timeline-after: event-b"),
            "C muss weiter auf event-b zeigen (nicht auf event-a zurückfallen), war: {c}"
        );

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn delete_event_hängt_nachfolger_auf_vorgänger_um() {
        // Kette: A -> B -> C. B löschen -> C zeigt auf A.
        let dir = std::env::temp_dir().join(format!("sweb_writer_del_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        create_event(&dir, "event-b", "beispielstory", "B", "", "", "", None, "", "").unwrap(); // nach A
        create_event(&dir, "event-c", "beispielstory", "C", "", "", "", None, "", "").unwrap(); // nach B

        delete_event(&dir, "event-b").unwrap();

        // B-Datei ist weg.
        assert!(!dir.join("Events").join("event-b.md").exists());
        // C zeigt jetzt auf A.
        let c = std::fs::read_to_string(dir.join("Events").join("event-c.md")).unwrap();
        assert!(c.contains("timeline-after: event-a"), "C muss auf event-a zeigen, war: {c}");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn delete_event_nicht_gefunden_gibt_err() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_del_miss_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let error = delete_event(&dir, "gibt-es-nicht").unwrap_err();
        assert_eq!(serde_json::to_value(error).unwrap(), serde_json::json!({
            "code": "entity_not_found",
            "id": "gibt-es-nicht",
        }));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn scene_event_auf_none_entfernt_event_zeile() {
        // Beweis-Test: Was passiert, wenn man `event` einer Scene auf None setzt
        // und über write_entity_to schreibt? Erwartung: die `event:`-Zeile
        // verschwindet sauber aus dem Frontmatter (kein `event: null`).
        let dir = std::env::temp_dir().join(format!("sweb_writer_event_none_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = dir.join("scene-104.md");
        let entity = Entity::Scene(crate::model::Scene {
            common: crate::model::Common {
                entity_type: "scene".into(),
                id: "scene-104".into(),
                title: "Treffen".into(),
                story: Some("beispielstory".into()),
                created: "".into(),
                status: "".into(),
                tags: Vec::new(),
            },
            focus: Some("tom".into()),
            characters: vec!["tom".into(), "felix".into()],
            location: Some("hafenbar".into()),
            chapter: Some("kap-1".into()),
            timeline_after: Some("scene-103".into()),
            event: None, // abgehängt
            images: vec![],
            date: "".into(),
            selected_version: None,
        });
        std::fs::write(&path, "vorläufig").unwrap();
        write_entity_to(&path, &entity, "## Body\ninhalt").unwrap();

        let content = std::fs::read_to_string(&path).unwrap();
        assert!(
            !content.contains("event:"),
            "event: None darf keine event:-Zeile hinterlassen, war:\n{content}"
        );

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn write_entity_schreibt_frontmatter_und_body() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_entity_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        // Einen Character anlegen (Frontmatter + Body).
        let path = dir.join("char-tom.md");
        let entity = Entity::Character(crate::model::Character {
            common: crate::model::Common {
                entity_type: "character".into(),
                id: "tom".into(),
                title: "Tom".into(),
                story: Some("beispielstory".into()),
                created: "".into(),
                status: "".into(),
                tags: Vec::new(),
            },
            role: Some("Reisender".into()),
            kind: Some("species".into()),
            aliases: vec![],
            images: vec![],
            relationships: vec![],
        });
        std::fs::write(&path, "vorläufig").unwrap();

        // Über write_entity_to schreiben (Frontmatter + Body).
        write_entity_to(&path, &entity, "## Physical Appearance\nblabla").unwrap();

        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("type: character"));
        assert!(content.contains("id: tom"));
        assert!(content.contains("title: Tom"));
        assert!(content.contains("role: Reisender"));
        assert!(content.contains("## Physical Appearance"));
        assert!(content.contains("blabla"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn write_entity_to_erhaelt_trailing_leerzeichen() {
        // Regression: ein Leerzeichen am Body-Ende (typischer Zwischenstand
        // beim Tippen, siehe Kommentar in write_entity_to) darf beim
        // Speichern nicht verschwinden.
        let dir = std::env::temp_dir().join(format!("sweb_writer_trailing_ws_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("char-tom.md");
        let entity = Entity::Character(crate::model::Character {
            common: crate::model::Common {
                entity_type: "character".into(),
                id: "tom".into(),
                title: "Tom".into(),
                story: Some("beispielstory".into()),
                created: "".into(),
                status: "".into(),
                tags: Vec::new(),
            },
            role: None,
            kind: None,
            aliases: vec![],
            images: vec![],
            relationships: vec![],
        });

        write_entity_to(&path, &entity, "Ein Satz endet mit einem Wort ").unwrap();

        // Führendes "\n" ist die eine saubere Leerzeile, die write_entity_to
        // immer nach dem `---` einfügt (siehe Kommentar dort) -- hier geht es
        // nur um das TRAILING Leerzeichen am Ende.
        let loaded = parser::load_entities(&dir);
        assert_eq!(loaded[0].body, "\nEin Satz endet mit einem Wort ");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn write_entity_to_entfernt_fuehrende_leerzeilen_ohne_akkumulation() {
        // Der Parser liefert den Body inkl. führender Leerzeilen nach dem
        // schließenden `---`. Ohne Trimmen der führenden Seite würde jeder
        // weitere Save-Roundtrip eine zusätzliche Leerzeile anhäufen.
        let dir = std::env::temp_dir().join(format!("sweb_writer_leading_ws_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("char-tom.md");
        let entity = Entity::Character(crate::model::Character {
            common: crate::model::Common {
                entity_type: "character".into(),
                id: "tom".into(),
                title: "Tom".into(),
                story: Some("beispielstory".into()),
                created: "".into(),
                status: "".into(),
                tags: Vec::new(),
            },
            role: None,
            kind: None,
            aliases: vec![],
            images: vec![],
            relationships: vec![],
        });

        write_entity_to(&path, &entity, "\n\n## Beats").unwrap();
        let first = parser::load_entities(&dir);
        assert_eq!(first[0].body, "\n## Beats");

        // Erneut mit dem geladenen Body speichern -- keine zusätzliche
        // Leerzeile darf hinzukommen.
        write_entity_to(&path, &entity, &first[0].body).unwrap();
        let second = parser::load_entities(&dir);
        assert_eq!(second[0].body, "\n## Beats");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn write_entity_roundtrip_parsebar() {
        // Nach write_entity_to muss load_entities die Datei wieder lesen können.
        let dir = std::env::temp_dir().join(format!("sweb_writer_roundtrip_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = dir.join("char-tom.md");
        let entity = Entity::Character(crate::model::Character {
            common: crate::model::Common {
                entity_type: "character".into(),
                id: "tom".into(),
                title: "Tom".into(),
                story: Some("beispielstory".into()),
                created: "".into(),
                status: "".into(),
                tags: Vec::new(),
            },
            role: Some("Reisender".into()),
            kind: Some("species".into()),
            aliases: vec![],
            images: vec![],
            relationships: vec![],
        });
        std::fs::write(&path, "vorläufig").unwrap();
        write_entity_to(&path, &entity, "## Body\ninhalt").unwrap();

        // Wieder einlesen und prüfen, dass die Entity + Body erhalten sind.
        let loaded = parser::load_entities(&dir);
        assert_eq!(loaded.len(), 1);
        match &loaded[0].entity {
            Entity::Character(c) => assert_eq!(c.common.id, "tom"),
            other => panic!("erwartete Character, bekam {other:?}"),
        }
        assert!(loaded[0].body.contains("## Body"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn document_write_roundtrip_behaelt_typ_und_body() {
        // Stufe 2: Ein Dokument (world-lore.md) muss nach write_entity_to beim
        // erneuten Laden weiterhin als Document erkannt werden und der Body
        // (der eigentliche Inhalt) muss erhalten bleiben.
        let dir = std::env::temp_dir().join(format!("sweb_writer_doc_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = dir.join("world-lore.md");
        std::fs::write(&path, "vorläufig").unwrap();

        let entity = Entity::Document(crate::model::Document {
            common: crate::model::Common {
                entity_type: "document".into(),
                id: "world-lore".into(),
                title: "Die Welt der Beispielstory".into(),
                story: Some("beispielstory".into()),
                created: "".into(),
                status: "".into(),
                tags: Vec::new(),
            },
        });

        // Über write_entity_to schreiben (Frontmatter + Body).
        write_entity_to(&path, &entity, "## Die Gäste\nDas Wetter bleibt gut.").unwrap();

        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("type: document"));
        assert!(content.contains("id: world-lore"));
        assert!(content.contains("title: Die Welt der Beispielstory"));
        assert!(content.contains("## Die Gäste"));

        // Roundtrip: neu laden -> weiterhin Document, Body erhalten.
        let loaded = parser::load_entities(&dir);
        assert_eq!(loaded.len(), 1);
        match &loaded[0].entity {
            Entity::Document(d) => assert_eq!(d.common.id, "world-lore"),
            other => panic!("erwartete Document, bekam {other:?}"),
        }
        assert!(loaded[0].body.contains("Das Wetter bleibt gut."));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_document_legt_datei_und_verknuepft_story() {
        // Stufe 3: create_document legt die Datei an UND hängt die ID an die
        // Story-Referenz (world-lore), damit Sweb das Dokument auf der
        // Startseite findet und anzeigt.
        let dir = std::env::temp_dir().join(format!("sweb_writer_create_doc_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        // Story anlegen (wie create_story es tut), damit die Verknüpfung greift.
        create_story(&dir, "Beispielstory").unwrap();

        // Dokument als World-Lore anlegen.
        let path = create_document(&dir, "beispielstory", "world-lore", "Die Welt der Beispielstory", "world-lore").unwrap()[0].clone();
        assert!(path.ends_with("world-lore.md"));

        // Datei-Inhalt: type: document, id, title.
        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("type: document"));
        assert!(content.contains("id: world-lore"));
        assert!(content.contains("title: Die Welt der Beispielstory"));

        // Story wurde verknüpft: world-lore enthält jetzt die Dokument-ID.
        let loaded = parser::load_entities(&dir);
        let story = loaded
            .iter()
            .find(|le| matches!(&le.entity, Entity::Story(_)))
            .expect("Story muss existieren");
        match &story.entity {
            Entity::Story(s) => assert!(s.world_lore.contains(&"world-lore".to_string())),
            other => panic!("erwartete Story, bekam {other:?}"),
        }

        // Das Dokument ist als Document-Entität ladbar.
        assert!(loaded.iter().any(|le| matches!(&le.entity, Entity::Document(d) if d.common.id == "world-lore")));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_document_glossary_bekommt_kategorie_ueberschriften_und_wird_verknuepft() {
        // Glossar-Rolle: vorbelegte Personen/Begriffe/Orte-Überschriften im
        // Body (reiner Text, keine Struktur, die der Code je auswertet), und
        // die Story-Verknüpfung landet in glossary statt world_lore.
        let dir = std::env::temp_dir().join(format!("sweb_writer_create_glossary_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_story(&dir, "Beispielstory").unwrap();
        let path = create_document(&dir, "beispielstory", "glossar", "Glossar", "glossary").unwrap()[0].clone();
        assert!(path.ends_with("glossar.md"));

        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("## Personen"));
        assert!(content.contains("## Begriffe"));
        assert!(content.contains("## Orte"));

        let loaded = parser::load_entities(&dir);
        let story = loaded
            .iter()
            .find(|le| matches!(&le.entity, Entity::Story(_)))
            .expect("Story muss existieren");
        match &story.entity {
            Entity::Story(s) => assert!(s.glossary.contains(&"glossar".to_string())),
            other => panic!("erwartete Story, bekam {other:?}"),
        }

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn metadata_batch_schreibt_alle_dateien() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_batch_ok_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_entity(&dir, "chapter", "kap-1", "beispielstory", "Kapitel 1").unwrap();
        write_entity_to(&dir.join("scene-1.md"), &Entity::Scene(Scene {
            common: Common { id: "scene-1".into(), entity_type: "scene".into(), title: "S1".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
            focus: None, characters: vec![], location: None, chapter: None,
            timeline_after: None, event: None, images: vec![], date: String::new(), selected_version: None,
        }), "").unwrap();
        write_entity_to(&dir.join("scene-2.md"), &Entity::Scene(Scene {
            common: Common { id: "scene-2".into(), entity_type: "scene".into(), title: "S2".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
            focus: None, characters: vec![], location: None, chapter: None,
            timeline_after: None, event: None, images: vec![], date: String::new(), selected_version: None,
        }), "").unwrap();

        let updates = vec![
            (
                Entity::Chapter(crate::model::Chapter {
                    common: Common { id: "kap-1".into(), entity_type: "chapter".into(), title: "Kapitel 1".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
                    order: vec!["scene-1".into(), "scene-2".into()],
                    after: None,
                    images: vec![],
                }),
                String::new(),
            ),
            (
                Entity::Scene(Scene {
                    common: Common { id: "scene-1".into(), entity_type: "scene".into(), title: "S1".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
                    focus: None, characters: vec![], location: None, chapter: Some("kap-1".into()),
                    timeline_after: None, event: None, images: vec![], date: String::new(), selected_version: None,
                }),
                String::new(),
            ),
            (
                Entity::Scene(Scene {
                    common: Common { id: "scene-2".into(), entity_type: "scene".into(), title: "S2".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
                    focus: None, characters: vec![], location: None, chapter: Some("kap-1".into()),
                    timeline_after: None, event: None, images: vec![], date: String::new(), selected_version: None,
                }),
                String::new(),
            ),
        ];

        write_entities_metadata_batch(&dir, &updates.into_iter().map(|(entity, _)| entity).collect::<Vec<_>>()).unwrap();

        let loaded = parser::load_entities(&dir);
        for id in ["scene-1", "scene-2"] {
            let s = loaded.iter().find(|le| le.entity.id() == id).unwrap();
            let Entity::Scene(sc) = &s.entity else { panic!("{id} ist keine Scene") };
            assert_eq!(sc.chapter, Some("kap-1".to_string()));
        }

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn metadata_batch_schreibt_nichts_wenn_eine_entitaet_fehlt() {
        // Eine der Zielentitäten existiert nicht -> die GESAMTE Charge muss
        // abgelehnt werden, BEVOR irgendetwas geschrieben wird (kein
        // Teilzustand: scene-1 darf nicht aktualisiert sein).
        let dir = std::env::temp_dir().join(format!("sweb_writer_batch_missing_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let scene = Scene {
            common: Common { id: "scene-1".into(), entity_type: "scene".into(), title: "Original".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
            focus: None, characters: vec![], location: None, chapter: None,
            timeline_after: None, event: None, images: vec![], date: String::new(), selected_version: None,
        };
        write_entity_to(&dir.join("scene-1.md"), &Entity::Scene(scene), "").unwrap();
        let original = std::fs::read_to_string(dir.join("scene-1.md")).unwrap();

        let updates = vec![
            (
                Entity::Scene(Scene {
                    common: Common { id: "scene-1".into(), entity_type: "scene".into(), title: "Geändert".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
                    focus: None, characters: vec![], location: None, chapter: None,
                    timeline_after: None, event: None, images: vec![], date: String::new(), selected_version: None,
                }),
                String::new(),
            ),
            (
                Entity::Scene(Scene {
                    common: Common { id: "gibt-es-nicht".into(), entity_type: "scene".into(), title: "X".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
                    focus: None, characters: vec![], location: None, chapter: None,
                    timeline_after: None, event: None, images: vec![], date: String::new(), selected_version: None,
                }),
                String::new(),
            ),
        ];

        let result = write_entities_metadata_batch(&dir, &updates.into_iter().map(|(entity, _)| entity).collect::<Vec<_>>());
        assert!(result.is_err());
        // scene-1 darf NICHT verändert worden sein (Pfad-Auflösung passiert
        // komplett vor dem ersten Schreibvorgang).
        assert_eq!(std::fs::read_to_string(dir.join("scene-1.md")).unwrap(), original);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn metadata_batch_rollt_bei_schreibfehler_mittendrin_zurueck() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!("sweb_writer_batch_rollback_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let make_scene = |id: &str, title: &str| Entity::Scene(Scene {
            common: Common { id: id.into(), entity_type: "scene".into(), title: title.into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
            focus: None, characters: vec![], location: None, chapter: None,
            timeline_after: None, event: None, images: vec![], date: String::new(), selected_version: None,
        });

        write_entity_to(&dir.join("scene-1.md"), &make_scene("scene-1", "Original 1"), "").unwrap();
        write_entity_to(&dir.join("scene-2.md"), &make_scene("scene-2", "Original 2"), "").unwrap();
        let original_1 = std::fs::read_to_string(dir.join("scene-1.md")).unwrap();
        let original_2 = std::fs::read_to_string(dir.join("scene-2.md")).unwrap();

        // scene-2 schreibgeschützt machen, damit der zweite Schreibvorgang in
        // der Charge fehlschlägt, NACHDEM der erste (scene-1) bereits
        // geschrieben wurde — das ist genau der Fall, den der Rollback abdeckt.
        let mut perms = std::fs::metadata(dir.join("scene-2.md")).unwrap().permissions();
        perms.set_mode(0o444);
        std::fs::set_permissions(dir.join("scene-2.md"), perms).unwrap();

        let updates = vec![
            (make_scene("scene-1", "Geändert 1"), String::new()),
            (make_scene("scene-2", "Geändert 2"), String::new()),
        ];
        let result = write_entities_metadata_batch(&dir, &updates.into_iter().map(|(entity, _)| entity).collect::<Vec<_>>());
        assert!(result.is_err(), "Schreiben auf eine schreibgeschützte Datei muss fehlschlagen");

        // Aufräumen: Schreibschutz zurücksetzen, bevor der Ordner gelöscht wird.
        let mut perms = std::fs::metadata(dir.join("scene-2.md")).unwrap().permissions();
        perms.set_mode(0o644);
        std::fs::set_permissions(dir.join("scene-2.md"), perms).unwrap();

        // scene-1 muss zurückgerollt sein (war bereits geschrieben, bevor
        // scene-2 fehlschlug) — beide Dateien müssen wieder ihren
        // Ursprungsinhalt haben, kein halb-synchronisierter Zustand.
        assert_eq!(std::fs::read_to_string(dir.join("scene-1.md")).unwrap(), original_1, "scene-1 muss zurückgerollt sein");
        assert_eq!(std::fs::read_to_string(dir.join("scene-2.md")).unwrap(), original_2);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_entity_schreibt_character_datei() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_ce_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = create_entity(&dir, "character", "felix", "beispielstory", "Felix").unwrap();
        assert!(path.ends_with("felix.md"));

        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("type: character"));
        assert!(content.contains("id: felix"));
        assert!(content.contains("title: Felix"));
        assert!(content.contains("images: []"));

        // Doppelt anlegen -> Fehler.
        let again = create_entity(&dir, "character", "felix", "beispielstory", "Felix");
        assert!(again.is_err());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_entity_schreibt_location_datei() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_loc_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = create_entity(&dir, "location", "hafenbar", "beispielstory", "Hafenbar").unwrap();
        assert!(path.ends_with("hafenbar.md"));

        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("type: location"));
        assert!(content.contains("id: hafenbar"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Neue Entitäten landen im kanonischen Unterordner ihres Typs (siehe
    // canonical_subfolder) — nicht mehr flach im Story-Root. Deckt alle
    // create_*-Funktionen ab, damit jeder Typ einzeln geprüft ist.
    #[test]
    fn neue_entitaeten_landen_im_kanonischen_unterordner() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_subfolders_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let scene = create_scene(&dir, "scene-1", "beispielstory", "S1", "", "", &[], "", "").unwrap()[0].clone();
        assert_eq!(scene.parent().unwrap().file_name().unwrap(), "Scenes");

        let character = create_entity(&dir, "character", "felix", "beispielstory", "Felix").unwrap();
        assert_eq!(character.parent().unwrap().file_name().unwrap(), "Characters");

        let location = create_entity(&dir, "location", "hafenbar", "beispielstory", "Hafenbar").unwrap();
        assert_eq!(location.parent().unwrap().file_name().unwrap(), "Locations");

        let chapter = create_entity(&dir, "chapter", "kap-1", "beispielstory", "Kapitel 1").unwrap();
        assert_eq!(chapter.parent().unwrap().file_name().unwrap(), "Chapters");

        let concept = create_entity(&dir, "concept", "testkonzept", "beispielstory", "Testkonzept").unwrap();
        assert_eq!(concept.parent().unwrap().file_name().unwrap(), "Concepts");

        let event = create_event(&dir, "e1", "beispielstory", "E1", "", "", "", None, "", "").unwrap()[0].clone();
        assert_eq!(event.parent().unwrap().file_name().unwrap(), "Events");

        let version = create_scene_version(&dir, "scene-1", "v1", "Erster Entwurf", "draft").unwrap()[0].clone();
        assert_eq!(version.parent().unwrap().file_name().unwrap(), "Versions");

        // Story und Document bleiben bewusst im Story-Root (Root-Singletons).
        let doc = create_document(&dir, "beispielstory", "world-lore", "World-Lore", "world-lore").unwrap()[0].clone();
        assert_eq!(doc.parent().unwrap(), dir);

        // Jede Datei muss danach weiterhin über den rekursiven Parser auffindbar
        // sein — die Unterordner dürfen load_entities nicht verstecken.
        let loaded = parser::load_entities(&dir);
        assert_eq!(loaded.len(), 8, "alle 8 angelegten Dateien müssen wiedergefunden werden");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Der Unterordner wird bei Bedarf angelegt (create_dir_all) — eine frische
    // Story ohne vorhandene Scenes/-etc.-Struktur darf beim ersten Anlegen
    // nicht fehlschlagen. Das ist der Kern des "nicht erzwungen, nur
    // Standardverhalten"-Anspruchs: kein Vorab-Setup nötig.
    #[test]
    fn kanonischer_unterordner_wird_bei_bedarf_angelegt() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_lazydir_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!dir.join("Scenes").exists(), "Vorbedingung: Scenes/ existiert noch nicht");

        create_scene(&dir, "scene-1", "beispielstory", "S1", "", "", &[], "", "").unwrap();
        assert!(dir.join("Scenes").is_dir());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Bereits bestehende, lose Dateien im Story-Root werden NICHT angefasst
    // oder migriert — nur neu angelegte Dateien folgen der Konvention. Das
    // ist bewusst so (siehe canonical_subfolder-Kommentar): keine
    // Reorganisation bestehender Stories, nur gutes Standardverhalten für
    // Neues.
    #[test]
    fn bestehende_lose_dateien_bleiben_unangetastet() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_loose_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        // Alte, lose Szene direkt im Root simulieren (wie eine Datei aus einer
        // Zeit vor dieser Änderung, oder manuell angelegt).
        let loose_path = dir.join("scene-old.md");
        std::fs::write(&loose_path, "---\ntype: scene\nid: scene-old\n---\n").unwrap();

        // Eine neue Szene anlegen — darf die alte Datei nicht anfassen oder verschieben.
        create_scene(&dir, "scene-new", "beispielstory", "Neu", "", "", &[], "", "").unwrap();

        assert!(loose_path.exists(), "lose Alt-Datei darf nicht verschoben/gelöscht werden");
        assert!(dir.join("Scenes").join("scene-new.md").exists());

        // Beide bleiben über den rekursiven Parser auffindbar, unabhängig vom Ort.
        let loaded = parser::load_entities(&dir);
        assert_eq!(loaded.len(), 2);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn delete_entity_loescht_datei() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_de_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        // Anlegen + Löschen.
        let path = create_entity(&dir, "character", "felix", "beispielstory", "Felix").unwrap();
        assert!(path.exists(), "Datei muss vor dem Löschen existieren");
        delete_entity(&dir, "felix").unwrap();
        assert!(!path.exists());

        // Nicht gefunden -> Fehler.
        let result = delete_entity(&dir, "gibt-es-nicht");
        assert!(result.is_err());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_scene_version_schreibt_datei_mit_beats_und_ausformulierung() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_csv_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = create_scene_version(&dir, "scene-104", "v2", "Zweiter Entwurf", "draft").unwrap()[0].clone();
        assert!(path.ends_with("scene-104_v2.md"));

        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("type: scene-version"));
        assert!(content.contains("id: v2"));
        assert!(content.contains("scene: scene-104"));
        assert!(content.contains("label: Zweiter Entwurf"));
        assert!(content.contains("status: draft"));
        // Beats + Ausformulierung atomar im Body.
        assert!(content.contains("## Beats"));
        assert!(content.contains("## Ausformulierung"));

        // Doppelt anlegen -> Fehler.
        let again = create_scene_version(&dir, "scene-104", "v2", "Zweiter Entwurf", "draft");
        assert!(again.is_err());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_scene_version_markiert_erste_version_als_selected() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_csv_sel_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_scene(&dir, "scene-1", "beispielstory", "Ankunft", "", "", &[], "", "").unwrap();
        create_scene_version(&dir, "scene-1", "v1", "", "draft").unwrap();

        let scene_content =
            std::fs::read_to_string(dir.join("Scenes").join("scene-1.md")).unwrap();
        assert!(scene_content.contains("selected-version: v1"));
        // Frontmatter bleibt gültig (schließendes --- weiterhin vorhanden, nicht
        // vor das öffnende verschoben).
        assert!(scene_content.starts_with("---\n"));

        // Zweite Version darf die bestehende Auswahl NICHT überschreiben.
        create_scene_version(&dir, "scene-1", "v2", "", "draft").unwrap();
        let scene_content =
            std::fs::read_to_string(dir.join("Scenes").join("scene-1.md")).unwrap();
        assert!(scene_content.contains("selected-version: v1"));
        assert!(!scene_content.contains("selected-version: v2"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn backfill_scene_selected_versions_repariert_nur_eindeutige_faelle() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_backfill_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        // Fall 1: genau eine Version, kein selected-version -> wird repariert.
        create_scene(&dir, "scene-1", "beispielstory", "Ankunft", "", "", &[], "", "").unwrap();
        create_scene_version(&dir, "scene-1", "v1", "", "draft").unwrap();
        // Danach künstlich zurücksetzen, um den Bestandsdaten-Fall (vor dem
        // Auto-Select-Fix) zu simulieren.
        let scene1_path = dir.join("Scenes").join("scene-1.md");
        let content = std::fs::read_to_string(&scene1_path).unwrap();
        std::fs::write(&scene1_path, content.replace("selected-version: v1\n", "")).unwrap();

        // Fall 2: zwei Versionen, keine ausgewählt -> bleibt unangetastet
        // (könnte eine bewusste Abwahl sein).
        create_scene(&dir, "scene-2", "beispielstory", "Flucht", "", "", &[], "", "").unwrap();
        create_scene_version(&dir, "scene-2", "v1", "", "draft").unwrap();
        create_scene_version(&dir, "scene-2", "v2", "", "draft").unwrap();
        let scene2_path = dir.join("Scenes").join("scene-2.md");
        let content = std::fs::read_to_string(&scene2_path).unwrap();
        std::fs::write(&scene2_path, content.replace("selected-version: v1\n", "")).unwrap();

        // Fall 3: eine Version, aber schon explizit ausgewählt -> unangetastet.
        create_scene(&dir, "scene-3", "beispielstory", "Kontakt", "", "", &[], "", "").unwrap();
        create_scene_version(&dir, "scene-3", "v1", "", "draft").unwrap();

        let fixed = backfill_scene_selected_versions(&dir).unwrap();
        assert_eq!(fixed, vec!["scene-1".to_string()]);

        assert!(std::fs::read_to_string(&scene1_path)
            .unwrap()
            .contains("selected-version: v1"));
        assert!(!std::fs::read_to_string(&scene2_path)
            .unwrap()
            .contains("selected-version:"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn delete_scene_version_loescht_datei() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_dsv_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = create_scene_version(&dir, "scene-104", "v2", "Zweiter Entwurf", "draft").unwrap()[0].clone();
        assert!(path.exists(), "Datei muss vor dem Löschen existieren");
        delete_scene_version(&dir, "scene-104", "v2").unwrap();
        assert!(!path.exists());

        // Nicht gefunden -> Fehler.
        let result = delete_scene_version(&dir, "scene-104", "v9");
        assert!(result.is_err());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Regression: ein Doppelpunkt im Titel (z.B. "Keller: Der Morgen
    // danach") bricht handgebautes Frontmatter, wenn der Wert roh statt via
    // yaml_scalar() eingesetzt wird ("title: Keller: Der nächste Tag"
    // ist kein gültiges YAML) -- load_entities überspringt eine so kaputte
    // Datei danach still (siehe parser.rs), ohne dass das Schreiben selbst
    // einen Fehler meldet. Deckt scene/chapter/event ab, da alle drei über
    // denselben rohen fm.push_str-Aufbau liefen (siehe yaml_scalar-
    // Kommentar oben in dieser Datei).
    #[test]
    fn create_scene_mit_doppelpunkt_im_titel_bleibt_auffindbar() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_colon_scene_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_scene(&dir, "scene-1", "beispielstory", "Keller: Der nächste Tag", "", "", &[], "", "").unwrap();

        let found = crate::parser::load_entities(&dir)
            .into_iter()
            .any(|le| le.entity.id() == "scene-1");
        assert!(found, "Szene mit Doppelpunkt im Titel wurde beim Laden nicht gefunden (kaputtes YAML?)");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_chapter_mit_doppelpunkt_im_titel_bleibt_auffindbar() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_colon_chapter_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_chapter(&dir, "kap-1", "beispielstory", "Akt 1: Ankunft", "").unwrap();

        let found = crate::parser::load_entities(&dir)
            .into_iter()
            .any(|le| le.entity.id() == "kap-1");
        assert!(found, "Kapitel mit Doppelpunkt im Titel wurde beim Laden nicht gefunden (kaputtes YAML?)");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_event_mit_doppelpunkt_in_titel_und_beschreibung_bleibt_auffindbar() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_colon_event_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(
            &dir,
            "e1",
            "beispielstory",
            "Marktfest: Die Falle schnappt zu",
            "Ort: Hafenbar, Zeit: kurz nach Mitternacht",
            "",
            "",
            None,
            "",
            "",
        )
        .unwrap();

        let found = crate::parser::load_entities(&dir)
            .into_iter()
            .any(|le| le.entity.id() == "e1");
        assert!(found, "Event mit Doppelpunkt in Titel/Beschreibung wurde beim Laden nicht gefunden (kaputtes YAML?)");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn rename_story(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sweb_rename_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        // Die Szene liegt absichtlich in der Story-Wurzel (wie "Hofalltag").
        std::fs::write(dir.join("scene-alt.md"), "---\ntype: scene\nid: scene-alt\ntitle: Alter Titel\nchapter: k1\nmein-feld: bleibt\nselected-version: V1\n---\n\n# Alter Titel\n").unwrap();
        std::fs::write(dir.join("scene-alt_V1.md"), "---\ntype: scene-version\nid: V1\nscene: scene-alt\n---\n\n# Version V1 — Alter Titel\n\n## Beats\n\n## Ausformulierung\n\nText mit scene-alt im Fließtext.\n").unwrap();
        std::fs::write(dir.join("scene-danach.md"), "---\ntype: scene\nid: scene-danach\ntitle: Danach\ntimeline-after: scene-alt\n---\n").unwrap();
        std::fs::write(dir.join("event-x.md"), "---\ntype: event\nid: x\ntitle: X\ntimeline-after: scene-alt\n---\n").unwrap();
        std::fs::write(dir.join("k1.md"), "---\ntype: chapter\nid: k1\ntitle: K1\norder:\n- scene-davor\n- scene-alt\n---\nKapitelnotiz\n").unwrap();
        dir
    }

    #[test]
    fn rename_scene_aendert_titel_id_dateien_und_verweise() {
        let dir = rename_story("full");
        rename_scene(&dir, "scene-alt", "scene-neu", "Neuer Titel").unwrap();

        assert!(!dir.join("scene-alt.md").exists());
        assert!(!dir.join("scene-alt_V1.md").exists());
        let scene = std::fs::read_to_string(dir.join("Scenes/scene-neu.md")).unwrap();
        assert!(scene.contains("id: scene-neu") && scene.contains("title: Neuer Titel"));
        assert!(scene.contains("mein-feld: bleibt") && scene.contains("chapter: k1") && scene.contains("selected-version: V1"));
        assert!(scene.ends_with("\n# Neuer Titel\n"));
        let version = std::fs::read_to_string(dir.join("Versions/scene-neu_V1.md")).unwrap();
        assert!(version.contains("scene: scene-neu"));
        assert!(version.contains("# Version V1 — Neuer Titel"));
        // Freitext bleibt unangetastet.
        assert!(version.contains("Text mit scene-alt im Fließtext."));

        assert!(std::fs::read_to_string(dir.join("scene-danach.md")).unwrap().contains("timeline-after: scene-neu"));
        assert!(std::fs::read_to_string(dir.join("event-x.md")).unwrap().contains("timeline-after: scene-neu"));
        let chapter = std::fs::read_to_string(dir.join("k1.md")).unwrap();
        assert!(chapter.contains("- scene-davor\n- scene-neu"));
        assert!(chapter.ends_with("Kapitelnotiz\n"));

        let loaded = parser::load_entities(&dir);
        assert!(loaded.iter().all(|le| le.entity.id() != "scene-alt"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rename_scene_mit_gleicher_id_aendert_nur_den_titel() {
        let dir = rename_story("same");
        let version_path = dir.join("scene-alt_V1.md");
        let frontmatter = "---\r\ntype: scene-version\r\nid: 'V1'\r\nscene: scene-alt # Verweis\r\nlabels: [a, b]\r\n---\r\n";
        let prose = "\r\n## Ausformulierung\r\n\r\nText bleibt stehen.\r\n";
        std::fs::write(
            &version_path,
            format!("{frontmatter}\r\n# Version V1 — Alter Titel\r\n{prose}"),
        ).unwrap();

        let custom_path = dir.join("scene-alt_V2.md");
        let custom = "---\ntype: scene-version\nid: V2\nscene: 'scene-alt' # eigener Entwurf\n---\n\n# Eigene Überschrift\n\n# Version V2 — Alter Titel\n";
        std::fs::write(&custom_path, custom).unwrap();

        let touched = rename_scene(&dir, "scene-alt", "scene-alt", "Nur Titel").unwrap();
        assert_eq!(touched, vec![dir.join("scene-alt.md"), version_path.clone()]);
        let scene = std::fs::read_to_string(dir.join("scene-alt.md")).unwrap();
        assert!(scene.contains("title: Nur Titel") && scene.ends_with("# Nur Titel\n"));
        assert_eq!(
            std::fs::read_to_string(version_path).unwrap(),
            format!("{frontmatter}\r\n# Version V1 — Nur Titel\r\n{prose}"),
        );
        assert_eq!(std::fs::read_to_string(custom_path).unwrap(), custom);
        assert!(std::fs::read_to_string(dir.join("scene-danach.md")).unwrap().contains("timeline-after: scene-alt"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rename_scene_verweigert_vergebene_id_und_aendert_nichts() {
        let dir = rename_story("taken");
        assert!(matches!(
            rename_scene(&dir, "scene-alt", "scene-danach", "Danach"),
            Err(WriteError::EntityIdTaken { id }) if id == "scene-danach"
        ));
        assert!(matches!(
            rename_scene(&dir, "scene-alt", "scene-neu", "  "),
            Err(WriteError::EmptySceneTitle)
        ));
        assert!(dir.join("scene-alt.md").exists() && dir.join("scene-alt_V1.md").exists());
        assert!(!dir.join("Scenes").exists());
        assert!(std::fs::read_to_string(dir.join("k1.md")).unwrap().contains("- scene-alt"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rename_scene_laesst_fremde_ueberschrift_stehen() {
        let dir = rename_story("heading");
        std::fs::write(dir.join("scene-alt_V1.md"), "---\ntype: scene-version\nid: V1\nscene: scene-alt\n---\n\n# Version V1 — Ganz anders\n\n## Beats\n\n## Ausformulierung\n").unwrap();
        rename_scene(&dir, "scene-alt", "scene-neu", "Neuer Titel").unwrap();
        assert!(std::fs::read_to_string(dir.join("Versions/scene-neu_V1.md")).unwrap().contains("# Version V1 — Ganz anders"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn split_story(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sweb_split_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("scene-gross.md"), "---\ntype: scene\nid: scene-gross\ntitle: Groß\nfocus: mia\ncharacters:\n- mia\n- ben\ntags:\n- Focus Issue\nchapter: k1\nevent: ev\ndate: '2024-05-04'\nselected-version: V1\n---\n\n# Groß\n").unwrap();
        std::fs::write(dir.join("scene-gross_V1.md"), "---\ntype: scene-version\nid: V1\nscene: scene-gross\nlabel: Erste\n---\n\n# Version V1 — Groß\n\n## Beats\n\n1. Ankunft\n2. Garage\n\n## Ausformulierung\n\nTeil eins.\n\n--- \n\nTeil zwei.\n\n---\n\nTeil drei.\n\n## Rejected Part\n\nWeg damit.\n\n---\n\nAuch weg.\n\n## Notizen\n\nNur hier.\n").unwrap();
        std::fs::write(dir.join("scene-danach.md"), "---\ntype: scene\nid: scene-danach\ntitle: Danach\ntimeline-after: scene-gross\n---\n").unwrap();
        std::fs::write(dir.join("k1.md"), "---\ntype: chapter\nid: k1\ntitle: K1\norder:\n- scene-gross\n- scene-danach\n---\n").unwrap();
        dir
    }

    fn split_revision(dir: &Path) -> String {
        let bytes = std::fs::read(dir.join("scene-gross_V1.md")).unwrap();
        crate::revision::content_revision(&bytes)
    }

    #[test]
    fn split_scene_verweigert_verschobene_trennlinie_aus_alter_revision() {
        let dir = split_story("stale-marker");
        let version_path = dir.join("scene-gross_V1.md");
        let original = std::fs::read_to_string(&version_path).unwrap()
            .replace("Teil drei.\n", "Teil drei.\n\n---\n\nTeil vier.\n");
        std::fs::write(&version_path, &original).unwrap();
        let selected_revision = split_revision(&dir);

        // Die erste Linie fällt weg. Index 1 ist weiterhin gültig, zeigt aber vor Teil vier.
        let edited = original.replacen("--- \n\n", "", 1);
        std::fs::write(&version_path, &edited).unwrap();
        let chapter_path = dir.join("k1.md");
        let chapter_before = std::fs::read(&chapter_path).unwrap();

        assert!(matches!(
            split_scene(&dir, "scene-gross", "V1", 1, &selected_revision, "scene-neu", "Neu", ""),
            Err(WriteError::FileChanged { path }) if path == version_path.display().to_string()
        ));
        assert_eq!(std::fs::read_to_string(version_path).unwrap(), edited);
        assert_eq!(std::fs::read(chapter_path).unwrap(), chapter_before);
        assert!(!dir.join("Scenes").exists());
        assert!(!dir.join("Versions").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn split_scene_teilt_an_der_trennlinie_und_haengt_die_neue_szene_danach_ein() {
        let dir = split_story("full");
        split_scene(&dir, "scene-gross", "V1", 0, &split_revision(&dir), "scene-garage", "Die Garage", "ben").unwrap();

        let original = std::fs::read_to_string(dir.join("scene-gross_V1.md")).unwrap();
        assert!(original.contains("Teil eins.\n\n## Rejected Part\n\nWeg damit.\n\n---\n\nAuch weg.\n\n## Notizen\n\nNur hier.\n"), "{original}");
        assert!(!original.contains("Teil zwei."));

        let version = std::fs::read_to_string(dir.join("Versions/scene-garage_V1.md")).unwrap();
        assert!(version.contains("scene: scene-garage") && version.contains("label: Erste"));
        assert!(version.contains("## Beats\n\n1. Ankunft\n2. Garage\n\n## Ausformulierung\n\nTeil zwei.\n\n---\n\nTeil drei.\n"), "{version}");
        assert!(!version.contains("Weg damit") && !version.contains("Nur hier") && !version.contains("Notizen"));

        let scene = std::fs::read_to_string(dir.join("Scenes/scene-garage.md")).unwrap();
        assert!(scene.contains("id: scene-garage") && scene.contains("title: Die Garage") && scene.contains("focus: ben"));
        assert!(scene.contains("- Focus Issue") && scene.contains("- mia") && scene.contains("chapter: k1") && scene.contains("event: ev"));
        assert!(scene.contains("timeline-after: scene-gross") && scene.contains("selected-version: V1"));
        assert!(!scene.contains("date:"));

        assert!(std::fs::read_to_string(dir.join("scene-danach.md")).unwrap().contains("timeline-after: scene-garage"));
        assert!(std::fs::read_to_string(dir.join("k1.md")).unwrap().contains("- scene-gross\n- scene-garage\n- scene-danach"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn split_scene_nimmt_notizen_vor_der_ausformulierung_nicht_als_beats_mit() {
        let dir = split_story("early-notes");
        let version_path = dir.join("scene-gross_V1.md");
        let original = std::fs::read_to_string(&version_path).unwrap()
            .replace("## Ausformulierung", "## Notizen (Ablauf)\n\nBleibt hier.\n\n## Ausformulierung");
        std::fs::write(&version_path, original).unwrap();
        split_scene(&dir, "scene-gross", "V1", 0, &split_revision(&dir), "scene-garage", "Die Garage", "").unwrap();

        assert!(std::fs::read_to_string(&version_path).unwrap().contains("Bleibt hier."));
        let version = std::fs::read_to_string(dir.join("Versions/scene-garage_V1.md")).unwrap();
        assert!(version.contains("## Beats\n\n1. Ankunft\n2. Garage\n\n## Ausformulierung"), "{version}");
        assert!(!version.contains("Bleibt hier."));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn split_scene_an_der_zweiten_trennlinie_ignoriert_linien_nach_einer_ueberschrift() {
        let dir = split_story("second");
        split_scene(&dir, "scene-gross", "V1", 1, &split_revision(&dir), "scene-drei", "Drei", "").unwrap();
        let original = std::fs::read_to_string(dir.join("scene-gross_V1.md")).unwrap();
        assert!(original.contains("Teil eins.\n\n--- \n\nTeil zwei.\n\n## Rejected Part"));
        let scene = std::fs::read_to_string(dir.join("Scenes/scene-drei.md")).unwrap();
        assert!(scene.contains("focus: mia"));
        // Die Linie im "Rejected Part" ist keine Szenengrenze.
        assert!(split_scene(&dir, "scene-gross", "V1", 1, &split_revision(&dir), "scene-vier", "Vier", "").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn split_scene_verweigert_leere_teile_und_vergebene_ids_ohne_etwas_zu_aendern() {
        let dir = split_story("refuse");
        std::fs::write(dir.join("scene-gross_V1.md"), "---\ntype: scene-version\nid: V1\nscene: scene-gross\n---\n\n## Beats\n\n## Ausformulierung\n\n---\n\nNur danach.\n").unwrap();
        let before = std::fs::read_to_string(dir.join("scene-gross_V1.md")).unwrap();
        assert!(matches!(
            split_scene(&dir, "scene-gross", "V1", 0, &split_revision(&dir), "scene-x", "X", ""),
            Err(WriteError::SplitTextBeforeMissing)
        ));
        assert!(matches!(
            split_scene(&dir, "scene-gross", "V1", 1, &split_revision(&dir), "scene-x", "X", ""),
            Err(WriteError::SplitMarkerMissing)
        ));
        assert!(split_scene(&dir, "scene-gross", "V1", 0, &split_revision(&dir), "scene-danach", "X", "").is_err());
        assert_eq!(std::fs::read_to_string(dir.join("scene-gross_V1.md")).unwrap(), before);
        assert!(!dir.join("Scenes").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn delete_scene_loescht_datei_und_versionen() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_dels_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let scene_path = create_scene(&dir, "scene-104", "beispielstory", "Treffen", "", "", &[], "", "").unwrap()[0].clone();
        let version_path = create_scene_version(&dir, "scene-104", "v1", "Erster Entwurf", "draft").unwrap()[0].clone();

        delete_scene(&dir, "scene-104").unwrap();

        assert!(!scene_path.exists());
        assert!(!version_path.exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Die Dateien der Nachbarn tragen eigenen Text: Löschen ändert dort nur das
    // betroffene Feld, samt Zeilenenden, Leerzeilen am Ende und Kommentaren.
    #[test]
    fn loeschen_laesst_texte_anderer_dateien_bytegleich() {
        let dir = safety_dir("delete_keeps_text");
        let text = "\r\n# Markt\r\n\r\nText mit Leerzeilen am Ende.\r\n\r\n\r\n";
        std::fs::write(dir.join("hafen.md"), "---\ntype: scene\nid: hafen\ntimeline-after: start\n---\n").unwrap();
        std::fs::write(dir.join("markt.md"), format!("---\r\ntype: scene\r\nid: markt\r\n# bleibt\r\nmood: hell\r\nchapter: kap\r\ntimeline-after: hafen\r\n---\r\n{text}")).unwrap();
        std::fs::write(dir.join("kap.md"), "---\ntype: chapter\nid: kap\norder: [hafen, markt]\n---\n\nNotiz\n\n\n").unwrap();

        delete_scene(&dir, "hafen").unwrap();
        let markt = std::fs::read_to_string(dir.join("markt.md")).unwrap();
        assert_eq!(markt, format!("---\r\ntype: scene\r\nid: markt\r\n# bleibt\r\nmood: hell\r\nchapter: kap\r\ntimeline-after: start\r\n---\r\n{text}"));
        let kap = std::fs::read_to_string(dir.join("kap.md")).unwrap();
        assert!(kap.ends_with("---\n\nNotiz\n\n\n") && !kap.contains("hafen"), "{kap}");

        delete_entity(&dir, "kap").unwrap();
        let markt = std::fs::read_to_string(dir.join("markt.md")).unwrap();
        assert_eq!(markt, format!("---\r\ntype: scene\r\nid: markt\r\n# bleibt\r\nmood: hell\r\ntimeline-after: start\r\n---\r\n{text}"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn delete_scene_bereinigt_chapter_order() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_delscene_chap_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_scene(&dir, "scene-1", "beispielstory", "Szene 1", "", "", &[], "", "").unwrap();
        create_scene(&dir, "scene-2", "beispielstory", "Szene 2", "", "", &[], "", "").unwrap();
        create_entity(&dir, "chapter", "kap-1", "beispielstory", "Kapitel 1").unwrap();
        write_entity_to(
            &dir.join("chap-kap-1.md"),
            &Entity::Chapter(crate::model::Chapter {
                common: Common { id: "kap-1".into(), entity_type: "chapter".into(), title: "Kapitel 1".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
                order: vec!["scene-1".into(), "scene-2".into()],
                after: None,
                images: vec![],
            }),
            "",
        ).unwrap();

        delete_scene(&dir, "scene-1").unwrap();

        let loaded = parser::load_entities(&dir);
        let chapter = loaded.iter().find(|le| le.entity.id() == "kap-1").unwrap();
        let Entity::Chapter(ch) = &chapter.entity else { panic!("kap-1 ist kein Chapter") };
        assert_eq!(ch.order, vec!["scene-2".to_string()], "scene-1 muss aus order entfernt sein");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn delete_scene_haengt_nachfolger_auf_vorgaenger_um() {
        // Kette: scene-1 <- scene-2 <- scene-3 (jeweils timeline-after).
        // scene-2 löschen -> scene-3 muss auf scene-1 zeigen.
        let dir = std::env::temp_dir().join(format!("sweb_writer_delscene_chain_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        write_entity_to(&dir.join("scene-1.md"), &Entity::Scene(Scene {
            common: Common { id: "scene-1".into(), entity_type: "scene".into(), title: "S1".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
            focus: None, characters: vec![], location: None, chapter: None,
            timeline_after: None, event: None, images: vec![], date: String::new(), selected_version: None,
        }), "").unwrap();
        write_entity_to(&dir.join("scene-2.md"), &Entity::Scene(Scene {
            common: Common { id: "scene-2".into(), entity_type: "scene".into(), title: "S2".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
            focus: None, characters: vec![], location: None, chapter: None,
            timeline_after: Some("scene-1".into()), event: None, images: vec![], date: String::new(), selected_version: None,
        }), "").unwrap();
        write_entity_to(&dir.join("scene-3.md"), &Entity::Scene(Scene {
            common: Common { id: "scene-3".into(), entity_type: "scene".into(), title: "S3".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
            focus: None, characters: vec![], location: None, chapter: None,
            timeline_after: Some("scene-2".into()), event: None, images: vec![], date: String::new(), selected_version: None,
        }), "").unwrap();

        delete_scene(&dir, "scene-2").unwrap();

        let loaded = parser::load_entities(&dir);
        let s3 = loaded.iter().find(|le| le.entity.id() == "scene-3").unwrap();
        let Entity::Scene(s3) = &s3.entity else { panic!("scene-3 ist keine Scene") };
        assert_eq!(s3.timeline_after, Some("scene-1".to_string()), "scene-3 muss auf scene-1 umgehaengt sein");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn delete_chapter_bereinigt_szenen_referenzen() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_delchap_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        // Eine Scene mit chapter + eine ohne.
        let scene_with = Entity::Scene(Scene {
            common: Common { id: "scene-1".into(), entity_type: "scene".into(), title: "Szene 1".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
            focus: None, characters: vec![], location: None,
            chapter: Some("kap-1".into()),
            timeline_after: None, event: None,
            images: vec![], date: String::new(), selected_version: None,
        });
        let scene_plain = Entity::Scene(Scene {
            common: Common { id: "scene-2".into(), entity_type: "scene".into(), title: "Szene 2".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
            focus: None, characters: vec![], location: None,
            chapter: None, timeline_after: None, event: None,
            images: vec![], date: String::new(), selected_version: None,
        });
        write_entity_to(&dir.join("scene-1.md"), &scene_with, "").unwrap();
        write_entity_to(&dir.join("scene-2.md"), &scene_plain, "").unwrap();

        // Chapter anlegen und löschen.
        create_entity(&dir, "chapter", "kap-1", "beispielstory", "Kapitel 1").unwrap();
        delete_entity(&dir, "kap-1").unwrap();

        // scene-1 muss chapter bereinigt haben (None); scene-2 unverändert.
        let loaded = parser::load_entities(&dir);
        let s1 = loaded.iter().find(|le| le.entity.id() == "scene-1").unwrap();
        let Entity::Scene(sc1) = &s1.entity else { panic!("scene-1 ist keine Scene") };
        assert_eq!(sc1.chapter, None, "chapter-Referenz muss entfernt werden");
        let s2 = loaded.iter().find(|le| le.entity.id() == "scene-2").unwrap();
        let Entity::Scene(sc2) = &s2.entity else { panic!("scene-2 ist keine Scene") };
        assert_eq!(sc2.chapter, None);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_story_erzeugt_story_datei() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_cst_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = create_story(&dir, "Meine neue Story").unwrap();
        assert!(path.ends_with("meine-neue-story.md"));

        // Inhalt muss eine Story-Entity sein (frontmatter parsebar).
        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("type: story"));
        assert!(content.contains("id: meine-neue-story"));
        assert!(content.contains("title: Meine neue Story"));

        // Doppelt anlegen -> Fehler.
        let again = create_story(&dir, "Meine neue Story");
        assert!(again.is_err());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_story_setzt_gueltiges_heutiges_datum() {
        // Beweis-Test: `created` darf kein hartkodiertes Datum mehr sein,
        // sondern muss dem echten `today_iso()`-Ergebnis entsprechen.
        let dir = std::env::temp_dir().join(format!("sweb_writer_cst_date_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = create_story(&dir, "Datums-Test").unwrap();
        let content = std::fs::read_to_string(&path).unwrap();
        let created = content
            .lines()
            .find_map(|l| l.strip_prefix("created: "))
            .expect("created-Feld muss vorhanden sein");

        assert_eq!(created, today_iso());
        assert_eq!(created.len(), 10, "erwartet YYYY-MM-DD, war: {created}");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn civil_from_days_kennt_bekannte_daten() {
        // 1970-01-01 = Tag 0 (Unix-Epoche).
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        // 2024 ist ein Schaltjahr — 2024-02-29 muss gültig auf 2024-03-01 folgen.
        // Tag-Nummer für 2024-02-29 laut Referenzimplementierung: 19782.
        assert_eq!(civil_from_days(19782), (2024, 2, 29));
        assert_eq!(civil_from_days(19783), (2024, 3, 1));
    }

    #[test]
    fn slugify_macht_menschenlesbaren_slug() {
        assert_eq!(slugify("Meine neue Story"), "meine-neue-story");
        assert_eq!(slugify("  Neue  Geschichte (Dual)  "), "neue-geschichte-dual");
        assert_eq!(slugify("Tom & Felix — Konflikt"), "tom-felix-konflikt");
        assert_eq!(slugify(""), "");
    }

    // #2: create_scene mit after-Parameter schreibt timeline-after und repointet
    // den bisherigen Scene-Nachfolger automatisch (analog zu create_event).
    #[test]
    fn create_scene_mit_after_repointet_nachfolger() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_scenerepoint_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        // Event A anlegen.
        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        // Szene 1 nach Event A.
        create_scene(&dir, "scene-1", "beispielstory", "S1", "", "", &[], "event-a", "").unwrap();
        // Szene 2 nach Szene 1.
        create_scene(&dir, "scene-2", "beispielstory", "S2", "", "", &[], "scene-1", "").unwrap();

        // Szene 1 zeigt auf event-a.
        let s1 = std::fs::read_to_string(dir.join("Scenes").join("scene-1.md")).unwrap();
        assert!(s1.contains("timeline-after: event-a"), "Szene 1 muss auf event-a zeigen");

        // Szene 2 zeigt auf scene-1.
        let s2 = std::fs::read_to_string(dir.join("Scenes").join("scene-2.md")).unwrap();
        assert!(s2.contains("timeline-after: scene-1"), "Szene 2 muss auf scene-1 zeigen");

        // Jetzt Szene 3 nach Event A einschieben — Szene 1 muss auf scene-3
        // umgehängt werden, Szene 3 auf event-a.
        create_scene(&dir, "scene-3", "beispielstory", "S3", "", "", &[], "event-a", "").unwrap();

        let s3 = std::fs::read_to_string(dir.join("Scenes").join("scene-3.md")).unwrap();
        assert!(s3.contains("timeline-after: event-a"), "Szene 3 muss auf event-a zeigen");

        let s1_new = std::fs::read_to_string(dir.join("Scenes").join("scene-1.md")).unwrap();
        assert!(s1_new.contains("timeline-after: scene-3"), "Szene 1 muss nach Auto-Repoint auf scene-3 zeigen (nicht mehr auf event-a)");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Kette event-a -> event-b. Eine neue, eventlose
    // Szene wird "nach event-a" eingefügt -- vor dem Fix fand
    // find_scene_successor keinen Event-Nachfolger, event-b behielt sein
    // altes timeline-after, und beide (Szene + event-b) beanspruchten
    // denselben Vorgänger. Jetzt muss event-b auf die neue Szene umgehängt
    // werden.
    #[test]
    fn create_scene_haengt_bisherigen_event_nachfolger_um() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_scene_verdraengt_event_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        create_event(&dir, "event-b", "beispielstory", "B", "", "event-a", "", None, "", "").unwrap();

        // Eventlose Szene zwischen A und B einschieben.
        create_scene(&dir, "scene-1", "beispielstory", "S1", "", "", &[], "event-a", "").unwrap();

        let scene1 = std::fs::read_to_string(dir.join("Scenes").join("scene-1.md")).unwrap();
        assert!(scene1.contains("timeline-after: event-a"), "Szene muss auf event-a zeigen, war: {scene1}");

        let event_b = std::fs::read_to_string(dir.join("Events").join("event-b.md")).unwrap();
        assert!(
            event_b.contains("timeline-after: scene-1"),
            "event-b muss nach Auto-Repoint auf die neue Szene zeigen (nicht mehr auf event-a), war: {event_b}"
        );

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Spiegelbild des vorigen Tests: Kette event-a -> scene-1 (eventlos). Ein
    // neues Event wird "nach event-a" eingefügt -- vor dem Fix fand
    // find_successor keinen Scene-Nachfolger, scene-1 behielt ihr altes
    // timeline-after, beide beanspruchten denselben Vorgänger.
    #[test]
    fn create_event_haengt_bisherigen_scene_nachfolger_um() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_event_verdraengt_scene_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        create_scene(&dir, "scene-1", "beispielstory", "S1", "", "", &[], "event-a", "").unwrap();

        create_event(&dir, "event-b", "beispielstory", "B", "", "event-a", "", None, "", "").unwrap();

        let event_b = std::fs::read_to_string(dir.join("Events").join("event-b.md")).unwrap();
        assert!(event_b.contains("timeline-after: event-a"), "event-b muss auf event-a zeigen, war: {event_b}");

        let scene1 = std::fs::read_to_string(dir.join("Scenes").join("scene-1.md")).unwrap();
        assert!(
            scene1.contains("timeline-after: event-b"),
            "Szene muss nach Auto-Repoint auf das neue Event zeigen (nicht mehr auf event-a), war: {scene1}"
        );

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // delete_scene: ein Event kann ebenso gut Nachfolger einer gelöschten
    // Szene sein wie eine andere Szene -- muss beim Löschen auf den
    // Vorgänger der Szene umgehängt werden, statt mit einer toten Referenz
    // zurückzubleiben.
    #[test]
    fn delete_scene_haengt_event_nachfolger_um() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_delete_scene_event_nachfolger_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        create_scene(&dir, "scene-1", "beispielstory", "S1", "", "", &[], "event-a", "").unwrap();
        create_event(&dir, "event-b", "beispielstory", "B", "", "scene-1", "", None, "", "").unwrap();

        delete_scene(&dir, "scene-1").unwrap();

        let event_b = std::fs::read_to_string(dir.join("Events").join("event-b.md")).unwrap();
        assert!(
            event_b.contains("timeline-after: event-a"),
            "event-b muss nach dem Löschen der Szene auf deren Vorgänger (event-a) umgehängt werden, war: {event_b}"
        );

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // repoint_scene_timeline beim Umhängen einer bestehenden Szene:
    // Kette event-a → scene-1 → scene-2; Szene 1 wird auf "Anfang" umgehängt
    // (timeline-after leer). Szene 2 muss dann auf event-a zeigen.
    #[test]
    fn repoint_scene_beim_umhaengen_auf_anfang() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_repointhome_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        create_scene(&dir, "scene-1", "beispielstory", "S1", "", "", &[], "event-a", "").unwrap();
        create_scene(&dir, "scene-2", "beispielstory", "S2", "", "", &[], "scene-1", "").unwrap();

        // Szene 1 auf Anfang umhängen (timeline-after wird geleert).
        repoint_scene_timeline(&dir, "scene-1", "event-a", "").unwrap();

        // Szene 2 muss jetzt auf event-a zeigen (alter Vorgänger von Szene 1).
        let s2 = std::fs::read_to_string(dir.join("Scenes").join("scene-2.md")).unwrap();
        assert!(s2.contains("timeline-after: event-a"), "Szene 2 muss nach Repoint auf event-a zeigen");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // repoint_scene_timeline beim Umhängen auf eine andere Position:
    // Kette event-a → scene-1 → scene-2 → scene-3; Szene 2 wird nach event-a
    // umgehängt. Szene 1 muss auf event-a zeigen, Szene 3 auf scene-1.
    #[test]
    fn repoint_scene_beim_umhaengen_mitten_in_kette() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_repointmid_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        create_scene(&dir, "scene-1", "beispielstory", "S1", "", "", &[], "event-a", "").unwrap();
        create_scene(&dir, "scene-2", "beispielstory", "S2", "", "", &[], "scene-1", "").unwrap();
        create_scene(&dir, "scene-3", "beispielstory", "S3", "", "", &[], "scene-2", "").unwrap();

        // Szene 2 nach event-a umhängen (war nach scene-1, jetzt nach event-a).
        // Kette war: event-a → scene-1 → scene-2 → scene-3
        // Wird:     event-a → scene-2 → scene-1 → scene-3
        //           (scene-3 zeigt weiterhin auf scene-2? Nein — Szene 2 wird
        //            herausgenommen: scene-3 zeigt auf scene-1. Dann scene-2
        //            nach event-a eingefügt: scene-1 zeigt auf scene-2.)
        // Warte — der Nachfolger von scene-1 war scene-2. Wenn scene-2 heraus-
        // genommen wird, zeigt scene-3 (Nachfolger von scene-2) auf scene-1
        // (alter Vorgänger von scene-2). Dann wird scene-2 nach event-a ein-
        // gefügt: der Nachfolger von event-a war scene-1, der jetzt auf scene-2
        // zeigt. Endergebnis: event-a → scene-2 → scene-1 → scene-3.
        repoint_scene_timeline(&dir, "scene-2", "scene-1", "event-a").unwrap();

        // scene-1 muss auf scene-2 zeigen (neuer Nachfolger von event-a).
        let s1 = std::fs::read_to_string(dir.join("Scenes").join("scene-1.md")).unwrap();
        assert!(s1.contains("timeline-after: scene-2"), "Szene 1 muss auf scene-2 zeigen");

        // scene-3 muss auf scene-1 zeigen (alter Vorgänger von scene-2).
        let s3 = std::fs::read_to_string(dir.join("Scenes").join("scene-3.md")).unwrap();
        assert!(s3.contains("timeline-after: scene-1"), "Szene 3 muss auf scene-1 zeigen");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Scene-Spiegel von update_event_bei_einfuegung_laesst_alten_nachfolger_
    // unangetastet: ein Fork wird aufgelöst, indem scene-1 sich hinter das
    // Event einreiht, das bereits denselben Vorgänger (event-a) beanspruchte.
    // scene-2 (scene-1s echter Nachfolger) muss unangetastet bleiben.
    #[test]
    fn repoint_scene_bei_einfuegung_laesst_alten_nachfolger_unangetastet() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_repoint_einfuegung_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        create_scene(&dir, "scene-1", "beispielstory", "S1", "", "", &[], "event-a", "").unwrap();
        create_scene(&dir, "scene-2", "beispielstory", "S2", "", "", &[], "scene-1", "").unwrap();

        // Fork absichtlich von Hand anlegen: event-b beansprucht denselben
        // Vorgänger (event-a) wie scene-1, ohne über create_event's Auto-
        // Repoint zu laufen (das würde scene-1 hier gleich verdrängen).
        std::fs::write(
            dir.join("Events").join("event-b.md"),
            "---\ntype: event\nid: event-b\nstory: beispielstory\ntitle: B\ntimeline-after: event-a\nimages: []\n---\n\n# Event: B\n",
        )
        .unwrap();

        // scene-1: Vorgänger von event-a auf event-b umstellen (Fork auflösen).
        // repoint_scene_timeline schreibt nur die Nachbarn um -- scene-1s
        // eigener neuer Wert wäre Aufgabe des Aufrufers (update_entity),
        // hier interessiert nur die Nachbar-Seite dieses Fixes.
        repoint_scene_timeline(&dir, "scene-1", "event-a", "event-b").unwrap();

        // scene-2 (echter Nachfolger von scene-1) darf NICHT umgehängt werden.
        let s2 = std::fs::read_to_string(dir.join("Scenes").join("scene-2.md")).unwrap();
        assert!(
            s2.contains("timeline-after: scene-1"),
            "scene-2 muss weiterhin auf scene-1 zeigen (keine echte Verschiebung), war: {s2}"
        );

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_chapter_mit_after_repointet_nachfolger() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_chapchain_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        // Kapitel 1 (Ketten-Anfang), Kapitel 2 nach Kapitel 1.
        create_chapter(&dir, "chap-1", "beispielstory", "Kapitel 1", "").unwrap();
        create_chapter(&dir, "chap-2", "beispielstory", "Kapitel 2", "chap-1").unwrap();

        // Jetzt Kapitel 3 nach Kapitel 1 einschieben — Kapitel 2 muss auf
        // chap-3 umgehängt werden, Kapitel 3 auf chap-1.
        create_chapter(&dir, "chap-3", "beispielstory", "Kapitel 3", "chap-1").unwrap();

        let c2 = std::fs::read_to_string(dir.join("Chapters").join("chap-2.md")).unwrap();
        assert!(c2.contains("after: chap-3"), "Kapitel 2 muss auf chap-3 zeigen");
        let c3 = std::fs::read_to_string(dir.join("Chapters").join("chap-3.md")).unwrap();
        assert!(c3.contains("after: chap-1"), "Kapitel 3 muss auf chap-1 zeigen");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn set_timeline_after_fuegt_fehlendes_feld_vor_dem_schliessenden_delimiter_ein() {
        // Regression: `set_timeline_after` muss das Feld vor das SCHLIESSENDE
        // `---` einfügen, nicht vor das öffnende (sonst landet das Feld
        // außerhalb des Frontmatters und die Datei wird kaputt).
        let dir = std::env::temp_dir().join(format!("sweb_writer_sta_ins_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        // Szene ohne `after` anlegen -> kein timeline-after-Feld im Frontmatter.
        let path = create_scene(&dir, "scene-1", "beispielstory", "Ankunft", "", "", &[], "", "").unwrap()[0].clone();
        let before = std::fs::read_to_string(&path).unwrap();
        assert!(!before.contains("timeline-after"));

        set_timeline_after(&path, "scene-0").unwrap();

        let after = std::fs::read_to_string(&path).unwrap();
        assert!(after.starts_with("---\n"), "Frontmatter muss weiterhin mit --- beginnen, war: {after}");
        assert!(after.contains("timeline-after: scene-0"));

        let loaded = parser::load_entities(&dir);
        let scene = loaded
            .iter()
            .find_map(|le| match &le.entity {
                Entity::Scene(s) if s.common.id == "scene-1" => Some(s),
                _ => None,
            })
            .expect("scene-1 muss weiterhin parsbar sein");
        assert_eq!(scene.timeline_after.as_deref(), Some("scene-0"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn set_chapter_after_fuegt_fehlendes_feld_vor_dem_schliessenden_delimiter_ein() {
        // Regression: analog zu set_timeline_after -- das Feld darf nicht vor
        // das öffnende `---` rutschen.
        let dir = std::env::temp_dir().join(format!("sweb_writer_sca_ins_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        // Kapitel ohne `after` anlegen -> kein after-Feld im Frontmatter.
        let path = create_chapter(&dir, "chap-1", "beispielstory", "Kapitel 1", "").unwrap()[0].clone();
        let before = std::fs::read_to_string(&path).unwrap();
        assert!(!before.contains("\nafter:"));

        set_chapter_after(&path, "chap-0").unwrap();

        let after = std::fs::read_to_string(&path).unwrap();
        assert!(after.starts_with("---\n"), "Frontmatter muss weiterhin mit --- beginnen, war: {after}");
        assert!(after.contains("after: chap-0"));

        let loaded = parser::load_entities(&dir);
        let chapter = loaded
            .iter()
            .find_map(|le| match &le.entity {
                Entity::Chapter(c) if c.common.id == "chap-1" => Some(c),
                _ => None,
            })
            .expect("chap-1 muss weiterhin parsbar sein");
        assert_eq!(chapter.after.as_deref(), Some("chap-0"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn repoint_chapter_beim_umhaengen() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_chaprepoint_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_chapter(&dir, "chap-1", "beispielstory", "Kapitel 1", "").unwrap();
        create_chapter(&dir, "chap-2", "beispielstory", "Kapitel 2", "chap-1").unwrap();
        create_chapter(&dir, "chap-3", "beispielstory", "Kapitel 3", "chap-2").unwrap();

        // chap-2 nach chap-1 umhängen (war nach chap-1, bleibt) — kein Effekt.
        repoint_chapter_timeline(&dir, "chap-2", "chap-1", "chap-1").unwrap();
        let c2 = std::fs::read_to_string(dir.join("Chapters").join("chap-2.md")).unwrap();
        assert!(c2.contains("after: chap-1"));

        // chap-2 auf Anfang umhängen (after wird geleert). repoint_chapter_timeline
        // ändert nur die Nachbarn; das Leeren von chap-2's eigenem after macht
        // update_entity danach. Hier prüfen wir die Nachbar-Umhängung:
        // chap-3 muss auf chap-1 zeigen (alter Vorgänger von chap-2).
        repoint_chapter_timeline(&dir, "chap-2", "chap-1", "").unwrap();
        let c3 = std::fs::read_to_string(dir.join("Chapters").join("chap-3.md")).unwrap();
        assert!(c3.contains("after: chap-1"), "Kapitel 3 muss auf chap-1 zeigen");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    // ============ Berührte Dateipfade (Cache-Patch) ============
    // Die oben getesteten Funktionen geben jetzt alle berührten Dateipfade
    // zurück, damit der Tauri-Layer den Entity-Cache präzise patchen kann
    // (siehe cache.rs::EntityCache::patch_path), statt ihn nach jeder Mutation
    // komplett zu verwerfen. Diese Tests prüfen GENAU diese Liste -- eine
    // fehlende oder falsche Pfadangabe hier würde den Cache still veralten
    // lassen (ein Read sähe die geänderte Datei nie, ohne dass irgendein
    // Fehler auftritt), ohne dass die Tests oben (die nur den Datei-INHALT
    // prüfen) das je bemerken würden.

    #[test]
    fn create_event_gibt_neue_datei_und_umgehaengten_nachfolger_zurueck() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_touched_ce_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let a = create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        assert_eq!(a.len(), 1, "keine Vorgänger -> kein Nachfolger umgehängt");

        let b_path = dir.join("Events").join("event-b.md");
        let b = create_event(&dir, "event-b", "beispielstory", "B", "", "", "", None, "", "").unwrap();
        assert_eq!(b, vec![b_path]);

        // C dazwischen (nach A) -- B (bisheriger Nachfolger von A) wird umgehängt.
        let c_path = dir.join("Events").join("event-c.md");
        let touched = create_event(&dir, "event-c", "beispielstory", "C", "", "event-a", "", None, "", "").unwrap();
        assert_eq!(touched.len(), 2, "neue Datei + umgehängter Nachfolger (B)");
        assert_eq!(touched[0], c_path);
        assert!(touched[1].ends_with("event-b.md"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn delete_event_gibt_geloeschte_datei_und_umgehaengten_nachfolger_zurueck() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_touched_de_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_event(&dir, "event-a", "beispielstory", "A", "", "", "", None, "", "").unwrap();
        let b_path = create_event(&dir, "event-b", "beispielstory", "B", "", "", "", None, "", "").unwrap()[0].clone(); // nach A
        create_event(&dir, "event-c", "beispielstory", "C", "", "", "", None, "", "").unwrap(); // nach B

        let touched = delete_event(&dir, "event-b").unwrap();
        assert_eq!(touched[0], b_path, "Index 0 muss die gelöschte Datei sein");
        assert!(touched[1].ends_with("event-c.md"), "Index 1 muss der umgehängte Nachfolger (C) sein");
        assert_eq!(touched.len(), 2);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn repoint_scene_timeline_gibt_nur_die_nachbarn_zurueck_nicht_die_szene_selbst() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_touched_rst_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        create_scene(&dir, "scene-a", "beispielstory", "A", "", "", &[], "", "").unwrap();
        let b_path = create_scene(&dir, "scene-b", "beispielstory", "B", "", "", &[], "scene-a", "").unwrap()[0].clone();
        create_scene(&dir, "scene-c", "beispielstory", "C", "", "", &[], "scene-b", "").unwrap();

        // scene-c von "nach scene-b" auf "nach scene-a" umhängen: scene-b
        // (alter Nachfolger von scene-c) bleibt unberührt (repositioned
        // betrifft nur scene-c selbst, das der Aufrufer separat schreibt) --
        // hier geht es um den NEUEN Nachfolger-Check: niemand zeigt aktuell
        // auf scene-a außer scene-b selbst, also kein Nachbar betroffen.
        let touched = repoint_scene_timeline(&dir, "scene-c", "scene-b", "scene-a").unwrap();
        // Alter Nachfolger von scene-c (niemand zeigt auf scene-c) -> nichts.
        // Neuer Nachfolger von scene-a ist scene-b selbst -> "nicht auf sich
        // selbst umhängen"-Guard greift nicht (scene-b != scene-c) -> scene-b
        // wird umgehängt.
        assert_eq!(touched, vec![b_path]);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn delete_scene_gibt_szene_versionen_und_bereinigte_referenzen_zurueck() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_touched_ds_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let chapter_path = create_chapter(&dir, "chap-1", "beispielstory", "Kapitel 1", "").unwrap()[0].clone();
        let scene_path = create_scene(&dir, "scene-1", "beispielstory", "S1", "", "", &[], "", "").unwrap()[0].clone();
        let version_path = create_scene_version(&dir, "scene-1", "v1", "Entwurf", "draft").unwrap()[0].clone();

        // scene-1 manuell ins Kapitel einsortieren (order), damit die
        // Referenz-Bereinigung beim Löschen etwas zu tun hat.
        let mut chapter_content = std::fs::read_to_string(&chapter_path).unwrap();
        chapter_content = chapter_content.replacen("order: []", "order: [scene-1]", 1);
        std::fs::write(&chapter_path, chapter_content).unwrap();

        let touched = delete_scene(&dir, "scene-1").unwrap();
        assert!(touched.contains(&scene_path), "gelöschte Szene muss in der Liste sein");
        assert!(touched.contains(&version_path), "gelöschte Version muss in der Liste sein");
        assert!(touched.contains(&chapter_path), "bereinigtes Kapitel muss in der Liste sein");
        assert_eq!(touched.len(), 3);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_document_gibt_dokument_und_aktualisierte_story_zurueck() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_touched_cd_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let story_path = create_story(&dir, "Beispielstory").unwrap();
        let touched = create_document(&dir, "beispielstory", "world-lore", "World-Lore", "world-lore").unwrap();
        assert_eq!(touched.len(), 2);
        assert!(touched[0].ends_with("world-lore.md"));
        assert_eq!(touched[1], story_path);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_document_ohne_passende_story_gibt_nur_das_dokument_zurueck() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_touched_cd_nostory_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        // Keine Story mit dieser id vorhanden -> keine zweite berührte Datei.
        let touched = create_document(&dir, "gibt-es-nicht", "world-lore", "World-Lore", "world-lore").unwrap();
        assert_eq!(touched.len(), 1);
        assert!(touched[0].ends_with("world-lore.md"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn metadata_batch_gibt_alle_geschriebenen_pfade_zurueck() {
        let dir = std::env::temp_dir().join(format!("sweb_writer_touched_batch_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let tom_path = create_entity(&dir, "character", "tom", "beispielstory", "Tom").unwrap();
        let felix_path = create_entity(&dir, "character", "felix", "beispielstory", "Felix").unwrap();

        let tom = Entity::Character(crate::model::Character {
            common: Common { entity_type: "character".into(), id: "tom".into(), title: "Tom".into(), story: None, created: "".into(), status: "".into() , tags: Vec::new()},
            role: None, kind: None, aliases: vec![], images: vec![], relationships: vec![],
        });
        let felix = Entity::Character(crate::model::Character {
            common: Common { entity_type: "character".into(), id: "felix".into(), title: "Felix".into(), story: None, created: "".into(), status: "".into() , tags: Vec::new()},
            role: None, kind: None, aliases: vec![], images: vec![], relationships: vec![],
        });

        let touched = write_entities_metadata_batch(&dir, &[tom, felix]).unwrap();
        assert_eq!(touched, vec![tom_path, felix_path]);

        std::fs::remove_dir_all(&dir).unwrap();
    }
    fn safety_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sweb-safety-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap(); dir
    }

    #[test]
    fn custom_frontmatter_survives_and_cleared_schema_fields_stay_cleared() {
        let dir = safety_dir("metadata"); let path = dir.join("scene.md");
        std::fs::write(&path, "---\ntype: scene\nid: scene\nevent: old-event\nselected-version: v1\ncustom-notes: {tags: [one, two], published: false}\ncustom-number: 42\n---\nOriginal\n").unwrap();
        let mut entity = parser::load_one(&path).unwrap().entity;
        let Entity::Scene(scene) = &mut entity else { panic!() };
        scene.event = None; scene.selected_version = None;
        write_entity_to(&path, &entity, "New text ").unwrap();
        let content = std::fs::read_to_string(&path).unwrap();
        let value: serde_yaml::Value = serde_yaml::from_str(&parser::extract_frontmatter(&content).unwrap()).unwrap();
        assert_eq!(value["custom-notes"]["tags"][1].as_str(), Some("two"));
        assert_eq!(value["custom-notes"]["published"].as_bool(), Some(false));
        assert_eq!(value["custom-number"].as_u64(), Some(42));
        assert!(value.get("event").is_none()); assert!(value.get("selected-version").is_none());
        assert!(content.ends_with("New text \n"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn duplicate_ordinary_ids_are_rejected_before_save_or_delete() {
        let dir = safety_dir("identity");
        let character = create_entity(&dir, "character", "same", "", "Character").unwrap();
        assert!(create_chapter(&dir, "same", "", "Chapter", "").is_err());
        let duplicate = dir.join("external.md");
        std::fs::write(&duplicate, "---\ntype: chapter\nid: same\n---\nChapter\n").unwrap();
        let original = std::fs::read(&character).unwrap(); let other = std::fs::read(&duplicate).unwrap();
        let entity = parser::load_one(&character).unwrap().entity;
        assert!(write_entity(&dir, &entity, "overwrite").is_err());
        assert!(delete_entity(&dir, "same").is_err());
        assert_eq!(std::fs::read(&character).unwrap(), original);
        assert_eq!(std::fs::read(&duplicate).unwrap(), other);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn type_mismatch_and_direct_identity_change_do_not_overwrite() {
        let dir = safety_dir("type");
        let path = create_entity(&dir, "character", "same", "", "Character").unwrap();
        let original = std::fs::read(&path).unwrap();
        let wrong = parser::parse_entity("type: chapter\nid: same\n").unwrap();
        assert!(write_entity(&dir, &wrong, "overwrite").is_err());
        assert!(write_entity_to(&path, &wrong, "overwrite").is_err());
        assert_eq!(std::fs::read(&path).unwrap(), original);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn scoped_version_batch_uses_actual_paths_and_ignores_ordinary_id_collision() {
        let dir = safety_dir("versions");
        let ordinary = create_entity(&dir, "character", "v1", "", "Character").unwrap();
        let original = std::fs::read(&ordinary).unwrap();
        let a = create_scene_version(&dir, "scene-a", "v1", "A", "draft").unwrap()[0].clone();
        let b = create_scene_version(&dir, "scene-b", "v1", "B", "draft").unwrap()[0].clone();
        let renamed = dir.join("unusual-name.md"); std::fs::rename(&a, &renamed).unwrap();
        let a_entity = parser::load_one(&renamed).unwrap().entity;
        let b_entity = parser::load_one(&b).unwrap().entity;
        let relabel = |entity: &Entity, label: &str| {
            let mut entity = entity.clone();
            let Entity::SceneVersion(version) = &mut entity else { panic!() };
            version.label = label.into();
            entity
        };
        write_entities_metadata_batch(&dir, &[relabel(&a_entity, "A relabeled"), relabel(&b_entity, "B relabeled")]).unwrap();
        assert!(std::fs::read_to_string(&renamed).unwrap().contains("A relabeled"));
        assert!(std::fs::read_to_string(&b).unwrap().contains("B relabeled"));
        assert_eq!(std::fs::read(&ordinary).unwrap(), original);
        assert!(create_scene_version(&dir, "scene-a", "v1", "Again", "").is_err());
        std::fs::copy(&renamed, dir.join("duplicate.md")).unwrap();
        assert!(write_scene_version(&dir, &a_entity, "overwrite").is_err());
        assert!(delete_scene_version(&dir, "scene-a", "v1").is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn batch_rejects_duplicate_targets_before_writing() {
        let dir = safety_dir("batch");
        let path = create_entity(&dir, "character", "one", "", "One").unwrap();
        let entity = parser::load_one(&path).unwrap().entity;
        let original = std::fs::read(&path).unwrap();
        assert!(write_entities_metadata_batch(&dir, &[entity.clone(), entity]).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), original);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unsafe_ids_cannot_escape_story_root() {
        let dir = safety_dir("ids");
        assert!(create_entity(&dir, "character", "../escape", "", "Escape").is_err());
        assert!(create_scene_version(&dir, "../escape", "v1", "", "").is_err());
        assert!(create_entity(&dir, "made-up-type", "valid", "", "Name").is_err());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn event_form_preserves_custom_fields_created_and_images() {
        let dir = safety_dir("event-metadata");
        let path = create_event(&dir, "event", "story", "Title", "", "", "", None, "", "").unwrap()[0].clone();
        std::fs::write(&path, "---\ntype: event\nid: event\ncreated: 2026-01-01\nimages: [cover]\ncustom: {timeline-after: untouched}\n---\nBody\n---\ntimeline-after: body text\n").unwrap();
        update_event(&dir, &path, "New", "", "", "", None, "", "").unwrap();
        set_timeline_after(&path, "predecessor").unwrap();
        let content = std::fs::read_to_string(&path).unwrap();
        let yaml: serde_yaml::Value = serde_yaml::from_str(&parser::extract_frontmatter(&content).unwrap()).unwrap();
        assert_eq!(yaml["custom"]["timeline-after"].as_str(), Some("untouched"));
        assert_eq!(yaml["images"][0].as_str(), Some("cover"));
        assert_eq!(yaml["created"].as_str(), Some("2026-01-01"));
        assert!(content.ends_with("Body\n---\ntimeline-after: body text\n"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn relationship_custom_fields_survive_and_known_optional_fields_can_be_cleared() {
        let dir = safety_dir("relationship"); let path = dir.join("character.md");
        std::fs::write(&path, "---\ntype: character\nid: character\nrelationships:\n  - target: friend\n    label: Friend\n    reverse_label: Former\n    custom-strength: 3\n---\n").unwrap();
        let mut entity = parser::load_one(&path).unwrap().entity;
        let Entity::Character(character) = &mut entity else { panic!() };
        character.relationships[0].reverse_label = None;
        write_entity_to(&path, &entity, "").unwrap();
        let content = std::fs::read_to_string(path).unwrap();
        let yaml: serde_yaml::Value = serde_yaml::from_str(&parser::extract_frontmatter(&content).unwrap()).unwrap();
        assert_eq!(yaml["relationships"][0]["custom-strength"].as_u64(), Some(3));
        assert!(yaml["relationships"][0].get("reverse_label").is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_based_save_keeps_fields_changed_elsewhere() {
        let dir = safety_dir("based-merge"); let path = dir.join("tom.md");
        std::fs::write(&path, "---\ntype: character\nid: tom\ntitle: Tom\nrole: Reisender\n---\nBody\n").unwrap();
        let base = parser::load_one(&path).unwrap().entity;
        // Someone else changes the role after the UI read the file.
        std::fs::write(&path, "---\ntype: character\nid: tom\ntitle: Tom\nrole: Kapitän\n---\nNeuer Text\n").unwrap();
        let Entity::Character(mut mine) = base.clone() else { panic!() };
        mine.kind = Some("species".into());
        write_metadata_update_to(&path, &Entity::Character(mine), Some(&base)).unwrap();
        let saved = std::fs::read_to_string(&path).unwrap();
        assert!(saved.contains("role: Kapitän") && saved.contains("kind: species") && saved.ends_with("---\nNeuer Text\n"), "{saved}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_based_save_refuses_a_field_changed_differently() {
        let dir = safety_dir("based-conflict"); let path = dir.join("tom.md");
        let before = "---\ntype: character\nid: tom\ntitle: Tom\nrole: Reisender\n---\n";
        std::fs::write(&path, before).unwrap();
        let base = parser::load_one(&path).unwrap().entity;
        let theirs = "---\ntype: character\nid: tom\ntitle: Tom\nrole: Kapitän\n---\n";
        std::fs::write(&path, theirs).unwrap();
        let Entity::Character(mut mine) = base.clone() else { panic!() };
        mine.role = Some("Händler".into());
        let error = write_metadata_update_to(&path, &Entity::Character(mine.clone()), Some(&base)).unwrap_err();
        assert!(matches!(&error, WriteError::FieldsChanged { fields, .. } if fields == &vec!["role".to_string()]), "{error:?}");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), theirs);
        // The same change on both sides is no conflict.
        mine.role = Some("Kapitän".into());
        write_metadata_update_to(&path, &Entity::Character(mine), Some(&base)).unwrap();
        assert!(check_metadata_update(&path, &base, &base).is_ok());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_based_batch_writes_nothing_on_a_conflict() {
        let dir = safety_dir("based-batch"); let a = dir.join("a.md"); let b = dir.join("b.md");
        std::fs::write(&a, "---\ntype: character\nid: a\ntitle: A\n---\n").unwrap();
        std::fs::write(&b, "---\ntype: character\nid: b\ntitle: B\n---\n").unwrap();
        let (base_a, base_b) = (parser::load_one(&a).unwrap().entity, parser::load_one(&b).unwrap().entity);
        std::fs::write(&b, "---\ntype: character\nid: b\ntitle: B extern\n---\n").unwrap();
        let rename = |base: &Entity, title: &str| { let Entity::Character(mut c) = base.clone() else { panic!() }; c.common.title = title.into(); Entity::Character(c) };
        let updates = [
            MetadataUpdate { entity: rename(&base_a, "A2"), base: Some(base_a.clone()) },
            MetadataUpdate { entity: rename(&base_b, "B2"), base: Some(base_b.clone()) },
        ];
        assert!(matches!(write_metadata_updates(&dir, &updates), Err(WriteError::FieldsChanged { .. })));
        assert_eq!(std::fs::read_to_string(&a).unwrap(), "---\ntype: character\nid: a\ntitle: A\n---\n");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn metadata_saves_change_only_the_changed_lines() {
        let dir = safety_dir("minimal-metadata"); let path = dir.join("tom.md");
        let before = "---\ntype: character\nid: tom\ntitle: \"Tom\"   # shown in lists\n# Obsidian notes\nrank: 1.10\naliases: [t, tommy]\nimages: []\nrelationships: []\n---\nBody\n";
        std::fs::write(&path, before).unwrap();
        let mut entity = parser::load_one(&path).unwrap().entity;
        let Entity::Character(c) = &mut entity else { panic!() };
        c.role = Some("Reisender".into());
        write_entity_metadata_to(&path, &entity).unwrap();
        let after = std::fs::read_to_string(&path).unwrap();
        // Every line of the old block is still there, in its place; only new fields follow.
        let old_block = &before[..before.find("---\nBody").unwrap()];
        assert!(after.starts_with(old_block), "{after}");
        assert!(after.contains("\nrole: Reisender\n") && after.ends_with("---\nBody\n"), "{after}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn form(title: &str, category: &str) -> EventFields {
        EventFields { title: title.into(), importance: Some(3), category: category.into(), ..Default::default() }
    }

    #[test]
    fn a_based_event_save_keeps_fields_changed_elsewhere() {
        let dir = safety_dir("based-event"); let path = dir.join("fest.md");
        std::fs::write(&path, "---\ntype: event\nid: fest\ntitle: Fest\ncategory: Feier\n---\n").unwrap();
        // The form opened with this state; meanwhile the category changed elsewhere.
        std::fs::write(&path, "---\ntype: event\nid: fest\ntitle: Fest\ncategory: Politik\n---\n").unwrap();
        update_event_fields(&dir, &path, &form("Großes Fest", "Feier"), Some(&form("Fest", "Feier"))).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "---\ntype: event\nid: fest\ntitle: Großes Fest\ncategory: Politik\n---\n");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_based_event_save_refuses_a_field_changed_differently() {
        let dir = safety_dir("based-event-conflict"); let path = dir.join("fest.md");
        let theirs = "---\ntype: event\nid: fest\ntitle: Fest am Hafen\n---\n";
        std::fs::write(&path, theirs).unwrap();
        let error = update_event_fields(&dir, &path, &form("Großes Fest", ""), Some(&form("Fest", ""))).unwrap_err();
        assert!(matches!(&error, WriteError::FieldsChanged { fields, .. } if fields == &vec!["title".to_string()]), "{error:?}");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), theirs);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn event_updates_keep_crlf_and_untouched_fields() {
        let dir = safety_dir("minimal-event"); let path = dir.join("fest.md");
        std::fs::write(&path, "---\r\ntype: event\r\nid: fest\r\ntitle: Fest\r\n# planned\r\nimportance: 3\r\ncategory: Feier\r\nmood: 'heiter'\r\n---\r\nText\r\n").unwrap();
        update_event(&dir, &path, "Großes Fest", "", "", "", Some(3), "Feier", "").unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            "---\r\ntype: event\r\nid: fest\r\ntitle: Großes Fest\r\n# planned\r\nimportance: 3\r\ncategory: Feier\r\nmood: 'heiter'\r\n---\r\nText\r\n"
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn metadata_writes_keep_the_exact_text_on_disk() {
        let dir = safety_dir("metadata-text"); let a = dir.join("a.md"); let b = dir.join("b.md");
        std::fs::write(&a, "---\ntype: character\nid: a\ntitle: A\n---\r\n\r\n  newer text on disk  \r\n\r\n").unwrap();
        std::fs::write(&b, "---\ntype: character\nid: b\ntitle: B\n---\nb text").unwrap();
        let rename = |path: &Path, title: &str| {
            let mut entity = parser::load_one(path).unwrap().entity;
            let Entity::Character(c) = &mut entity else { panic!() };
            c.common.title = title.into();
            entity
        };
        write_entity_metadata_to(&a, &rename(&a, "A2")).unwrap();
        let saved = std::fs::read_to_string(&a).unwrap();
        // The closing delimiter keeps its own line ending as well.
        assert!(saved.contains("title: A2") && saved.ends_with("\n---\r\n\r\n  newer text on disk  \r\n\r\n"));
        write_entities_metadata_batch(&dir, &[rename(&a, "A3"), rename(&b, "B2")]).unwrap();
        assert!(std::fs::read_to_string(&a).unwrap().ends_with("\r\n  newer text on disk  \r\n\r\n"));
        let saved = std::fs::read_to_string(&b).unwrap();
        assert!(saved.contains("title: B2") && saved.ends_with("---\nb text"));
        // No closing delimiter: there is no text boundary to preserve, so nothing is written.
        let open = "---\ntype: character\nid: a\ntitle: A\n";
        let entity = rename(&a, "A4");
        std::fs::write(&a, open).unwrap();
        assert!(write_entity_metadata_to(&a, &entity).is_err());
        assert_eq!(std::fs::read_to_string(&a).unwrap(), open);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn tags_are_read_tolerantly_written_and_removed_with_the_last_one() {
        let dir = safety_dir("tags"); let path = dir.join("scene.md");
        let read_tags = |content: &str| {
            std::fs::write(&path, content).unwrap();
            let Entity::Scene(scene) = parser::load_one(&path).unwrap().entity else { panic!() };
            scene.common.tags
        };
        // Obsidian-style lists, a single string and an empty value all load.
        assert_eq!(read_tags("---\ntype: scene\nid: s\ntags: [Fokus, '#Zeit', '']\n---\n"), vec!["Fokus", "Zeit"]);
        assert_eq!(read_tags("---\ntype: scene\nid: s\ntags: Fokus\n---\n"), vec!["Fokus"]);
        assert!(read_tags("---\ntype: scene\nid: s\ntags:\n---\n").is_empty());

        // A file without tags gets no tags key from an unrelated save.
        std::fs::write(&path, "---\ntype: scene\nid: s\ntitle: S\nmood: dark\n---\ntext").unwrap();
        let mut entity = parser::load_one(&path).unwrap().entity;
        write_entity_metadata_to(&path, &entity).unwrap();
        assert!(!std::fs::read_to_string(&path).unwrap().contains("tags"));

        let Entity::Scene(scene) = &mut entity else { panic!() };
        scene.common.tags = vec!["Fokus".into(), "Zeit".into()];
        write_entity_metadata_to(&path, &entity).unwrap();
        let saved = std::fs::read_to_string(&path).unwrap();
        let yaml: serde_yaml::Value = serde_yaml::from_str(&parser::extract_frontmatter(&saved).unwrap()).unwrap();
        assert_eq!(yaml["tags"][1].as_str(), Some("Zeit"));
        assert_eq!(yaml["mood"].as_str(), Some("dark"));
        assert!(saved.ends_with("---\ntext"));

        // Removing the last tag removes the key instead of leaving `tags: []`.
        let Entity::Scene(scene) = &mut entity else { panic!() };
        scene.common.tags.clear();
        write_entity_metadata_to(&path, &entity).unwrap();
        assert!(!std::fs::read_to_string(&path).unwrap().contains("tags"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn deleting_a_chapter_closes_the_chapter_chain_and_frees_its_scenes() {
        let dir = safety_dir("delete-chapter");
        std::fs::create_dir_all(dir.join("Chapters")).unwrap();
        std::fs::create_dir_all(dir.join("Scenes")).unwrap();
        std::fs::write(dir.join("Chapters/one.md"), "---\ntype: chapter\nid: one\ntitle: Eins\norder: []\n---\n").unwrap();
        std::fs::write(dir.join("Chapters/two.md"), "---\ntype: chapter\nid: two\ntitle: Zwei\nafter: one\norder:\n- s\n---\n").unwrap();
        std::fs::write(dir.join("Chapters/three.md"), "---\ntype: chapter\nid: three\ntitle: Drei\nafter: two\norder: []\n---\nnotes stay\n").unwrap();
        std::fs::write(dir.join("Scenes/s.md"), "---\ntype: scene\nid: s\ntitle: S\nchapter: two\n---\nscene text\n").unwrap();
        delete_entity(&dir, "two").unwrap();
        assert!(!dir.join("Chapters/two.md").exists());
        let three = std::fs::read_to_string(dir.join("Chapters/three.md")).unwrap();
        assert!(three.contains("after: one") && three.ends_with("notes stay\n"));
        let scene = std::fs::read_to_string(dir.join("Scenes/s.md")).unwrap();
        assert!(!scene.contains("chapter: two") && scene.contains("scene text"));
        std::fs::remove_dir_all(dir).unwrap();
    }

}
