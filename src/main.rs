use serde::Deserialize;

// Die gemeinsamen Felder, die alle Entitäten teilen.
// In C# wäre das die Basisklasse MarkdownEntity.
#[derive(Debug, Deserialize)]
struct Common {
    #[serde(rename = "type")]
    entity_type: String,
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    story: Option<String>,
}

// Eine Scene-Version: eigene Datei, referenziert ihre Scene über `scene:`.
// Beats + Ausformulierung leben atomar in der Version (Variante 3).
#[derive(Debug, Deserialize)]
struct SceneVersion {
    #[serde(flatten)]
    common: Common,
    scene: String,                  // Referenz auf die zugehörige Scene (direkter Vorgänger)
    #[serde(default)]
    label: String,
    #[serde(default)]
    status: String,
}

// Jede konkrete Entität. In C# wären das Subklassen von MarkdownEntity.
#[derive(Debug, Deserialize)]
struct Scene {
    #[serde(flatten)]
    common: Common,
    #[serde(default)]
    focus: Option<String>,          // Referenz auf einen Character (Perspektive)
    #[serde(default)]
    characters: Vec<String>,        // alle Anwesenden
    #[serde(default)]
    location: Option<String>,       // Referenz auf eine Location
    #[serde(default)]
    chapter: Option<String>,        // Referenz auf ein Chapter
    #[serde(rename = "timeline-after", default)]
    timeline_after: Option<String>, // relativer Vorgänger auf der Timeline
    #[serde(default)]
    event: Option<String>,          // optionaler Timeline-Marker
    #[serde(default)]
    storylines: Vec<String>,        // zugehörige Storylines
    #[serde(default)]
    images: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct Character {
    #[serde(flatten)]
    common: Common,
    #[serde(default)]
    role: Option<String>,           // z.B. "Ladenbesitzer, moralischer Anker"
    #[serde(default)]
    kind: Option<String>,           // z.B. "species"
    #[serde(default)]
    aliases: Vec<String>,
    #[serde(default)]
    images: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct Location {
    #[serde(flatten)]
    common: Common,
    #[serde(default)]
    parent: Option<String>,         // Hierarchie; null im YAML -> None
    #[serde(default)]
    images: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct Story {
    #[serde(flatten)]
    common: Common,
    #[serde(default)]
    genre: String,
    #[serde(default)]
    slug: String,
    #[serde(default)]
    status: String,
    #[serde(rename = "world-lore", default)]
    world_lore: Vec<String>,
    #[serde(default)]
    guidelines: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct Chapter {
    #[serde(flatten)]
    common: Common,
    #[serde(default)]
    order: Vec<String>,             // Erzähl-Reihenfolge der Szenen
    #[serde(default)]
    images: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct Event {
    #[serde(flatten)]
    common: Common,
    #[serde(rename = "timeline-after", default)]
    timeline_after: Option<String>, // relativer Vorgänger auf der Timeline
    #[serde(default)]
    description: String,
    #[serde(default)]
    images: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct Storyline {
    #[serde(flatten)]
    common: Common,
    #[serde(default)]
    characters: Vec<String>,
    #[serde(default)]
    scenes: Vec<String>,
    #[serde(default)]
    images: Vec<String>,
}

// Concept = flexibler Restkorb (alles was nicht Chapter/Scene/Location/Event/Character ist).
// `kind` ist frei vergebbar (species, technology, rule, ...), siehe Entities.md.
#[derive(Debug, Deserialize)]
struct Concept {
    #[serde(flatten)]
    common: Common,
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    images: Vec<String>,
}

// Das Enum: "Entity ist genau eine von: Scene, Character, Location, SceneVersion, ...".
// Das ist die typsichere Alternative zu object/void*.
#[derive(Debug)]
enum Entity {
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

fn main() {
    // Wir lesen die Beispiel-Scene-Datei.
    let path = "/path/to/story/scene-104.md";
    let content = std::fs::read_to_string(path).expect("Datei konnte nicht gelesen werden");

    // Frontmatter extrahieren: alles zwischen den ersten beiden --- Zeilen.
    let frontmatter = extract_frontmatter(&content).expect("Kein Frontmatter gefunden");

    // YAML parsen. Zuerst versuchen wir es als Scene.
    // Das ist der "match"-Teil: Wir prüfen, welche Variante es ist.
    let entity = parse_entity(&frontmatter);

    // Jetzt "unboxen" wir das Enum mit match.
    match entity {
        Entity::Scene(s) => {
            println!("Es ist eine Scene!");
            println!("  id:          {}", s.common.id);
            println!("  title:       {}", s.common.title);
            println!("  focus:       {:?}", s.focus);
            println!("  characters:  {:?}", s.characters);
            println!("  location:    {:?}", s.location);
            println!("  chapter:     {:?}", s.chapter);
            println!("  timeline_after: {:?}", s.timeline_after);
            println!("  event:       {:?}", s.event);
            println!("  storylines:  {:?}", s.storylines);
        }
        Entity::Character(c) => {
            println!("Es ist ein Character!");
            println!("  id:      {}", c.common.id);
            println!("  title:   {}", c.common.title);
            println!("  role:    {:?}", c.role);
            println!("  kind:    {:?}", c.kind);
            println!("  aliases: {:?}", c.aliases);
        }
        Entity::Location(l) => {
            println!("Es ist eine Location!");
            println!("  id:     {}", l.common.id);
            println!("  title:  {}", l.common.title);
            println!("  parent: {:?}", l.parent);
        }
        Entity::SceneVersion(v) => {
            println!("Es ist eine Scene-Version!");
            println!("  id:      {}", v.common.id);
            println!("  scene:   {}", v.scene);
            println!("  label:   {}", v.label);
            println!("  status:  {}", v.status);
        }
        Entity::Story(st) => {
            println!("Es ist eine Story!");
            println!("  id:      {}", st.common.id);
            println!("  title:   {}", st.common.title);
            println!("  genre:   {}", st.genre);
            println!("  slug:    {}", st.slug);
            println!("  status:  {}", st.status);
            println!("  world_lore: {:?}", st.world_lore);
        }
        Entity::Chapter(ch) => {
            println!("Es ist ein Chapter!");
            println!("  id:     {}", ch.common.id);
            println!("  title:  {}", ch.common.title);
            println!("  order:  {:?}", ch.order);
        }
        Entity::Event(ev) => {
            println!("Es ist ein Event!");
            println!("  id:       {}", ev.common.id);
            println!("  title:    {}", ev.common.title);
            println!("  timeline_after: {:?}", ev.timeline_after);
            println!("  description: {}", ev.description);
        }
        Entity::Storyline(sl) => {
            println!("Es ist eine Storyline!");
            println!("  id:         {}", sl.common.id);
            println!("  title:      {}", sl.common.title);
            println!("  characters: {:?}", sl.characters);
            println!("  scenes:     {:?}", sl.scenes);
        }
        Entity::Concept(cn) => {
            println!("Es ist ein Concept!");
            println!("  id:     {}", cn.common.id);
            println!("  title:  {}", cn.common.title);
            println!("  kind:   {:?}", cn.kind);
        }
    }
}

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
// Das ist der "typeof"-Check, aber typsicher.
fn parse_entity(frontmatter: &str) -> Entity {
    // Zuerst den "type" auslesen, um zu wissen, welche Variante es ist.
    let common: Common = serde_yaml::from_str(frontmatter).expect("Frontmatter ist kein gültiges YAML");

    match common.entity_type.as_str() {
        "scene" => {
            let scene: Scene = serde_yaml::from_str(frontmatter).expect("Keine gültige Scene");
            Entity::Scene(scene)
        }
        "character" => {
            let character: Character = serde_yaml::from_str(frontmatter).expect("Kein gültiger Character");
            Entity::Character(character)
        }
        "location" => {
            let location: Location = serde_yaml::from_str(frontmatter).expect("Keine gültige Location");
            Entity::Location(location)
        }
        "scene-version" => {
            let version: SceneVersion = serde_yaml::from_str(frontmatter).expect("Keine gültige Scene-Version");
            Entity::SceneVersion(version)
        }
        "story" => {
            let story: Story = serde_yaml::from_str(frontmatter).expect("Keine gültige Story");
            Entity::Story(story)
        }
        "chapter" => {
            let chapter: Chapter = serde_yaml::from_str(frontmatter).expect("Kein gültiges Chapter");
            Entity::Chapter(chapter)
        }
        "event" => {
            let event: Event = serde_yaml::from_str(frontmatter).expect("Kein gültiges Event");
            Entity::Event(event)
        }
        "storyline" => {
            let storyline: Storyline = serde_yaml::from_str(frontmatter).expect("Keine gültige Storyline");
            Entity::Storyline(storyline)
        }
        "concept" => {
            let concept: Concept = serde_yaml::from_str(frontmatter).expect("Kein gültiges Concept");
            Entity::Concept(concept)
        }
        other => panic!("Unbekannter Entitätstyp: {}", other),
    }
}
