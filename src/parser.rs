use crate::model::{Character, Chapter, Concept, Document, Entity, Event, Location, Scene, SceneSideText, SceneVersion, Story};
use std::path::{Path, PathBuf};

// ============ Ordner laden ============

// Eine geladene Datei: Pfad + geparste Entity + der Body (Inhalt nach dem Frontmatter)
// + Zeitpunkt der letzten Dateiänderung.
#[derive(Debug, Clone)]
pub struct LoadedEntity {
    pub path: PathBuf,
    pub entity: Entity,
    pub body: String,
    pub modified_at: String,
    // Hash of the exact bytes read, including frontmatter and newline formatting.
    pub revision: String,
    // Anzahl Frontmatter-Zeilen (inkl. beider `---`-Trennzeilen) — der UI-
    // Editor zeigt nur `body` an, nummeriert seine Zeilen aber um genau
    // diesen Betrag versetzt, damit sie mit der echten Datei übereinstimmen
    // (die der KI-Agent unversetzt liest, siehe frontmatter_line_count).
    pub frontmatter_lines: usize,
}

// Scannt root rekursiv nach *.md-Dateien und parst jede als Entity.
// KEINE Annahme über die Ordnerstruktur: Dateien werden nur über ihr `type:`-Frontmatter
// klassifiziert. Fehlerhafte/entitätslose Dateien werden gemeldet und übersprungen.
pub fn load_entities(root: &Path) -> Vec<LoadedEntity> {
    collect_md_files(root)
        .into_iter()
        .filter_map(|path| load_one(&path))
        .collect()
}

// Liest + parst genau EINE Datei zu einer LoadedEntity. None bei einem Lese-
// oder Parse-Fehler (Datei verschwunden, kein/kaputtes Frontmatter) — der
// Verzeichnis-Scan überspringt so eine Datei einfach, ein Aufrufer, der eine
// bestimmte Datei erwartet, muss selbst behandeln, was None für ihn bedeutet
// (siehe cache.rs::EntityCache::patch_path: dort heißt es "Eintrag entfernen").
// Von `load_entities` selbst genutzt (Verzeichnis-Scan), UND von einem Cache,
// der nach einer Änderung genau eine Datei neu einlesen will, ohne den
// gesamten Ordner erneut zu scannen.
pub fn load_one(path: &Path) -> Option<LoadedEntity> {
    let content = std::fs::read_to_string(path).ok()?;
    let metadata = std::fs::metadata(path).ok()?;
    let modified_at = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs().to_string())
        .unwrap_or_default();
    let frontmatter = extract_frontmatter(&content)?;
    match parse_entity(&frontmatter) {
        Ok(entity) => Some(LoadedEntity {
            path: path.to_path_buf(),
            entity,
            body: extract_body(&content),
            modified_at,
            revision: crate::revision::content_revision(content.as_bytes()),
            frontmatter_lines: frontmatter_line_count(&content),
        }),
        Err(msg) => {
            eprintln!("Übersprungen — {}: {}", path.display(), msg);
            None
        }
    }
}

// Extrahiert den Body: alles nach dem schließenden --- des Frontmatters.
// Liefert einen String (leer, wenn kein Frontmatter/kein Body).
pub fn extract_body(content: &str) -> String {
    let lines: Vec<&str> = content.lines().collect();
    if lines.first().map(|l| l.trim() != "---").unwrap_or(true) {
        return String::new();
    }
    // Ab Index 1 suchen: die zweite --- Zeile schließt das Frontmatter.
    for (i, line) in lines.iter().enumerate().skip(1) {
        if line.trim() == "---" {
            return lines[i + 1..].join("\n");
        }
    }
    String::new()
}

// Anzahl der Frontmatter-Zeilen (inkl. beider `---`-Trennzeilen), 0 wenn kein
// Frontmatter erkannt wird (extract_body liefert dann ebenfalls ""). Für den
// UI-Editor, der nur den Body zeigt, aber Zeilennummern relativ zur echten
// Datei anzeigen soll — siehe LoadedEntity::frontmatter_lines.
pub fn frontmatter_line_count(content: &str) -> usize {
    let lines: Vec<&str> = content.lines().collect();
    if lines.first().map(|l| l.trim() != "---").unwrap_or(true) {
        return 0;
    }
    for (i, line) in lines.iter().enumerate().skip(1) {
        if line.trim() == "---" {
            return i + 1;
        }
    }
    0
}

// Byte offset of the text after the closing delimiter line. None without a closed
// frontmatter: such a file has no separable body, so body/metadata writers must refuse it.
pub fn body_offset(content: &str) -> Option<usize> {
    let count = frontmatter_line_count(content);
    if count == 0 {
        return None;
    }
    Some(content.split_inclusive('\n').take(count).map(str::len).sum())
}

// Sammelt rekursiv alle Dateien mit .md-Endung unterhalb von dir.
pub(crate) fn collect_md_files(dir: &Path) -> Vec<PathBuf> {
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
// Gibt None zurück, wenn die Datei nicht mit einem --- Frontmatter beginnt.
pub fn extract_frontmatter(content: &str) -> Option<String> {
    let mut lines = content.lines();
    // Die erste Zeile MUSS "---" sein, sonst ist es kein Frontmatter.
    if lines.next()?.trim() != "---" {
        return None;
    }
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
    // Nutzt einen minimalen Reader (nur `type`-Feld), weil `Common.entity_type`
    // via `#[serde(skip)]` beim Deserialisieren leer bleibt (Enum-Tag-Konflikt).
    #[derive(serde::Deserialize)]
    struct TypeReader {
        #[serde(rename = "type")]
        t: String,
    }
    let type_reader: TypeReader = serde_yaml::from_str(frontmatter)
        .map_err(|e| format!("kein gültiges YAML: {e}"))?;

    match type_reader.t.as_str() {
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
        "scene-beats" => serde_yaml::from_str::<SceneSideText>(frontmatter)
            .map(Entity::SceneBeats)
            .map_err(|e| format!("keine gültigen Beats: {e}")),
        "scene-notes" => serde_yaml::from_str::<SceneSideText>(frontmatter)
            .map(Entity::SceneNotes)
            .map_err(|e| format!("keine gültigen Notizen: {e}")),
        "scene-remarks" => serde_yaml::from_str::<SceneSideText>(frontmatter)
            .map(Entity::SceneRemarks)
            .map_err(|e| format!("keine gültigen Anmerkungen: {e}")),
        "story" => serde_yaml::from_str::<Story>(frontmatter)
            .map(Entity::Story)
            .map_err(|e| format!("keine gültige Story: {e}")),
        "chapter" => serde_yaml::from_str::<Chapter>(frontmatter)
            .map(Entity::Chapter)
            .map_err(|e| format!("kein gültiges Chapter: {e}")),
        "event" => serde_yaml::from_str::<Event>(frontmatter)
            .map(Entity::Event)
            .map_err(|e| format!("kein gültiges Event: {e}")),
        "concept" => serde_yaml::from_str::<Concept>(frontmatter)
            .map(Entity::Concept)
            .map_err(|e| format!("kein gültiges Concept: {e}")),
        "document" => serde_yaml::from_str::<Document>(frontmatter)
            .map(Entity::Document)
            .map_err(|e| format!("kein gültiges Dokument: {e}")),
        other => Err(format!("unbekannter Entitätstyp: {other}")),
    }
}

// ============ Tests ============
// Inline-Unit-Tests. Die Frontmatter-Strings bilden die echte Struktur der
// `_beispiel/`-Dateien nach,
// sind aber als String-Literale eingebettet — so laufen die Tests unabhängig
// von Dateipfaden (Mac + Docker) und testen trotzdem die echte Struktur.

#[cfg(test)]
mod tests {
    use super::*;

    // Hilfsfunktion: parst einen Frontmatter-String und gibt die Entity zurück.
    // Panickt mit der Fehlermeldung, wenn das Parsen fehlschlägt.
    fn parse_ok(frontmatter: &str) -> Entity {
        match parse_entity(frontmatter) {
            Ok(e) => e,
            Err(msg) => panic!("parse_entity fehlgeschlagen: {msg}"),
        }
    }

    // ============ Alle 8 Entitäten parsen ============

    #[test]
    fn parst_scene() {
        let e = parse_ok(
            "type: scene\n\
             id: scene-104\n\
             story: beispielstory\n\
             title: Treffen in der Hafenbar\n\
             focus: tom\n\
             characters: [tom, felix]\n\
             location: hafenbar\n\
             chapter: kap-1\n\
             timeline-after: scene-103\n\
             event: stadtrat-treffen\n\
             images: []\n",
        );
        match e {
            Entity::Scene(s) => {
                assert_eq!(s.common.id, "scene-104");
                assert_eq!(s.common.title, "Treffen in der Hafenbar");
                assert_eq!(s.focus.as_deref(), Some("tom"));
                assert_eq!(s.characters, vec!["tom", "felix"]);
                assert_eq!(s.location.as_deref(), Some("hafenbar"));
                assert_eq!(s.chapter.as_deref(), Some("kap-1"));
                assert_eq!(s.timeline_after.as_deref(), Some("scene-103"));
                assert_eq!(s.event.as_deref(), Some("stadtrat-treffen"));
            }
            other => panic!("erwartete Scene, bekam {other:?}"),
        }
    }

    #[test]
    fn parst_character() {
        let e = parse_ok(
            "type: character\n\
             id: tom\n\
             story: beispielstory\n\
             title: Tom\n\
             role: Surflehrer (Reisender)\n\
             kind: species\n\
             aliases: []\n\
             images: []\n",
        );
        match e {
            Entity::Character(c) => {
                assert_eq!(c.common.id, "tom");
                assert_eq!(c.role.as_deref(), Some("Surflehrer (Reisender)"));
                assert_eq!(c.kind.as_deref(), Some("species"));
            }
            other => panic!("erwartete Character, bekam {other:?}"),
        }
    }

    #[test]
    fn parst_location_mit_null_parent() {
        // `parent: null` im YAML muss zu None werden, nicht zu Some("null").
        let e = parse_ok(
            "type: location\n\
             id: hafenbar\n\
             story: beispielstory\n\
             title: Hafenbar (Laden)\n\
             parent: null\n\
             images: []\n",
        );
        match e {
            Entity::Location(l) => {
                assert_eq!(l.common.id, "hafenbar");
                assert_eq!(l.parent, None);
            }
            other => panic!("erwartete Location, bekam {other:?}"),
        }
    }

    #[test]
    fn parst_scene_version() {
        // Scene-Version hat KEIN `story` und KEIN `title` — nur `scene`-Referenz.
        let e = parse_ok(
            "type: scene-version\n\
             id: v1\n\
             scene: scene-104\n\
             label: \"Erster Entwurf\"\n\
             status: draft\n\
             created: 2026-08-05\n",
        );
        match e {
            Entity::SceneVersion(v) => {
                assert_eq!(v.common.id, "v1");
                assert_eq!(v.scene, "scene-104");
                assert_eq!(v.label, "Erster Entwurf");
                assert_eq!(v.common.status, "draft");
            }
            other => panic!("erwartete SceneVersion, bekam {other:?}"),
        }
    }

    #[test]
    fn parst_beats_und_notizen_einer_szene() {
        let beats = parse_ok("type: scene-beats\nscene: scene-104\n");
        let notes = parse_ok("type: scene-notes\nscene: scene-104\n");
        assert_eq!((beats.entity_type(), beats.scene_of_text()), ("scene-beats", Some("scene-104")));
        assert_eq!((notes.entity_type(), notes.scene_of_text()), ("scene-notes", Some("scene-104")));
        assert!(!beats.has_id("scene-104"));
        assert!(parse_entity("type: scene-beats\n").is_err());
        let json = serde_json::to_value(&beats).unwrap();
        assert_eq!(json, serde_json::json!({ "type": "scene-beats", "scene": "scene-104" }));
    }

    #[test]
    fn parst_story() {
        let e = parse_ok(
            "type: story\n\
             id: beispielstory\n\
             title: Beispielstory (Dual Perspective)\n\
             genre: science-fiction\n\
             slug: beispielstory\n\
             created: 2026-08-05\n\
             status: active\n\
             world-lore: []\n\
             guidelines: []\n",
        );
        match e {
            Entity::Story(s) => {
                assert_eq!(s.common.id, "beispielstory");
                assert_eq!(s.genre, "science-fiction");
                assert_eq!(s.slug, "beispielstory");
                assert_eq!(s.common.status, "active");
            }
            other => panic!("erwartete Story, bekam {other:?}"),
        }
    }

    #[test]
    fn parst_chapter() {
        let e = parse_ok(
            "type: chapter\n\
             id: kap-1\n\
             story: beispielstory\n\
             title: Kapitel 1\n\
             order: [scene-104]\n\
             images: []\n",
        );
        match e {
            Entity::Chapter(c) => {
                assert_eq!(c.common.id, "kap-1");
                assert_eq!(c.order, vec!["scene-104"]);
            }
            other => panic!("erwartete Chapter, bekam {other:?}"),
        }
    }

    #[test]
    fn parst_event() {
        let e = parse_ok(
            "type: event\n\
             id: stadtrat-treffen\n\
             story: beispielstory\n\
             title: Stadtrat holt Tom ab\n\
             timeline-after: raid\n\
             description: Der Stadtrat erscheint in der Hafenbar.\n\
             images: []\n",
        );
        match e {
            Entity::Event(ev) => {
                assert_eq!(ev.common.id, "stadtrat-treffen");
                assert_eq!(ev.timeline_after.as_deref(), Some("raid"));
                assert_eq!(ev.description, "Der Stadtrat erscheint in der Hafenbar.");
            }
            other => panic!("erwartete Event, bekam {other:?}"),
        }
    }

    #[test]
    fn parst_concept() {
        let e = parse_ok(
            "type: concept\n\
             id: fremde-art\n\
             story: beispielstory\n\
             title: Fremde Art\n\
             kind: species\n\
             images: []\n",
        );
        match e {
            Entity::Concept(c) => {
                assert_eq!(c.common.id, "fremde-art");
                assert_eq!(c.kind.as_deref(), Some("species"));
            }
            other => panic!("erwartete Concept, bekam {other:?}"),
        }
    }

    #[test]
    fn parst_document() {
        // Ein Dokument (z.B. world-lore.md): minimaler Frontmatter, der Body ist der Inhalt.
        let e = parse_ok(
            "type: document\n\
             id: world-lore\n\
             story: beispielstory\n\
             title: Die Welt der Beispielstory\n",
        );
        match e {
            Entity::Document(d) => {
                assert_eq!(d.common.id, "world-lore");
                assert_eq!(d.common.title, "Die Welt der Beispielstory");
                assert_eq!(d.common.story.as_deref(), Some("beispielstory"));
            }
            other => panic!("erwartete Document, bekam {other:?}"),
        }
    }

    // ============ Fehlerfälle ============

    #[test]
    fn unbekannter_typ_gibt_err() {
        let result = parse_entity("type: roboter\nid: r1\n");
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("unbekannter Entitätstyp"));
    }

    #[test]
    fn kaputtes_yaml_gibt_err() {
        // `type: [kaputt` ist kein gültiges YAML.
        let result = parse_entity("type: [kaputt\n");
        assert!(result.is_err());
    }

    #[test]
    fn fehlender_typ_gibt_err() {
        // Kein `type:`-Feld -> Common.entity_type ist leer -> unbekannter Typ.
        let result = parse_entity("id: x\n");
        assert!(result.is_err());
    }

    // ============ Spezialfälle ============

    #[test]
    fn created_timestamp_wird_string() {
        // `created: 2026-08-05` ist ein YAML-Timestamp, kein String.
        // Der Custom-Deserializer muss daraus "2026-08-05" machen.
        let e = parse_ok(
            "type: story\n\
             id: beispielstory\n\
             title: Beispielstory\n\
             created: 2026-08-05\n",
        );
        match e {
            Entity::Story(s) => assert_eq!(s.common.created, "2026-08-05"),
            other => panic!("erwartete Story, bekam {other:?}"),
        }
    }

    #[test]
    fn redundantes_versions_feld_wird_ignoriert() {
        // scene-104.md hat noch das redundante `versions:`-Feld, das laut Modell
        // entfernt werden soll. serde ignoriert unbekannte Felder stillschweigend,
        // also muss die Scene trotzdem parsen.
        let e = parse_ok(
            "type: scene\n\
             id: scene-104\n\
             title: Treffen in der Hafenbar\n\
             focus: tom\n\
             versions:\n\
             \x20 - id: v1\n\
             \x20   label: \"Erster Entwurf\"\n\
             \x20   status: draft\n\
             \x20   created: 2026-08-05\n",
        );
        match e {
            Entity::Scene(s) => assert_eq!(s.common.id, "scene-104"),
            other => panic!("erwartete Scene, bekam {other:?}"),
        }
    }

    // ============ Frontmatter-Extraktion ============

    #[test]
    fn extrahiert_frontmatter_zwischen_markern() {
        let content = "---\ntype: scene\nid: scene-104\n---\n\n# Body\n";
        let fm = extract_frontmatter(content).expect("Frontmatter fehlt");
        assert!(fm.contains("type: scene"));
        assert!(fm.contains("id: scene-104"));
        assert!(!fm.contains("# Body"));
    }

    #[test]
    fn kein_frontmatter_gibt_none() {
        let content = "# Nur ein Heading\nkein Frontmatter\n";
        assert!(extract_frontmatter(content).is_none());
    }

    #[test]
    fn extrahiert_body_nach_frontmatter() {
        let content = "---\ntype: character\nid: tom\ntitle: Tom\n---\n\n## Physical Appearance\nblabla\n";
        let body = extract_body(content);
        assert!(body.contains("Physical Appearance"));
        assert!(body.contains("blabla"));
        assert!(!body.contains("type: character"));
    }

    #[test]
    fn extrahiert_leeren_body_ohne_frontmatter() {
        assert_eq!(extract_body("# kein frontmatter"), "");
    }

    // ============ Rekursiver Scan ============

    #[test]
    fn scannt_ordner_rekursiv() {
        // Baut einen temporären Ordner mit verschachtelten .md-Dateien auf,
        // testet, dass collect_md_files alle findet (auch in Unterordnern).
        let dir = std::env::temp_dir().join(format!("sweb_test_{}", std::process::id()));
        let sub = dir.join("Characters");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(dir.join("scene.md"), "---\ntype: scene\nid: s1\n---\n").unwrap();
        std::fs::write(sub.join("char.md"), "---\ntype: character\nid: c1\n---\n").unwrap();
        // Eine Nicht-MD-Datei darf nicht mitgezählt werden.
        std::fs::write(dir.join("notiz.txt"), "kein markdown").unwrap();

        let files = collect_md_files(&dir);
        assert_eq!(files.len(), 2);
        assert!(files.iter().any(|p| p.ends_with("scene.md")));
        assert!(files.iter().any(|p| p.ends_with("char.md")));

        // Aufräumen.
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
