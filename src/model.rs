use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

// ============ Datenmodell ============
// Alle Entitäten + das Entity-Enum. In C# wären die Structs Subklassen einer
// MarkdownEntity-Basisklasse; hier teilen sie die Felder über `Common` + flatten.

// Deserialisiert einen YAML-Wert (egal ob String oder Timestamp) in einen String.
// Nötig für `created: 2026-08-05` — serde_yaml kann das als String ODER als
// Timestamp parsen; dieser Deserializer macht in beiden Fällen einen String draus.
fn de_string_or_yaml<'de, D>(d: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let v = serde_yaml::Value::deserialize(d)?;
    Ok(match v {
        serde_yaml::Value::String(s) => s,
        serde_yaml::Value::Number(n) => n.to_string(),
        serde_yaml::Value::Bool(b) => b.to_string(),
        other => format!("{other:?}"),
    })
}

// Tags tolerant lesen: eine Liste, ein einzelner String oder gar nichts. Ältere
// oder in Obsidian bearbeitete Dateien sollen am Tag-Feld nicht scheitern; ein
// führendes "#" (Obsidian-Schreibweise im Text) wird entfernt.
fn de_tags<'de, D>(d: D) -> Result<Vec<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let scalar = |v: serde_yaml::Value| match v {
        serde_yaml::Value::String(s) => Some(s),
        serde_yaml::Value::Number(n) => Some(n.to_string()),
        serde_yaml::Value::Bool(b) => Some(b.to_string()),
        _ => None,
    };
    let values = match serde_yaml::Value::deserialize(d)? {
        serde_yaml::Value::Sequence(items) => items.into_iter().filter_map(scalar).collect(),
        other => scalar(other).into_iter().collect::<Vec<_>>(),
    };
    Ok(values.into_iter().map(|t| t.trim().trim_start_matches('#').trim().to_string()).filter(|t| !t.is_empty()).collect())
}

// Reads a map of words leniently, like the tags: a hand-edited story file should not
// become unreadable over this field. Entries that are no plain values are left out.
fn de_words<'de, D>(d: D) -> Result<BTreeMap<String, String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let scalar = |v: serde_yaml::Value| match v {
        serde_yaml::Value::String(s) => Some(s),
        serde_yaml::Value::Number(n) => Some(n.to_string()),
        serde_yaml::Value::Bool(b) => Some(b.to_string()),
        _ => None,
    };
    let serde_yaml::Value::Mapping(entries) = serde_yaml::Value::deserialize(d)? else {
        return Ok(BTreeMap::new());
    };
    Ok(entries.into_iter().filter_map(|(word, spoken)| Some((scalar(word)?, scalar(spoken)?))).collect())
}

// Die gemeinsamen Felder, die alle Entitäten teilen.
#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct Common {
    // Beim Serialisieren übersprungen: das `type`-Feld liefert das Entity-Enum
    // über `#[serde(tag = "type")]`. Beim Deserialisieren ebenfalls übersprungen
    // (skip, mit Default) — sonst kollidiert es mit dem Enum-Tag, der `type`
    // schon konsumiert hat (Fehler "missing field `type`" beim update_entity).
    #[serde(skip)]
    pub entity_type: String,
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub story: Option<String>,
    // Erstellungsdatum — universell, als Sortierkriterium für alle Entitäten nutzbar.
    #[serde(default, deserialize_with = "de_string_or_yaml")]
    pub created: String,
    // Fortschritts-Status (z.B. "entwurf"/"ueberarbeitet"/"geprueft"/"fertig"),
    // frei vergebbar aber von der UI mit einem festen Vokabular angeboten.
    // Universell auf allen Entitäten, damit sich jede Entität unabhängig
    // vom Typ als "wie weit ist das schon" markieren lässt.
    #[serde(default)]
    pub status: String,
    // Freie Schlagwörter (z.B. "Fokus", "Zeit") für Dinge, die noch eine
    // Behandlung brauchen. Dasselbe `tags:`-Feld, das Obsidian liest; ohne
    // Tags wird das Feld gar nicht erst geschrieben.
    #[serde(default, deserialize_with = "de_tags", skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
}

// Beats, Notizen oder Anmerkungen einer Szene: eine Datei neben der Szenendatei, deren Body nur
// dieser Text ist. Sie gibt es nur, solange Text darin steht. Keine eigene ID: was
// sie ist, sagen `type` und `scene` zusammen.
#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct SceneSideText {
    pub scene: String,
}

// Das frühere Format: Beats, Ausformulierung und Notizen einer Szene zusammen in
// einer Versionsdatei. Wird nur noch gelesen (Umstellung, ältere Stände im Verlauf).
#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct SceneVersion {
    #[serde(flatten)]
    pub common: Common,
    pub scene: String,                  // Referenz auf die zugehörige Scene (direkter Vorgänger)
    #[serde(default)]
    pub label: String,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct Scene {
    #[serde(flatten)]
    pub common: Common,
    #[serde(default)]
    pub focus: Option<String>,          // Referenz auf einen Character (Perspektive)
    #[serde(default)]
    pub characters: Vec<String>,        // alle Anwesenden
    #[serde(default)]
    pub location: Option<String>,       // Referenz auf eine Location
    #[serde(default)]
    pub chapter: Option<String>,        // Referenz auf ein Chapter
    #[serde(rename = "timeline-after", default)]
    pub timeline_after: Option<String>, // relativer Vorgänger auf der Timeline
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub event: Option<String>,          // optionaler Timeline-Marker
    #[serde(default)]
    pub images: Vec<String>,
    // Absolute Zeitposition (optional). Wenn gesetzt, bestimmt `date` die
    // Position auf der Timeline; sonst hängt die Scene am `after:`-Vorgänger.
    #[serde(default, deserialize_with = "de_string_or_yaml")]
    pub date: String,
    // Kurze Zusammenfassung; der Body der Datei ist nur der Szenentext.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
}

// Eine benannte Beziehung zu einem anderen Character (z.B. "Mentor von").
// Wird nur auf EINER Seite gespeichert (analog zu Szenen-Backlinks); die UI
// zeigt sie auf beiden Charakterseiten identisch an, egal wer sie besitzt.
#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct Relationship {
    pub target: String, // Referenz auf einen anderen Character
    #[serde(default)]
    pub label: String,  // Freitext aus Sicht des Besitzers, z.B. "Mentor von"
    // Freitext aus Sicht des Ziels (z.B. "Schüler von"). Optional, weil
    // symmetrische Beziehungen (Geschwister, Rivalen) dasselbe Wort in beide
    // Richtungen brauchen — dann bleibt das Feld leer und die UI fällt auf
    // `label` zurück, statt denselben Text zweimal einzutragen.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reverse_label: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct Character {
    #[serde(flatten)]
    pub common: Common,
    #[serde(default)]
    pub role: Option<String>,           // z.B. "Ladenbesitzer, moralischer Anker"
    #[serde(default)]
    pub kind: Option<String>,           // z.B. "species"
    #[serde(default)]
    pub aliases: Vec<String>,
    #[serde(default)]
    pub images: Vec<String>,
    #[serde(default)]
    pub relationships: Vec<Relationship>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct Location {
    #[serde(flatten)]
    pub common: Common,
    #[serde(default)]
    pub parent: Option<String>,         // Hierarchie; null im YAML -> None
    #[serde(default)]
    pub images: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct Story {
    #[serde(flatten)]
    pub common: Common,
    #[serde(default)]
    pub genre: String,
    #[serde(default)]
    pub slug: String,
    #[serde(rename = "world-lore", default)]
    pub world_lore: Vec<String>,
    #[serde(default)]
    pub guidelines: Vec<String>,
    #[serde(default)]
    pub glossary: Vec<String>,
    // For reading aloud: a word, and how it is written so that it sounds right.
    #[serde(default, deserialize_with = "de_words", skip_serializing_if = "BTreeMap::is_empty")]
    pub pronunciation: BTreeMap<String, String>,
    #[serde(default)]
    pub images: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct Chapter {
    #[serde(flatten)]
    pub common: Common,
    #[serde(default)]
    pub order: Vec<String>,             // Erzähl-Reihenfolge der Szenen
    #[serde(rename = "after", default, skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,          // relativer Vorgänger in der Kapitel-Kette (Lese-Reihenfolge)
    #[serde(default)]
    pub images: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct Event {
    #[serde(flatten)]
    pub common: Common,
    #[serde(rename = "timeline-after", default)]
    pub timeline_after: Option<String>, // relativer Vorgänger auf der Timeline
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub images: Vec<String>,
    // Absolute Zeitposition (optional). Wie bei Scene: `date` bestimmt die
    // Position, sonst hängt das Event am `after:`-Vorgänger.
    #[serde(default, deserialize_with = "de_string_or_yaml")]
    pub date: String,
    // Wichtigkeit auf einer Skala 1 (klein) bis 5 (zentral). Fehlt sie (ältere
    // Dateien), wird sie beim Lesen als mittel (3) behandelt, siehe full_timeline.
    #[serde(default)]
    pub importance: Option<u8>,
    // Freie Kategorie/Tag (z.B. "Politik", "Beziehung") für Lane-Filter/Farbe
    // auf der Timeline. Analog zu Concept.kind: frei vergebbar, UI schlägt
    // bekannte Werte per Autocomplete vor.
    #[serde(default)]
    pub category: Option<String>,
}

// Concept = flexibler Restkorb (alles was nicht Chapter/Scene/Location/Event/Character ist).
// `kind` ist frei vergebbar (species, technology, rule, ...), siehe Entities.md.
#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct Concept {
    #[serde(flatten)]
    pub common: Common,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub images: Vec<String>,
}

// Ein generisches Verweisdokument (z.B. world-lore.md, guidelines.md).
// Der Body (Inhalt nach dem Frontmatter) ist der eigentliche Inhalt. Die ROLLE
// (World-Lore vs. Guidelines) kommt NICHT aus dem Typ — sie wird über die
// Story-Referenz (`world-lore: [...]` / `guidelines: [...]`) zugewiesen.
#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct Document {
    #[serde(flatten)]
    pub common: Common,
}

// Das Enum: "Entity ist genau eine von: ...". Die typsichere Alternative zu object/void*.
// `#[serde(tag = "type")]` serialisiert das Enum als flaches Objekt mit einem
// `type`-Feld (z.B. {"type":"scene","id":"scene-104",...}). Die Varianten-Namen
// werden in snake_case serialisiert (Scene -> "scene"), passend zum Frontmatter.
#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Entity {
    Scene(Scene),
    Character(Character),
    Location(Location),
    #[serde(rename = "scene-version")]
    SceneVersion(SceneVersion),
    #[serde(rename = "scene-beats")]
    SceneBeats(SceneSideText),
    #[serde(rename = "scene-notes")]
    SceneNotes(SceneSideText),
    #[serde(rename = "scene-remarks")]
    SceneRemarks(SceneSideText),
    Story(Story),
    Chapter(Chapter),
    Event(Event),
    Concept(Concept),
    Document(Document),
}

impl Entity {
    // Die Szene, zu der dieser Text gehört. Solche Texte haben keine eigene,
    // storyweit eindeutige ID; None bei allen gewöhnlichen Einträgen.
    pub fn scene_of_text(&self) -> Option<&str> {
        match self {
            Entity::SceneVersion(e) => Some(&e.scene),
            Entity::SceneBeats(e) | Entity::SceneNotes(e) | Entity::SceneRemarks(e) => Some(&e.scene),
            _ => None,
        }
    }

    // Ein gewöhnlicher Eintrag mit dieser ID (kein Text einer Szene).
    pub fn has_id(&self, id: &str) -> bool {
        self.scene_of_text().is_none() && self.id() == id
    }

    // Die stabile ID der Entität (aus dem gemeinsamen Common-Feld); bei Beats und
    // Notizen die ID ihrer Szene.
    pub fn id(&self) -> &str {
        match self {
            Entity::Scene(e) => &e.common.id,
            Entity::Character(e) => &e.common.id,
            Entity::Location(e) => &e.common.id,
            Entity::SceneVersion(e) => &e.common.id,
            Entity::SceneBeats(e) | Entity::SceneNotes(e) | Entity::SceneRemarks(e) => &e.scene,
            Entity::Story(e) => &e.common.id,
            Entity::Chapter(e) => &e.common.id,
            Entity::Event(e) => &e.common.id,
            Entity::Concept(e) => &e.common.id,
            Entity::Document(e) => &e.common.id,
        }
    }

    // Der Entitätstyp wird aus der Enum-Variante ermittelt.
    pub fn entity_type(&self) -> &str {
        match self {
            Entity::Scene(_) => "scene",
            Entity::Character(_) => "character",
            Entity::Location(_) => "location",
            Entity::SceneVersion(_) => "scene-version",
            Entity::SceneBeats(_) => "scene-beats",
            Entity::SceneNotes(_) => "scene-notes",
            Entity::SceneRemarks(_) => "scene-remarks",
            Entity::Story(_) => "story",
            Entity::Chapter(_) => "chapter",
            Entity::Event(_) => "event",
            Entity::Concept(_) => "concept",
            Entity::Document(_) => "document",
        }
    }

    // Der Titel der Entität (aus dem gemeinsamen Common-Feld).
    pub fn title(&self) -> &str {
        match self {
            Entity::Scene(e) => &e.common.title,
            Entity::Character(e) => &e.common.title,
            Entity::Location(e) => &e.common.title,
            Entity::SceneVersion(e) => &e.common.title,
            Entity::SceneBeats(_) | Entity::SceneNotes(_) | Entity::SceneRemarks(_) => "",
            Entity::Story(e) => &e.common.title,
            Entity::Chapter(e) => &e.common.title,
            Entity::Event(e) => &e.common.title,
            Entity::Concept(e) => &e.common.title,
            Entity::Document(e) => &e.common.title,
        }
    }
}

// ============ Tests ============

#[cfg(test)]
mod tests {
    use super::*;

    // Verifiziert, dass das Entity-Enum als flaches JSON serialisiert wird:
    // `type`-Feld vom Enum (serde tag), die übrigen Felder von der Struct
    // (serde flatten). Kein verschachteltes "common"-Objekt.
    #[test]
    fn entity_serialisiert_flach() {
        let scene = Scene {
            common: Common {
                entity_type: "scene".into(),
                id: "scene-104".into(),
                title: "Treffen".into(),
                story: Some("beispielstory".into()),
                created: "2026-08-05".into(),
                status: "".into(),
                tags: Vec::new(),
            },
            focus: Some("tom".into()),
            characters: vec!["tom".into(), "felix".into()],
            location: Some("hafenbar".into()),
            chapter: Some("kap-1".into()),
            timeline_after: Some("scene-103".into()),
            event: Some("stadtrat-treffen".into()),
            images: vec![],
            date: "".into(),
            summary: None,
        };
        let entity = Entity::Scene(scene);
        let json = serde_json::to_value(&entity).expect("muss serialisieren");

        // `type`-Feld vom Enum.
        assert_eq!(json["type"], "scene");
        // Flache Felder von der Struct (kein "common"-Objekt).
        assert_eq!(json["id"], "scene-104");
        assert_eq!(json["title"], "Treffen");
        assert_eq!(json["focus"], "tom");
        assert_eq!(json["characters"][0], "tom");
        assert_eq!(json["location"], "hafenbar");
        // Kein verschachteltes "common"-Objekt.
        assert!(json.get("common").is_none());
    }

    #[test]
    fn entity_scene_version_serialisiert_mit_bindestrich_typ() {
        // Wichtig: Im YAML-Frontmatter heißt es `type: scene-version`, daher muss
        // das Entity-Enum diese Variante explizit so serialisieren (`rename`).
        let version = SceneVersion {
            common: Common {
                entity_type: "scene-version".into(),
                id: "v1".into(),
                title: "".into(),
                story: None,
                created: "2026-08-05".into(),
                status: "draft".into(),
                tags: Vec::new(),
            },
            scene: "scene-104".into(),
            label: "Erster Entwurf".into(),
        };
        let entity = Entity::SceneVersion(version);
        let json = serde_json::to_value(&entity).expect("muss serialisieren");
        assert_eq!(json["type"], "scene-version");
        assert_eq!(json["id"], "v1");
        assert_eq!(json["scene"], "scene-104");
    }

    // Beweis-Test für den Vertrag mit dem Frontend: `update_entity` bekommt
    // ein von JS serialisiertes Scene-Objekt als JSON. Die Feldnamen im
    // Rust-Struct sind auf Bindestrich umbenannt (passend zum YAML-
    // Frontmatter, wie bei `world-lore`) — das Frontend MUSS also exakt
    // "timeline-after" senden, sonst verschwindet der Wert
    // stillschweigend (serde ignoriert unbekannte Felder, `#[serde(default)]`
    // greift). Dieser Test hätte den Bug gefangen, bei dem das Frontend noch
    // die Unterstrich-Variante schickte.
    #[test]
    fn scene_liest_bindestrich_felder_aus_json() {
        let json = r#"{
            "type": "scene",
            "id": "scene-1",
            "title": "Test",
            "timeline-after": "scene-0",
            "summary": "Kurz gesagt"
        }"#;
        let entity: Entity = serde_json::from_str(json).expect("muss deserialisieren");
        match entity {
            Entity::Scene(s) => {
                assert_eq!(s.timeline_after.as_deref(), Some("scene-0"));
                assert_eq!(s.summary.as_deref(), Some("Kurz gesagt"));
            }
            other => panic!("erwartete Scene, bekam {other:?}"),
        }
    }
}
