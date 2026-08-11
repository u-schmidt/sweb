use crate::model::{Character, Entity, Scene};
use serde::Serialize;
use std::collections::HashMap;

// ============ Graph ============
// Baut aus den geladenen Entitäten einen typisierten Graphen.
// 2-Pass-Ansatz:
//   Pass 1: alle Entitäten in eine HashMap<id, Entity> indexieren (Lookup).
//   Pass 2: durch jede Entität gehen, Referenz-Felder lesen, Kanten erzeugen.
// So können wir prüfen, ob eine referenzierte ID existiert (dangling reference).

// Eine gerichtete Kante: von `from` (Entitäts-ID) zu `to` (Entitäts-ID), mit einem Typ.
#[derive(Debug, Serialize)]
pub struct Edge {
    pub from: String,
    pub to: String,
    pub kind: EdgeKind,
}

// Die Art der Beziehung. Benannt nach dem Referenz-Feld, das sie erzeugt hat.
// `rename_all = "snake_case"` serialisiert z.B. TimelineAfter -> "timeline_after".
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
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

// Ein Eintrag auf der Timeline. Events sind die primären Knoten; Szenen sind
// jeweils einem Event zugeordnet (`event:`). Szenen ohne Event landen in einem
// impliziten Bucket `__unassigned`, damit die Timeline immer eine konsistente
// Baumstruktur hat.
#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TimelineItem {
    Event {
        id: String,
        title: String,
        date: String,
        description: String,
        after: String,
        importance: u8,
        category: String,
        status: String,
        scenes: Vec<SceneStub>,
    },
    UnassignedBucket {
        scenes: Vec<SceneStub>,
    },
}

// Kleiner Stub einer Szene, die unter einem Event dargestellt wird.
#[derive(Debug, Serialize)]
pub struct SceneStub {
    pub id: String,
    pub title: String,
    pub date: String,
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

    // Die Timeline: Events sind die primären Zeit-Knoten. Jede Szene hängt an
    // einem Event (explizit über `event:`). Szenen ohne Event landen im
    // impliziten `__unassigned`-Bucket.
    //
    // Die Events werden topologisch nach ihren `after:`-Ketten sortiert. Zyklen
    // (z.B. ein Event zeigt auf sich selbst) werden ignoriert; übrig gebliebene
    // Events kommen trotzdem ans Ende, damit die Timeline nie leer wird.
    pub fn full_timeline(&self) -> Vec<TimelineItem> {
        // 1. Alle Events sammeln.
        let mut event_ids: Vec<String> = Vec::new();
        for e in &self.entities {
            if let Entity::Event(ev) = e {
                event_ids.push(ev.common.id.clone());
            }
        }

        // 2. Szenen ihrem Event zuordnen (oder dem __unassigned Bucket).
        let mut scenes_by_event: HashMap<&str, Vec<SceneStub>> = HashMap::new();
        for e in &self.entities {
            if let Entity::Scene(s) = e {
                let event_id = s.event.as_deref().unwrap_or("__unassigned");
                let stub = SceneStub {
                    id: s.common.id.clone(),
                    title: s.common.title.clone(),
                    date: s.date.clone(),
                };
                scenes_by_event.entry(event_id).or_default().push(stub);
            }
        }

        // Szenen innerhalb eines Events nach ID sortieren.
        for stubs in scenes_by_event.values_mut() {
            stubs.sort_by(|a, b| a.id.cmp(&b.id));
        }

        // 3. Events topologisch nach `timeline-after` sortieren.
        let mut indegree: HashMap<&str, usize> =
            event_ids.iter().map(|n| (n.as_str(), 0)).collect();
        let mut adj: HashMap<&str, Vec<&str>> = HashMap::new();
        for e in &self.edges {
            if e.kind == EdgeKind::TimelineAfter && indegree.contains_key(e.from.as_str()) {
                // Selbstreferenzen und Kanten auf nicht-existente Events ignorieren.
                if e.from == e.to || !indegree.contains_key(e.to.as_str()) {
                    continue;
                }
                if let Some(d) = indegree.get_mut(e.from.as_str()) {
                    *d += 1;
                }
                adj.entry(e.to.as_str()).or_default().push(e.from.as_str());
            }
        }

        let mut queue: Vec<&str> = indegree
            .iter()
            .filter(|(_, &d)| d == 0)
            .map(|(&id, _)| id)
            .collect();
        queue.sort();
        let mut order: Vec<&str> = Vec::new();
        while let Some(id) = queue.pop() {
            order.push(id);
            if let Some(nexts) = adj.get(id) {
                for &n in nexts {
                    let d = indegree.get_mut(n).unwrap();
                    *d -= 1;
                    if *d == 0 {
                        queue.push(n);
                    }
                }
            }
        }

        // 4. Übrig gebliebene Events (Zyklus-Rest) alphabetisch ans Ende hängen,
        //    damit die Timeline nie leer wird.
        let mut remaining: Vec<&str> = indegree
            .iter()
            .filter(|(_, &d)| d > 0)
            .map(|(&id, _)| id)
            .collect();
        remaining.sort();
        order.append(&mut remaining);

        // 5. In TimelineItems umwandeln.
        let mut result: Vec<TimelineItem> = order
            .into_iter()
            .filter_map(|id| match self.entity_by_id(id) {
                Some(Entity::Event(ev)) => {
                    let scenes = scenes_by_event.remove(id).unwrap_or_default();
                    Some(TimelineItem::Event {
                        id: ev.common.id.clone(),
                        title: ev.common.title.clone(),
                        date: ev.date.clone(),
                        description: ev.description.clone(),
                        after: ev.timeline_after.clone().unwrap_or_default(),
                        importance: ev.importance.unwrap_or(3),
                        category: ev.category.clone().unwrap_or_default(),
                        status: ev.common.status.clone(),
                        scenes,
                    })
                }
                _ => None,
            })
            .collect();

        // 6. Unzugeordnete Szenen am Ende anhängen.
        if let Some(unassigned) = scenes_by_event.remove("__unassigned") {
            if !unassigned.is_empty() {
                result.push(TimelineItem::UnassignedBucket { scenes: unassigned });
            }
        }

        result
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
        // Story, Character, Concept, Document haben aktuell keine Graph-Referenz-Felder.
        Entity::Story(_) | Entity::Character(_) | Entity::Concept(_) | Entity::Document(_) => {}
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

// ============ Tests ============
// Baut aus Frontmatter-Strings einen Graphen. Die Strings bilden die echte
// `_beispiel/`-Struktur nach, sind aber eingebettet (portabel Mac + Docker).

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parser::parse_entity;

    // Baut einen Graphen aus einer Liste von Frontmatter-Strings.
    fn graph_from(frontmatters: &[&str]) -> Graph {
        let entities: Vec<Entity> = frontmatters
            .iter()
            .map(|fm| parse_entity(fm).expect("Test-Frontmatter muss parsen"))
            .collect();
        build_graph(entities)
    }

    // Die Beispiel-Entitäten, die die `_beispiel/`-Dateien nachbilden.
    fn beispiel_scene() -> &'static str {
        "type: scene\n\
         id: scene-104\n\
         title: Treffen in der Hafenbar\n\
         focus: tom\n\
         characters: [tom, felix]\n\
         location: hafenbar\n\
         chapter: kap-1\n\
         timeline-after: scene-103\n\
         event: stadtrat-treffen\n\
         storylines: [tom-arc]\n"
    }
    fn beispiel_tom() -> &'static str {
        "type: character\nid: tom\ntitle: Tom\n"
    }
    fn beispiel_felix() -> &'static str {
        "type: character\nid: felix\ntitle: Felix\n"
    }
    fn beispiel_hafenbar() -> &'static str {
        "type: location\nid: hafenbar\ntitle: Hafenbar\nparent: null\n"
    }
    fn beispiel_kap1() -> &'static str {
        "type: chapter\nid: kap-1\ntitle: Kapitel 1\norder: [scene-104]\n"
    }
    fn beispiel_event() -> &'static str {
        "type: event\nid: stadtrat-treffen\ntitle: Treffen\ntimeline-after: raid\n"
    }
    fn beispiel_storyline() -> &'static str {
        "type: storyline\nid: tom-arc\ntitle: Tom-Arc\ncharacters: [tom, felix, ray]\nscenes: [scene-104]\n"
    }
    fn beispiel_version() -> &'static str {
        "type: scene-version\nid: v1\nscene: scene-104\nlabel: Erster Entwurf\n"
    }

    // ============ Kanten-Erzeugung ============

    #[test]
    fn scene_erzeugt_alle_kanten() {
        let g = graph_from(&[
            beispiel_scene(),
            beispiel_tom(),
            beispiel_felix(),
            beispiel_hafenbar(),
            beispiel_kap1(),
            beispiel_event(),
            beispiel_storyline(),
        ]);
        // 7 Kanten von der Scene: focus, present(tom), present(felix),
        // located, in_chapter, marks, belongs_to. timeline-after (scene-103)
        // ist dangling und wird NICHT als Kante erzeugt.
        let scene_edges: Vec<&Edge> = g
            .edges
            .iter()
            .filter(|e| e.from == "scene-104")
            .collect();
        assert_eq!(scene_edges.len(), 7);

        let kinds: Vec<EdgeKind> = scene_edges.iter().map(|e| e.kind).collect();
        assert!(kinds.contains(&EdgeKind::Focus));
        assert!(kinds.contains(&EdgeKind::Present));
        assert!(kinds.contains(&EdgeKind::Located));
        assert!(kinds.contains(&EdgeKind::InChapter));
        assert!(kinds.contains(&EdgeKind::Marks));
        assert!(kinds.contains(&EdgeKind::BelongsTo));
    }

    #[test]
    fn storyline_erzeugt_has_character_und_has_scene() {
        let g = graph_from(&[beispiel_storyline(), beispiel_tom(), beispiel_felix(), beispiel_scene()]);
        // tom-arc -> tom, felix (ray ist dangling), scene-104
        let sl_edges: Vec<&Edge> = g
            .edges
            .iter()
            .filter(|e| e.from == "tom-arc")
            .collect();
        assert_eq!(sl_edges.len(), 3);
        assert!(sl_edges.iter().any(|e| e.kind == EdgeKind::HasCharacter && e.to == "tom"));
        assert!(sl_edges.iter().any(|e| e.kind == EdgeKind::HasCharacter && e.to == "felix"));
        assert!(sl_edges.iter().any(|e| e.kind == EdgeKind::HasScene && e.to == "scene-104"));
    }

    #[test]
    fn version_erzeugt_version_of_kante() {
        let g = graph_from(&[beispiel_version(), beispiel_scene()]);
        let v_edges: Vec<&Edge> = g.edges.iter().filter(|e| e.from == "v1").collect();
        assert_eq!(v_edges.len(), 1);
        assert_eq!(v_edges[0].kind, EdgeKind::VersionOf);
        assert_eq!(v_edges[0].to, "scene-104");
    }

    #[test]
    fn chapter_erzeugt_orders_kante() {
        let g = graph_from(&[beispiel_kap1(), beispiel_scene()]);
        let ch_edges: Vec<&Edge> = g.edges.iter().filter(|e| e.from == "kap-1").collect();
        assert_eq!(ch_edges.len(), 1);
        assert_eq!(ch_edges[0].kind, EdgeKind::Orders);
        assert_eq!(ch_edges[0].to, "scene-104");
    }

    #[test]
    fn location_parent_erzeugt_child_of_kante() {
        let g = graph_from(&[
            "type: location\nid: lager\ntitle: Lager\nparent: hafenbar\n",
            beispiel_hafenbar(),
        ]);
        let l_edges: Vec<&Edge> = g.edges.iter().filter(|e| e.from == "lager").collect();
        assert_eq!(l_edges.len(), 1);
        assert_eq!(l_edges[0].kind, EdgeKind::ChildOf);
        assert_eq!(l_edges[0].to, "hafenbar");
    }

    // ============ Dangling References ============

    #[test]
    fn dangling_reference_erzeugt_keine_kante() {
        // scene-104 referenziert scene-103 (existiert nicht) und event raid (existiert nicht).
        let g = graph_from(&[beispiel_scene(), beispiel_tom(), beispiel_felix()]);
        // Keine TimelineAfter-Kante, weil scene-103 nicht existiert.
        assert!(!g.edges.iter().any(|e| e.kind == EdgeKind::TimelineAfter));
        // Keine Marks-Kante, weil event stadtrat-treffen nicht existiert.
        assert!(!g.edges.iter().any(|e| e.kind == EdgeKind::Marks));
    }

    // ============ Lookup-Methoden ============

    #[test]
    fn entity_by_id_findet_entitaet() {
        let g = graph_from(&[beispiel_tom()]);
        assert!(g.entity_by_id("tom").is_some());
        assert!(g.entity_by_id("gibt-es-nicht").is_none());
    }

    #[test]
    fn character_by_id_nur_fuer_characters() {
        let g = graph_from(&[beispiel_tom(), beispiel_scene()]);
        assert!(g.character_by_id("tom").is_some());
        // scene-104 ist eine Scene, kein Character.
        assert!(g.character_by_id("scene-104").is_none());
    }

    // ============ Abfragen ============

    #[test]
    fn scenes_with_character_dedupliziert() {
        // tom ist Fokus UND in characters -> Scene darf nur einmal kommen.
        let g = graph_from(&[beispiel_scene(), beispiel_tom(), beispiel_felix()]);
        let scenes = g.scenes_with_character("tom");
        assert_eq!(scenes.len(), 1);
        assert_eq!(scenes[0].common.id, "scene-104");
    }

    #[test]
    fn scenes_with_character_leer_wenn_nicht_anwesend() {
        let g = graph_from(&[beispiel_scene(), beispiel_tom(), beispiel_felix()]);
        // ray ist in keiner Scene.
        assert!(g.scenes_with_character("ray").is_empty());
    }

    #[test]
    fn scenes_in_chapter_findet_szenen() {
        let g = graph_from(&[beispiel_scene(), beispiel_kap1()]);
        let scenes = g.scenes_in_chapter("kap-1");
        assert_eq!(scenes.len(), 1);
        assert_eq!(scenes[0].common.id, "scene-104");
    }

    #[test]
    fn scenes_in_storyline_findet_szenen() {
        let g = graph_from(&[beispiel_scene(), beispiel_storyline()]);
        let scenes = g.scenes_in_storyline("tom-arc");
        assert_eq!(scenes.len(), 1);
        assert_eq!(scenes[0].common.id, "scene-104");
    }

    #[test]
    fn timeline_folgt_kette_chronologisch() {
        // scene-101 <- scene-102 <- scene-103 <- scene-104 (jeweils timeline-after)
        let s1 = "type: scene\nid: scene-101\ntitle: S1\n";
        let s2 = "type: scene\nid: scene-102\ntitle: S2\ntimeline-after: scene-101\n";
        let s3 = "type: scene\nid: scene-103\ntitle: S3\ntimeline-after: scene-102\n";
        let s4 = "type: scene\nid: scene-104\ntitle: S4\ntimeline-after: scene-103\n";
        let g = graph_from(&[s1, s2, s3, s4]);

        let timeline = g.timeline("scene-104");
        let ids: Vec<&str> = timeline.iter().map(|s| s.common.id.as_str()).collect();
        // Älteste zuerst, Start-Scene zuletzt.
        assert_eq!(ids, vec!["scene-101", "scene-102", "scene-103", "scene-104"]);
    }

    #[test]
    fn timeline_mit_dangling_vorgaenger() {
        // scene-104 referenziert scene-103, das nicht existiert.
        // timeline() darf nicht crashen und gibt nur die Start-Scene zurück.
        let g = graph_from(&[beispiel_scene()]);
        let timeline = g.timeline("scene-104");
        assert_eq!(timeline.len(), 1);
        assert_eq!(timeline[0].common.id, "scene-104");
    }

    // ============ Timeline (Events mit Szenen als Kindern) ============

    #[test]
    fn full_timeline_gruppiert_szenen_unter_events() {
        // raid (event) <- stadtrat-treffen (event)
        // scene-104 ist an stadtrat-treffen gekoppelt.
        let raid = "type: event\nid: raid\ntitle: Raid\n";
        let ev = "type: event\nid: stadtrat-treffen\ntitle: Treffen durch den Stadtrat\ntimeline-after: raid\n";
        let scene = "type: scene\nid: scene-104\ntitle: Treffen\nevent: stadtrat-treffen\n";
        let g = graph_from(&[raid, ev, scene]);
        let tl = g.full_timeline();

        assert_eq!(tl.len(), 2);
        match &tl[0] {
            TimelineItem::Event { id, .. } => assert_eq!(id, "raid"),
            _ => panic!("erwartet Event"),
        }
        match &tl[1] {
            TimelineItem::Event { id, scenes, .. } => {
                assert_eq!(id, "stadtrat-treffen");
                assert_eq!(scenes.len(), 1);
                assert_eq!(scenes[0].id, "scene-104");
            }
            _ => panic!("erwartet Event"),
        }
    }

    #[test]
    fn full_timeline_ignoriert_selbstreferenz_und_zyklen() {
        let ev = "type: event\nid: loop-event\ntitle: Loop\ntimeline-after: loop-event\n";
        let g = graph_from(&[ev]);
        let tl = g.full_timeline();
        assert_eq!(tl.len(), 1);
        match &tl[0] {
            TimelineItem::Event { id, .. } => assert_eq!(id, "loop-event"),
            _ => panic!("erwartet Event"),
        }
    }

    #[test]
    fn full_timeline_unzugeordnete_szenen_am_ende() {
        let s1 = "type: scene\nid: scene-101\ntitle: S1\n";
        let s2 = "type: scene\nid: scene-102\ntitle: S2\n";
        let g = graph_from(&[s1, s2]);
        let tl = g.full_timeline();

        assert_eq!(tl.len(), 1);
        match &tl[0] {
            TimelineItem::UnassignedBucket { scenes } => {
                let ids: Vec<&str> = scenes.iter().map(|s| s.id.as_str()).collect();
                assert_eq!(ids, vec!["scene-101", "scene-102"]);
            }
            _ => panic!("erwartet UnassignedBucket"),
        }
    }

    #[test]
    fn full_timeline_behaelt_date_label() {
        let ev = "type: event\nid: raid\ntitle: Raid\ndate: 2024-05-04\n";
        let g = graph_from(&[ev]);
        let tl = g.full_timeline();
        match &tl[0] {
            TimelineItem::Event { date, .. } => assert_eq!(date, "2024-05-04"),
            _ => panic!("erwartet Event"),
        }
    }

    #[test]
    fn full_timeline_uebernimmt_importance() {
        let ev = "type: event\nid: raid\ntitle: Raid\nimportance: 5\n";
        let g = graph_from(&[ev]);
        let tl = g.full_timeline();
        match &tl[0] {
            TimelineItem::Event { importance, .. } => assert_eq!(*importance, 5),
            _ => panic!("erwartet Event"),
        }
    }

    #[test]
    fn full_timeline_uebernimmt_category() {
        let ev = "type: event\nid: raid\ntitle: Raid\ncategory: Politik\n";
        let g = graph_from(&[ev]);
        let tl = g.full_timeline();
        match &tl[0] {
            TimelineItem::Event { category, .. } => assert_eq!(category, "Politik"),
            _ => panic!("erwartet Event"),
        }
    }

    #[test]
    fn full_timeline_category_default_ist_leer() {
        let ev = "type: event\nid: raid\ntitle: Raid\n";
        let g = graph_from(&[ev]);
        let tl = g.full_timeline();
        match &tl[0] {
            TimelineItem::Event { category, .. } => assert_eq!(category, ""),
            _ => panic!("erwartet Event"),
        }
    }

    #[test]
    fn full_timeline_importance_default_ist_mittel() {
        // Kein `importance:`-Feld -> mittlere Wichtigkeit (3) als Default.
        let ev = "type: event\nid: raid\ntitle: Raid\n";
        let g = graph_from(&[ev]);
        let tl = g.full_timeline();
        match &tl[0] {
            TimelineItem::Event { importance, .. } => assert_eq!(*importance, 3),
            _ => panic!("erwartet Event"),
        }
    }
}
