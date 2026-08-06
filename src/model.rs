use serde::Deserialize;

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

// Die gemeinsamen Felder, die alle Entitäten teilen.
#[derive(Debug, Deserialize)]
pub struct Common {
    #[serde(rename = "type")]
    pub entity_type: String,
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub story: Option<String>,
    // Erstellungsdatum — universell, als Sortierkriterium für alle Entitäten nutzbar.
    #[serde(default, deserialize_with = "de_string_or_yaml")]
    pub created: String,
}

// Eine Scene-Version: eigene Datei, referenziert ihre Scene über `scene:`.
// Beats + Ausformulierung leben atomar in der Version (Variante 3).
#[derive(Debug, Deserialize)]
pub struct SceneVersion {
    #[serde(flatten)]
    pub common: Common,
    pub scene: String,                  // Referenz auf die zugehörige Scene (direkter Vorgänger)
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub status: String,
}

#[derive(Debug, Deserialize)]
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
    #[serde(default)]
    pub event: Option<String>,          // optionaler Timeline-Marker
    #[serde(default)]
    pub storylines: Vec<String>,        // zugehörige Storylines
    #[serde(default)]
    pub images: Vec<String>,
}

#[derive(Debug, Deserialize)]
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
}

#[derive(Debug, Deserialize)]
pub struct Location {
    #[serde(flatten)]
    pub common: Common,
    #[serde(default)]
    pub parent: Option<String>,         // Hierarchie; null im YAML -> None
    #[serde(default)]
    pub images: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct Story {
    #[serde(flatten)]
    pub common: Common,
    #[serde(default)]
    pub genre: String,
    #[serde(default)]
    pub slug: String,
    #[serde(default)]
    pub status: String,
    #[serde(rename = "world-lore", default)]
    pub world_lore: Vec<String>,
    #[serde(default)]
    pub guidelines: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct Chapter {
    #[serde(flatten)]
    pub common: Common,
    #[serde(default)]
    pub order: Vec<String>,             // Erzähl-Reihenfolge der Szenen
    #[serde(default)]
    pub images: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct Event {
    #[serde(flatten)]
    pub common: Common,
    #[serde(rename = "timeline-after", default)]
    pub timeline_after: Option<String>, // relativer Vorgänger auf der Timeline
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub images: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct Storyline {
    #[serde(flatten)]
    pub common: Common,
    #[serde(default)]
    pub characters: Vec<String>,
    #[serde(default)]
    pub scenes: Vec<String>,
    #[serde(default)]
    pub images: Vec<String>,
}

// Concept = flexibler Restkorb (alles was nicht Chapter/Scene/Location/Event/Character ist).
// `kind` ist frei vergebbar (species, technology, rule, ...), siehe Entities.md.
#[derive(Debug, Deserialize)]
pub struct Concept {
    #[serde(flatten)]
    pub common: Common,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub images: Vec<String>,
}

// Das Enum: "Entity ist genau eine von: ...". Die typsichere Alternative zu object/void*.
#[derive(Debug)]
pub enum Entity {
    Scene(Scene),
    Character(Character),
    Location(Location),
    SceneVersion(SceneVersion),
    Story(Story),
    Chapter(Chapter),
    Event(Event),
    Storyline(Storyline),
    Concept(Concept),
}

impl Entity {
    // Die stabile ID der Entität (aus dem gemeinsamen Common-Feld).
    pub fn id(&self) -> &str {
        match self {
            Entity::Scene(e) => &e.common.id,
            Entity::Character(e) => &e.common.id,
            Entity::Location(e) => &e.common.id,
            Entity::SceneVersion(e) => &e.common.id,
            Entity::Story(e) => &e.common.id,
            Entity::Chapter(e) => &e.common.id,
            Entity::Event(e) => &e.common.id,
            Entity::Storyline(e) => &e.common.id,
            Entity::Concept(e) => &e.common.id,
        }
    }

    // Der Entitätstyp (aus dem gemeinsamen Common-Feld).
    pub fn entity_type(&self) -> &str {
        match self {
            Entity::Scene(e) => &e.common.entity_type,
            Entity::Character(e) => &e.common.entity_type,
            Entity::Location(e) => &e.common.entity_type,
            Entity::SceneVersion(e) => &e.common.entity_type,
            Entity::Story(e) => &e.common.entity_type,
            Entity::Chapter(e) => &e.common.entity_type,
            Entity::Event(e) => &e.common.entity_type,
            Entity::Storyline(e) => &e.common.entity_type,
            Entity::Concept(e) => &e.common.entity_type,
        }
    }
}
