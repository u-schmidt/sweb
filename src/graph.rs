use crate::model::{Character, Entity, Scene};
use std::collections::HashMap;

// ============ Graph ============
// Baut aus den geladenen Entitäten einen typisierten Graphen.
// 2-Pass-Ansatz:
//   Pass 1: alle Entitäten in eine HashMap<id, Entity> indexieren (Lookup).
//   Pass 2: durch jede Entität gehen, Referenz-Felder lesen, Kanten erzeugen.
// So können wir prüfen, ob eine referenzierte ID existiert (dangling reference).

// Eine gerichtete Kante: von `from` (Entitäts-ID) zu `to` (Entitäts-ID), mit einem Typ.
#[derive(Debug)]
pub struct Edge {
    pub from: String,
    pub to: String,
    pub kind: EdgeKind,
}

// Die Art der Beziehung. Benannt nach dem Referenz-Feld, das sie erzeugt hat.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum EdgeKind {
    Focus,        // Scene.focus -> Character
    Present,      // Scene.characters -> Character
    Located,      // Scene.location -> Location
    InChapter,    // Scene.chapter -> Chapter
    TimelineAfter,// Scene/Event.timeline_after -> Vorgänger
    Marks,        // Scene.event -> Event
    BelongsTo,    // Scene.storylines -> Storyline
    VersionOf,    // SceneVersion.scene -> Scene
    ChildOf,      // Location.parent -> Location
    Orders,       // Chapter.order -> Scene
    HasCharacter, // Storyline.characters -> Character
    HasScene,     // Storyline.scenes -> Scene
}

// Der fertige Graph: alle Knoten (Entitäten) + alle Kanten.
#[derive(Debug)]
pub struct Graph {
    pub entities: Vec<Entity>,
    pub edges: Vec<Edge>,
}

impl Graph {
    // Löst eine ID zu einer Entität auf. None, wenn die ID nicht existiert.
    // Das kapselt den HashMap-Lookup, damit Aufrufer nicht selbst suchen müssen.
    pub fn entity_by_id(&self, id: &str) -> Option<&Entity> {
        self.entities.iter().find(|e| e.id() == id)
    }

    // Löst eine ID zu einem Character auf. None, wenn die ID nicht existiert
    // ODER die Entität kein Character ist. Bequemer als entity_by_id + match.
    pub fn character_by_id(&self, id: &str) -> Option<&Character> {
        match self.entity_by_id(id) {
            Some(Entity::Character(c)) => Some(c),
            _ => None,
        }
    }

    // Alle Szenen, in denen der Character mit `id` vorkommt — als Fokus ODER anwesend.
    // Nutzt die Kanten: Focus (Scene -> Character) und Present (Scene -> Character).
    // Dedupliziert: Eine Scene kann über beide Kanten verbunden sein (focus + characters),
    // soll aber nur einmal zurückkommen.
    pub fn scenes_with_character(&self, character_id: &str) -> Vec<&Scene> {
        let mut seen = std::collections::HashSet::new();
        self.edges
            .iter()
            .filter(|e| {
                e.to == character_id && (e.kind == EdgeKind::Focus || e.kind == EdgeKind::Present)
            })
            .filter_map(|e| match self.entity_by_id(&e.from) {
                Some(Entity::Scene(s)) => Some(s),
                _ => None,
            })
            .filter(|s| seen.insert(s.common.id.clone()))
            .collect()
    }

    // Alle Szenen, die in einem Chapter liegen (über die InChapter-Kante).
    pub fn scenes_in_chapter(&self, chapter_id: &str) -> Vec<&Scene> {
        self.edges
            .iter()
            .filter(|e| e.to == chapter_id && e.kind == EdgeKind::InChapter)
            .filter_map(|e| match self.entity_by_id(&e.from) {
                Some(Entity::Scene(s)) => Some(s),
                _ => None,
            })
            .collect()
    }

    // Alle Szenen einer Storyline (über die BelongsTo-Kante).
    pub fn scenes_in_storyline(&self, storyline_id: &str) -> Vec<&Scene> {
        self.edges
            .iter()
            .filter(|e| e.to == storyline_id && e.kind == EdgeKind::BelongsTo)
            .filter_map(|e| match self.entity_by_id(&e.from) {
                Some(Entity::Scene(s)) => Some(s),
                _ => None,
            })
            .collect()
    }

    // Die Timeline einer Scene: folgt der TimelineAfter-Kette rückwärts.
    // Gibt die Szenen in chronologischer Reihenfolge zurück (älteste zuerst).
    pub fn timeline(&self, scene_id: &str) -> Vec<&Scene> {
        let mut result = Vec::new();
        let mut current = scene_id;
        // Erst die Kette rückwärts sammeln (bis zum Anfang).
        let mut chain = Vec::new();
        while let Some(prev) = self.timeline_after(current) {
            chain.push(prev);
            current = prev;
        }
        // Dann umdrehen, damit älteste zuerst kommt.
        for id in chain.iter().rev() {
            if let Some(Entity::Scene(s)) = self.entity_by_id(id) {
                result.push(s);
            }
        }
        // Die Start-Scene selbst anhängen.
        if let Some(Entity::Scene(s)) = self.entity_by_id(scene_id) {
            result.push(s);
        }
        result
    }

    // Der direkte Vorgänger einer Scene/Event auf der Timeline (TimelineAfter-Kante).
    fn timeline_after(&self, id: &str) -> Option<&str> {
        self.edges
            .iter()
            .find(|e| e.from == id && e.kind == EdgeKind::TimelineAfter)
            .map(|e| e.to.as_str())
    }
}

// Baut den Graphen aus einer Liste von Entitäten (2-Pass).
pub fn build_graph(entities: Vec<Entity>) -> Graph {
    // Pass 1: Index für den Lookup.
    let index: HashMap<&str, &Entity> = entities
        .iter()
        .map(|e| (e.id(), e))
        .collect();

    // Pass 2: Kanten erzeugen.
    let mut edges = Vec::new();
    for entity in &entities {
        collect_edges(entity, &index, &mut edges);
    }

    Graph { entities, edges }
}

// Liest die Referenz-Felder einer Entität und erzeugt die zugehörigen Kanten.
// Referenzen, die ins Leere zeigen (dangling), werden gemeldet statt zu crashen.
fn collect_edges<'a>(
    entity: &'a Entity,
    index: &HashMap<&str, &Entity>,
    edges: &mut Vec<Edge>,
) {
    let from = entity.id().to_string();

    match entity {
        Entity::Scene(s) => {
            add_opt(&from, s.focus.as_deref(), EdgeKind::Focus, index, edges);
            add_many(&from, &s.characters, EdgeKind::Present, index, edges);
            add_opt(&from, s.location.as_deref(), EdgeKind::Located, index, edges);
            add_opt(&from, s.chapter.as_deref(), EdgeKind::InChapter, index, edges);
            add_opt(&from, s.timeline_after.as_deref(), EdgeKind::TimelineAfter, index, edges);
            add_opt(&from, s.event.as_deref(), EdgeKind::Marks, index, edges);
            add_many(&from, &s.storylines, EdgeKind::BelongsTo, index, edges);
        }
        Entity::SceneVersion(v) => {
            add(&from, &v.scene, EdgeKind::VersionOf, index, edges);
        }
        Entity::Location(l) => {
            add_opt(&from, l.parent.as_deref(), EdgeKind::ChildOf, index, edges);
        }
        Entity::Chapter(ch) => {
            add_many(&from, &ch.order, EdgeKind::Orders, index, edges);
        }
        Entity::Event(ev) => {
            add_opt(&from, ev.timeline_after.as_deref(), EdgeKind::TimelineAfter, index, edges);
        }
        Entity::Storyline(sl) => {
            add_many(&from, &sl.characters, EdgeKind::HasCharacter, index, edges);
            add_many(&from, &sl.scenes, EdgeKind::HasScene, index, edges);
        }
        // Story, Character, Concept haben aktuell keine Graph-Referenz-Felder.
        Entity::Story(_) | Entity::Character(_) | Entity::Concept(_) => {}
    }
}

// Fügt eine Kante hinzu, wenn `to` existiert; meldet sonst eine dangling reference.
fn add(
    from: &str,
    to: &str,
    kind: EdgeKind,
    index: &HashMap<&str, &Entity>,
    edges: &mut Vec<Edge>,
) {
    if index.contains_key(to) {
        edges.push(Edge { from: from.to_string(), to: to.to_string(), kind });
    } else {
        eprintln!("Dangling reference: {from} -> {to} ({kind:?})");
    }
}

// Wie `add`, aber für optionale Referenzen (None = keine Kante).
fn add_opt(
    from: &str,
    to: Option<&str>,
    kind: EdgeKind,
    index: &HashMap<&str, &Entity>,
    edges: &mut Vec<Edge>,
) {
    if let Some(to) = to {
        add(from, to, kind, index, edges);
    }
}

// Wie `add`, aber für Listen von Referenzen.
fn add_many(
    from: &str,
    tos: &[String],
    kind: EdgeKind,
    index: &HashMap<&str, &Entity>,
    edges: &mut Vec<Edge>,
) {
    for to in tos {
        add(from, to, kind, index, edges);
    }
}
