use crate::model::{Character, Entity, Event, Scene};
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
    // Freitext-Beschriftung — bisher nur für `Relationship` gesetzt (z.B.
    // "Mentor von"); alle anderen Kantentypen haben feste, generische Labels
    // in der UI (i18n contextLinks) und brauchen das nicht.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    // Beschriftung aus Sicht von `to` statt `from` (nur `Relationship`,
    // optional — siehe Relationship::reverse_label in model.rs). Die UI
    // wählt je nach Blickrichtung `label` oder `reverse_label`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reverse_label: Option<String>,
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
    VersionOf,    // SceneVersion.scene -> Scene
    ChildOf,      // Location.parent -> Location
    Orders,       // Chapter.order -> Scene
    Relationship, // Character.relationships -> Character (benannte Beziehung)
}

// Der fertige Graph: alle Knoten (Entitäten) + alle Kanten.
#[derive(Debug, Default)]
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
    // #2: Eine Szene ohne Event, die als eigener Knoten auf der Timeline-Achse
    // erscheint — nicht im __unassigned-Bucket, sondern an ihrer chronologischen
    // Position innerhalb der Event-Kette (ihr timeline-after kann auf ein Event
    // oder eine andere standalone-Szene zeigen).
    StandaloneScene {
        id: String,
        title: String,
        date: String,
        after: String,
        status: String,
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

// Ein erkanntes Problem in der relativen "timeline-after"-Verkettung (siehe
// Graph::validate_timeline). Rein diagnostisch — ändert nichts an den
// Dateien, zeigt nur an, wo `full_timeline()` heute schweigend eine
// Entscheidung trifft, die eigentlich dem Nutzer gehört.
//
// Zwei Schweregrade, bewusst unterschieden (siehe reale Daten beim Bauen
// dieser Funktion): `DanglingPredecessor` zeigt auf eine ID, die nirgendwo
// mehr existiert — akut, kann die Sortierung tatsächlich verfälschen.
// `IneffectivePredecessor` zeigt auf eine echte, existierende Entität, die in
// diesem Ordnungskontext nur nicht zählt (z.B. eine Szene mit `event:`, deren
// `timeline-after` auf eine Szene eines ANDEREN Events zeigt) — harmlos für
// die heutige Sortierung (das jeweilige Event hat seine eigene, korrekte
// Kette), aber irreführende Altlast: das UI-Feld sieht gesetzt/wirksam aus,
// ist es aber nicht.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum TimelineIssueKind {
    Fork,
    DanglingPredecessor,
    IneffectivePredecessor,
}

#[derive(Debug, Clone, Serialize)]
pub struct TimelineIssue {
    pub node_id: String,
    pub node_title: String,
    pub kind: TimelineIssueKind,
    pub predecessor_id: String,
    // Nur bei Fork: die anderen Knoten-IDs, die denselben Vorgänger
    // beanspruchen — damit die UI alle Beteiligten auf einmal zeigen kann.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub conflicts_with: Vec<String>,
}

// Gemeinsame Prüfung für einen Ordnungskontext (siehe validate_timeline):
// `nodes` sind (id, title, timeline_after)-Tripel, `valid_ids` die Menge der
// IDs, die in DIESEM Kontext als Vorgänger zählen (z.B. nur Geschwister-
// Szenen desselben Events, oder nur Events + eigenständige Szenen). `all_ids`
// sind ALLE Entitäts-IDs im Graphen — unterscheidet "existiert nirgendwo"
// (Dangling) von "existiert, zählt hier nur nicht" (Ineffective).
fn collect_chain_issues(
    nodes: &[(String, String, Option<String>)],
    valid_ids: &std::collections::HashSet<String>,
    all_ids: &std::collections::HashSet<String>,
    issues: &mut Vec<TimelineIssue>,
) {
    let mut children_by_pred: HashMap<String, Vec<(String, String)>> = HashMap::new();
    for (id, title, pred) in nodes {
        let Some(pred) = pred else { continue };
        if pred == id || !valid_ids.contains(pred) {
            let kind = if pred != id && all_ids.contains(pred) {
                TimelineIssueKind::IneffectivePredecessor
            } else {
                TimelineIssueKind::DanglingPredecessor
            };
            issues.push(TimelineIssue {
                node_id: id.clone(),
                node_title: title.clone(),
                kind,
                predecessor_id: pred.clone(),
                conflicts_with: vec![],
            });
            continue;
        }
        children_by_pred
            .entry(pred.clone())
            .or_default()
            .push((id.clone(), title.clone()));
    }
    for (pred, children) in &children_by_pred {
        if children.len() < 2 {
            continue;
        }
        let ids: Vec<String> = children.iter().map(|(id, _)| id.clone()).collect();
        for (id, title) in children {
            issues.push(TimelineIssue {
                node_id: id.clone(),
                node_title: title.clone(),
                kind: TimelineIssueKind::Fork,
                predecessor_id: pred.clone(),
                conflicts_with: ids.iter().filter(|other| *other != id).cloned().collect(),
            });
        }
    }
}

impl Graph {
    // Löst eine ID zu einer Entität auf. None, wenn die ID nicht existiert.
    // Das kapselt den HashMap-Lookup, damit Aufrufer nicht selbst suchen müssen.
    pub fn entity_by_id(&self, id: &str) -> Option<&Entity> {
        self.entities.iter().find(|e| e.has_id(id))
    }

    // Löst eine ID zu einem Event auf, ignoriert dabei Treffer anderer Typen.
    // Für full_timeline() gebraucht: `entity_by_id` gibt den ERSTEN Treffer
    // gleich welchen Typs zurück, was bei einer Id-Kollision über Typen
    // hinweg (z.B. ein Kapitel und ein Event mit demselben auto-generierten
    // Slug) das falsche Ergebnis liefern kann. Chapter/Event/generische
    // Entitäten bekommen (anders als Scenes, siehe create_scene) keinen
    // Typ-Präfix in die Id selbst gebacken, ein Slug-Zusammenstoß ist also
    // möglich — full_timeline() muss trotzdem das richtige Event finden statt
    // eine nicht-Event/nicht-Scene-Entität stillschweigend zu verwerfen.
    fn event_by_id(&self, id: &str) -> Option<&Event> {
        self.entities.iter().find_map(|e| match e {
            Entity::Event(ev) if ev.common.id == id => Some(ev),
            _ => None,
        })
    }

    // Analog zu event_by_id, für Scenes (full_timeline()'s standalone-Szenen).
    fn scene_by_id_strict(&self, id: &str) -> Option<&Scene> {
        self.entities.iter().find_map(|e| match e {
            Entity::Scene(s) if s.common.id == id => Some(s),
            _ => None,
        })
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

    // Validiert die relative "timeline-after"-Verkettung. Die folgenden
    // Fehler können die von full_timeline() berechnete Reihenfolge verändern:
    //
    //   - Fork: zwei (oder mehr) Knoten beanspruchen denselben Vorgänger.
    //     full_timeline löst das über Iterations-/Datums-Reihenfolge auf —
    //     eine Entscheidung, die niemand bewusst getroffen hat.
    //   - IneffectivePredecessor: `timeline-after` zeigt auf eine ID, die in
    //     diesem Ordnungskontext gar nicht zählt — existiert nicht (mehr),
    //     oder gehört (bei einer Event-Szene) zu einem anderen Event.
    //     full_timeline ignoriert das schweigend; die Szene/das Event rutscht
    //     kommentarlos an eine andere Position, ohne dass irgendwo sichtbar
    //     wird, dass die eigentlich gesetzte Reihenfolge verloren ging.
    //
    // Bewusst rein lesend/zusätzlich: keine Modell- oder Speicher-Änderung,
    // keine Migration bestehender Dateien — die Entscheidung war "was fehlt,
    // ist Validierung, nicht eine andere Repräsentation".
    pub fn validate_timeline(&self) -> Vec<TimelineIssue> {
        let mut issues = Vec::new();
        let all_ids: std::collections::HashSet<String> =
            self.entities.iter().filter(|e| e.scene_of_text().is_none()).map(|e| e.id().to_string()).collect();

        // ---- Kontext 1: Events + eigenständige (event-lose) Szenen — dieselbe
        // Knotenmenge wie `all_node_ids` in full_timeline. ----
        let mut top_ids: std::collections::HashSet<String> = std::collections::HashSet::new();
        for e in &self.entities {
            match e {
                Entity::Event(ev) => {
                    top_ids.insert(ev.common.id.clone());
                }
                Entity::Scene(s) if s.event.is_none() => {
                    top_ids.insert(s.common.id.clone());
                }
                _ => {}
            }
        }
        // Wie in full_timeline: ein Vorgänger, der eine Szene INNERHALB eines
        // Events ist, zählt auf der Achse als "nach diesem Event" — wirksam,
        // und für die Gabelungs-Erkennung derselbe Platz wie das Event selbst.
        let owning_event: HashMap<String, String> = self
            .entities
            .iter()
            .filter_map(|e| match e {
                Entity::Scene(s) => s
                    .event
                    .as_ref()
                    .filter(|ev| top_ids.contains(*ev))
                    .map(|ev| (s.common.id.clone(), ev.clone())),
                _ => None,
            })
            .collect();
        let resolve = |pred: &Option<String>| {
            pred.as_ref().map(|p| owning_event.get(p).cloned().unwrap_or_else(|| p.clone()))
        };
        let mut top_nodes: Vec<(String, String, Option<String>)> = Vec::new();
        for e in &self.entities {
            match e {
                Entity::Event(ev) => top_nodes.push((
                    ev.common.id.clone(),
                    ev.common.title.clone(),
                    resolve(&ev.timeline_after),
                )),
                Entity::Scene(s) if s.event.is_none() => top_nodes.push((
                    s.common.id.clone(),
                    s.common.title.clone(),
                    resolve(&s.timeline_after),
                )),
                _ => {}
            }
        }
        collect_chain_issues(&top_nodes, &top_ids, &all_ids, &mut issues);

        // ---- Kontext 2: Szenen innerhalb desselben Events — eigene
        // Unterkette, unabhängig von Kontext 1 (siehe full_timeline). ----
        let mut scenes_by_event: HashMap<String, Vec<(String, String, Option<String>)>> =
            HashMap::new();
        for e in &self.entities {
            if let Entity::Scene(s) = e {
                if let Some(event_id) = &s.event {
                    scenes_by_event.entry(event_id.clone()).or_default().push((
                        s.common.id.clone(),
                        s.common.title.clone(),
                        s.timeline_after.clone(),
                    ));
                }
            }
        }
        for scenes in scenes_by_event.values() {
            let ids_in_group: std::collections::HashSet<String> =
                scenes.iter().map(|(id, _, _)| id.clone()).collect();
            collect_chain_issues(scenes, &ids_in_group, &all_ids, &mut issues);
        }

        issues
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

        // 2. Szenen aufteilen in drei Gruppen:
        //    a) mit Event → unter ihr Event gruppieren
        //    b) ohne Event, aber mit timeline-after → eigene Timeline-Knoten (#2)
        //    c) ohne Event und ohne timeline-after → __unassigned Bucket
        let mut scenes_by_event: HashMap<&str, Vec<SceneStub>> = HashMap::new();
        let mut standalone_ids: Vec<String> = Vec::new();
        for e in &self.entities {
            if let Entity::Scene(s) = e {
                match s.event.as_deref() {
                    Some(event_id) => {
                        let stub = SceneStub {
                            id: s.common.id.clone(),
                            title: s.common.title.clone(),
                            date: s.date.clone(),
                        };
                        scenes_by_event.entry(event_id).or_default().push(stub);
                    }
                    None => {
                        if s.timeline_after.is_some() {
                            // #2: Scene ohne Event, mit timeline-after → eigener Knoten
                            standalone_ids.push(s.common.id.clone());
                        } else {
                            // Truly unassigned — kein Event, keine Kette
                            let stub = SceneStub {
                                id: s.common.id.clone(),
                                title: s.common.title.clone(),
                                date: s.date.clone(),
                            };
                            scenes_by_event
                                .entry("__unassigned")
                                .or_default()
                                .push(stub);
                        }
                    }
                }
            }
        }

        // #1: Szenen innerhalb eines Events nach ihrer eigenen timeline-after-
        // Kette sortieren (Scene→Scene-Kanten innerhalb derselben Event-
        // Gruppe), nicht alphabetisch nach ID. Die chronologische Wahrheit
        // der Szenen unter einem Event bestimmt die Reihenfolge — "Tom
        // erlebt es vor Ben" etc. Szenen ohne Kante: alphabetischer Fallback.
        for stubs in scenes_by_event.values_mut() {
            if stubs.len() <= 1 {
                continue;
            }
            let scene_ids: std::collections::HashSet<&str> =
                stubs.iter().map(|s| s.id.as_str()).collect();
            let mut s_indegree: HashMap<&str, usize> =
                stubs.iter().map(|s| (s.id.as_str(), 0)).collect();
            let mut s_adj: HashMap<&str, Vec<&str>> = HashMap::new();
            for e in &self.edges {
                if e.kind == EdgeKind::TimelineAfter
                    && scene_ids.contains(e.from.as_str())
                    && scene_ids.contains(e.to.as_str())
                    && e.from != e.to
                {
                    if let Some(d) = s_indegree.get_mut(e.from.as_str()) {
                        *d += 1;
                    }
                    s_adj.entry(e.to.as_str()).or_default().push(e.from.as_str());
                }
            }
            let mut s_queue: Vec<&str> = s_indegree
                .iter()
                .filter(|(_, &d)| d == 0)
                .map(|(&id, _)| id)
                .collect();
            s_queue.sort();
            s_queue.reverse(); // pop() nimmt vom Ende → aufsteigend (älteste/erste zuerst)
            let mut s_order: Vec<&str> = Vec::new();
            while let Some(id) = s_queue.pop() {
                s_order.push(id);
                if let Some(nexts) = s_adj.get(id) {
                    for &n in nexts {
                        let d = s_indegree.get_mut(n).unwrap();
                        *d -= 1;
                        if *d == 0 {
                            s_queue.push(n);
                        }
                    }
                }
            }
            let mut s_remaining: Vec<&str> = s_indegree
                .iter()
                .filter(|(_, &d)| d > 0)
                .map(|(&id, _)| id)
                .collect();
            s_remaining.sort();
            s_order.append(&mut s_remaining);
            let position: HashMap<String, usize> = s_order
                .iter()
                .enumerate()
                .map(|(i, &id)| (id.to_string(), i))
                .collect();
            stubs.sort_by_key(|s| position.get(&s.id).copied().unwrap_or(usize::MAX));
        }

        // 3. Events + standalone-Szenen topologisch nach `timeline-after` sortieren.
        //    Beide teilen sich denselben Kanten-Typ (TimelineAfter), können also
        //    in einer gemeinsamen Kahn-Sortierung verarbeitet werden. Eine
        //    standalone-Szene kann ihr `timeline-after` auf ein Event ODER auf
        //    eine andere Szene zeigen — beides ist eine gültige Kante.
        let mut all_node_ids: Vec<&str> = event_ids.iter().map(|s| s.as_str()).collect();
        all_node_ids.extend(standalone_ids.iter().map(|s| s.as_str()));
        // Welche dieser Ids ein Event sind (statt einer standalone-Szene) —
        // gebraucht, damit die Lookups unten IMMER im richtigen Typ suchen
        // (event_by_id/scene_by_id_strict), statt generisch per entity_by_id,
        // das bei einer Id-Kollision über Typen hinweg die falsche Entität
        // treffen und die betroffene Timeline-Zeile stillschweigend verwerfen
        // würde (siehe die beiden Lookup-Stellen weiter unten).
        let event_id_set: std::collections::HashSet<&str> =
            event_ids.iter().map(|s| s.as_str()).collect();

        let mut indegree: HashMap<&str, usize> =
            all_node_ids.iter().map(|&n| (n, 0)).collect();
        let mut adj: HashMap<&str, Vec<&str>> = HashMap::new();
        // Eine Szene, die zu einem Event gehört, ist selbst kein Achsen-Knoten.
        // Zeigt ein Knoten per `timeline-after` auf so eine Szene ("nach
        // Lenas Reise"), heißt das auf der Achse: nach deren Event. Ohne
        // diese Auflösung fiel die Kante bisher stillschweigend weg und der
        // Knoten landete irgendwo, wo die Sortierung ihn zufällig hinlegte.
        let owning_event: HashMap<&str, &str> = self
            .entities
            .iter()
            .filter_map(|e| match e {
                Entity::Scene(s) => s
                    .event
                    .as_deref()
                    .filter(|ev| event_id_set.contains(ev))
                    .map(|ev| (s.common.id.as_str(), ev)),
                _ => None,
            })
            .collect();
        for e in &self.edges {
            if e.kind == EdgeKind::TimelineAfter && indegree.contains_key(e.from.as_str()) {
                let to = owning_event.get(e.to.as_str()).copied().unwrap_or(e.to.as_str());
                // Selbstreferenzen und Kanten auf nicht-existente Knoten ignorieren.
                if e.from == to || !indegree.contains_key(to) {
                    continue;
                }
                if let Some(d) = indegree.get_mut(e.from.as_str()) {
                    *d += 1;
                }
                adj.entry(to).or_default().push(e.from.as_str());
            }
        }

        // #3: Knoten-Daten für die Datums-basierte Sortierung der initialen
        // Kahn-Queue sammeln. Wenn mehrere Knoten keinen Vorgänger haben
        // (indegree 0), nach Datum sortieren statt alphabetisch —
        // "Vorbereitungen (2024-05-01)" vor "Beispielstory (2024-05-04)".
        let node_dates: HashMap<&str, &str> = all_node_ids
            .iter()
            .filter_map(|&id| {
                if event_id_set.contains(id) {
                    self.event_by_id(id).map(|ev| (id, ev.date.as_str()))
                } else {
                    self.scene_by_id_strict(id).map(|sc| (id, sc.date.as_str()))
                }
            })
            .collect();

        let mut queue: Vec<&str> = indegree
            .iter()
            .filter(|(_, &d)| d == 0)
            .map(|(&id, _)| id)
            .collect();
        // Absteigend nach Datum, damit pop() (nimmt vom Ende) die ältesten
        // (kleinsten) Daten zuerst liefert. Leere Daten = ans Ende.
        queue.sort_by(|a, b| {
            date_cmp_desc(
                node_dates.get(a).copied().unwrap_or(""),
                node_dates.get(b).copied().unwrap_or(""),
            )
        });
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

        // 4. Übrig gebliebene Events (Zyklus-Rest) nach Datum ans Ende hängen,
        //    damit die Timeline nie leer wird.
        let mut remaining: Vec<&str> = indegree
            .iter()
            .filter(|(_, &d)| d > 0)
            .map(|(&id, _)| id)
            .collect();
        remaining.sort_by(|a, b| {
            date_cmp_asc(
                node_dates.get(a).copied().unwrap_or(""),
                node_dates.get(b).copied().unwrap_or(""),
            )
        });
        order.append(&mut remaining);

        // 5. In TimelineItems umwandeln: Events werden zu Event-Items (mit
        //    ihren Szenen), standalone-Szenen werden zu StandaloneScene-Items.
        let mut result: Vec<TimelineItem> = order
            .into_iter()
            .filter_map(|id| {
                if event_id_set.contains(id) {
                    let ev = self.event_by_id(id)?;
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
                } else {
                    // #2: standalone-Szene als eigener Timeline-Knoten
                    let sc = self.scene_by_id_strict(id)?;
                    Some(TimelineItem::StandaloneScene {
                        id: sc.common.id.clone(),
                        title: sc.common.title.clone(),
                        date: sc.date.clone(),
                        after: sc.timeline_after.clone().unwrap_or_default(),
                        status: sc.common.status.clone(),
                    })
                }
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

    // Sortiert die Kapitel nach ihrer `after:`-Kette (Lese-Reihenfolge).
    // Kahn-Algorithmus analog zu `full_timeline()`: Kapitel ohne Vorgänger
    // (indegree 0) zuerst, dann die Kette entlang. Kapitel ohne `after` und
    // ohne Vorgänger → Fallback nach `created`/Titel ans Ende. Zyklus-Rest
    // wird ebenfalls ans Ende gehängt, damit die Liste nie leer wird.
    // Rückgabe: geordnete Chapter-IDs. Der Index = Anzeige-Nummer (1, 2, 3...).
    pub fn chapters_sorted(&self) -> Vec<String> {
        let chapter_ids: Vec<String> = self
            .entities
            .iter()
            .filter_map(|e| match e {
                Entity::Chapter(c) => Some(c.common.id.clone()),
                _ => None,
            })
            .collect();
        if chapter_ids.len() <= 1 {
            return chapter_ids;
        }

        let id_set: std::collections::HashSet<&str> =
            chapter_ids.iter().map(|s| s.as_str()).collect();
        let mut indegree: HashMap<&str, usize> =
            chapter_ids.iter().map(|s| (s.as_str(), 0)).collect();
        let mut adj: HashMap<&str, Vec<&str>> = HashMap::new();

        for e in &self.entities {
            if let Entity::Chapter(c) = e {
                if let Some(after) = c.after.as_deref() {
                    if id_set.contains(after) {
                        adj.entry(after).or_default().push(c.common.id.as_str());
                        *indegree.get_mut(c.common.id.as_str()).unwrap() += 1;
                    }
                }
            }
        }

        let mut queue: Vec<&str> = indegree
            .iter()
            .filter(|(_, &d)| d == 0)
            .map(|(&id, _)| id)
            .collect();
        // Deterministisch: nach Titel sortieren (absteigend, damit pop() vom
        // Ende die aufsteigende Reihenfolge liefert — analog zu full_timeline).
        queue.sort_by(|a, b| {
            let ta = self
                .entity_by_id(a)
                .map(|e| e.title().to_string())
                .unwrap_or_default();
            let tb = self
                .entity_by_id(b)
                .map(|e| e.title().to_string())
                .unwrap_or_default();
            tb.cmp(&ta)
        });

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

        // Zyklus-Rest ans Ende hängen (deterministisch nach Titel).
        let mut remaining: Vec<&str> = indegree
            .iter()
            .filter(|(_, &d)| d > 0)
            .map(|(&id, _)| id)
            .collect();
        remaining.sort_by(|a, b| {
            let ta = self
                .entity_by_id(a)
                .map(|e| e.title().to_string())
                .unwrap_or_default();
            let tb = self
                .entity_by_id(b)
                .map(|e| e.title().to_string())
                .unwrap_or_default();
            ta.cmp(&tb)
        });
        order.append(&mut remaining);

        order.into_iter().map(|s| s.to_string()).collect()
    }
}

// Datum als Sortierschlüssel: ISO-8601-Strings (YYYY-MM-DD) vergleichen sich
// lexikalisch korrekt. Leere/fehlende Daten werden ans Ende sortiert.
// `date_cmp_asc` = älteste zuerst (für Rest-Liste).
// `date_cmp_desc` = neueste zuerst (für Kahn-Queue, da pop() vom Ende nimmt).
fn date_cmp_asc(a: &str, b: &str) -> std::cmp::Ordering {
    match (a.is_empty(), b.is_empty()) {
        (true, true) => std::cmp::Ordering::Equal,
        (true, false) => std::cmp::Ordering::Greater,
        (false, true) => std::cmp::Ordering::Less,
        _ => a.cmp(b),
    }
}
fn date_cmp_desc(a: &str, b: &str) -> std::cmp::Ordering {
    date_cmp_asc(a, b).reverse()
}

// Baut den Graphen aus einer Liste von Entitäten (2-Pass).
pub fn build_graph(entities: Vec<Entity>) -> Graph {
    // Pass 1: Index für den Lookup. Texte einer Szene haben keine eigene ID und
    // dürfen die Szene dort nicht verdrängen.
    let index: HashMap<&str, &Entity> = entities
        .iter()
        .filter(|e| e.scene_of_text().is_none())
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
        }
        Entity::SceneVersion(v) => {
            add(&from, &v.scene, EdgeKind::VersionOf, index, edges);
        }
        // Teil der Szene, kein eigener Knoten.
        Entity::SceneBeats(_) | Entity::SceneNotes(_) | Entity::SceneRemarks(_) => {}
        Entity::Location(l) => {
            add_opt(&from, l.parent.as_deref(), EdgeKind::ChildOf, index, edges);
        }
        Entity::Chapter(ch) => {
            add_many(&from, &ch.order, EdgeKind::Orders, index, edges);
        }
        Entity::Event(ev) => {
            add_opt(&from, ev.timeline_after.as_deref(), EdgeKind::TimelineAfter, index, edges);
        }
        Entity::Character(c) => {
            for rel in &c.relationships {
                add_relationship(&from, &rel.target, &rel.label, rel.reverse_label.as_deref(), index, edges);
            }
        }
        // Story, Concept, Document haben aktuell keine Graph-Referenz-Felder.
        Entity::Story(_) | Entity::Concept(_) | Entity::Document(_) => {}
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
        edges.push(Edge { from: from.to_string(), to: to.to_string(), kind, label: None, reverse_label: None });
    } else {
        eprintln!("Dangling reference: {from} -> {to} ({kind:?})");
    }
}

// Wie `add`, aber für eine benannte Charakter-Beziehung: `label` gilt aus
// Sicht von `from`, `reverse_label` (optional) aus Sicht von `to` — die UI
// wählt je nach Blickrichtung. Immer EdgeKind::Relationship, deshalb kein
// `kind`-Parameter wie bei `add`/`add_labeled`.
fn add_relationship(
    from: &str,
    to: &str,
    label: &str,
    reverse_label: Option<&str>,
    index: &HashMap<&str, &Entity>,
    edges: &mut Vec<Edge>,
) {
    if index.contains_key(to) {
        edges.push(Edge {
            from: from.to_string(),
            to: to.to_string(),
            kind: EdgeKind::Relationship,
            label: Some(label.to_string()),
            reverse_label: reverse_label.map(|s| s.to_string()),
        });
    } else {
        eprintln!("Dangling reference: {from} -> {to} (Relationship)");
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
    use crate::model::{Chapter, Common};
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
         event: stadtrat-treffen\n"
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
        ]);
        // 6 Kanten von der Scene: focus, present(tom), present(felix),
        // located, in_chapter, marks. timeline-after (scene-103)
        // ist dangling und wird NICHT als Kante erzeugt.
        let scene_edges: Vec<&Edge> = g
            .edges
            .iter()
            .filter(|e| e.from == "scene-104")
            .collect();
        assert_eq!(scene_edges.len(), 6);

        let kinds: Vec<EdgeKind> = scene_edges.iter().map(|e| e.kind).collect();
        assert!(kinds.contains(&EdgeKind::Focus));
        assert!(kinds.contains(&EdgeKind::Present));
        assert!(kinds.contains(&EdgeKind::Located));
        assert!(kinds.contains(&EdgeKind::InChapter));
        assert!(kinds.contains(&EdgeKind::Marks));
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
    fn beats_und_notizen_verdraengen_ihre_szene_nicht() {
        let g = graph_from(&[beispiel_scene(), beispiel_kap1(), "type: scene-beats\nscene: scene-104\n", "type: scene-notes\nscene: scene-104\n"]);
        assert!(matches!(g.entity_by_id("scene-104"), Some(Entity::Scene(_))));
        assert_eq!(g.edges.iter().filter(|e| e.to == "scene-104").count(), 1);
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

    // Regression: ein Chapter und ein Event mit derselben Id (z.B. weil beide
    // aus demselben Titel auto-slugifiziert wurden -- Chapter/Event bekommen
    // anders als Scenes keinen Typ-Präfix in die Id gebacken) darf das Event
    // nicht mehr aus der Timeline verschwinden lassen. Vor der Umstellung auf
    // event_by_id/scene_by_id_strict traf `entity_by_id` hier den Chapter
    // (je nach Iterationsreihenfolge von `entities`), das Event wurde beim
    // Aufbau der TimelineItems dann still verworfen (`_ => None`).
    #[test]
    fn full_timeline_findet_event_trotz_id_kollision_mit_chapter() {
        let chapter = "type: chapter\nid: der-naechste-tag\ntitle: Der nächste Tag\norder: []\n";
        let event = "type: event\nid: der-naechste-tag\ntitle: Der nächste Tag\n";
        let g = graph_from(&[chapter, event]);
        let tl = g.full_timeline();
        let found = tl.iter().any(|item| matches!(item, TimelineItem::Event { id, .. } if id == "der-naechste-tag"));
        assert!(found, "Event mit id-Kollision zu einem Chapter darf nicht aus der Timeline verschwinden");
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

    // #1: Szenen unter einem Event nach ihrer eigenen timeline-after-Kette
    // sortieren, nicht alphabetisch. "S2 nach S1" muss S1 vor S2 ergeben,
    // auch wenn S2 alphabetisch vor S1 kommt.
    // Eine standalone-Szene, deren timeline-after auf eine Szene INNERHALB
    // eines Events zeigt, steht auf der Achse direkt nach diesem Event —
    // nicht irgendwo, wo die Sortierung sie ohne Kante hinlegt.
    #[test]
    fn full_timeline_loest_kante_auf_event_szene_zum_event_auf() {
        let a = "type: event\nid: a\ntitle: A\ndate: 2024-01-01\n";
        let b = "type: event\nid: b\ntitle: B\ndate: 2024-01-02\ntimeline-after: a\n";
        let c = "type: event\nid: c\ntitle: C\ndate: 2024-01-03\ntimeline-after: b\n";
        let in_a = "type: scene\nid: s-in-a\ntitle: In A\nevent: a\n";
        let x = "type: scene\nid: x\ntitle: X\ntimeline-after: s-in-a\n";
        let g = graph_from(&[a, b, c, in_a, x]);
        let ids: Vec<String> = g
            .full_timeline()
            .into_iter()
            .map(|it| match it {
                TimelineItem::Event { id, .. } | TimelineItem::StandaloneScene { id, .. } => id,
                TimelineItem::UnassignedBucket { .. } => "__unassigned".into(),
            })
            .collect();
        let pos = |id: &str| ids.iter().position(|i| i == id).unwrap();
        assert!(pos("a") < pos("x"), "x muss nach a kommen: {ids:?}");
        assert_eq!(pos("x"), pos("a") + 1, "x direkt nach a: {ids:?}");
    }

    #[test]
    fn full_timeline_sortiert_szenen_nach_eigener_kette() {
        let ev = "type: event\nid: beispielstory\ntitle: Beispielstory\n";
        // S2 hat timeline-after: s1 → S1 muss zuerst kommen.
        let s1 = "type: scene\nid: s1\ntitle: Tom-Sicht\nevent: beispielstory\n";
        let s2 = "type: scene\nid: s2\ntitle: Ben-Sicht\nevent: beispielstory\ntimeline-after: s1\n";
        let g = graph_from(&[ev, s1, s2]);
        let tl = g.full_timeline();
        assert_eq!(tl.len(), 1);
        match &tl[0] {
            TimelineItem::Event { scenes, .. } => {
                let ids: Vec<&str> = scenes.iter().map(|s| s.id.as_str()).collect();
                assert_eq!(ids, vec!["s1", "s2"], "Szenen müssen nach timeline-after-Kette sortiert sein");
            }
            _ => panic!("erwartet Event"),
        }
    }

    // #3: Events ohne Vorgänger (indegree 0) nach Datum sortieren.
    // "Vorbereitungen (2024-05-01)" vor "Beispielstory (2024-05-04)", auch wenn
    // "Beispielstory" alphabetisch zuerst käme.
    #[test]
    fn full_timeline_sortiert_anfangs_events_nach_datum() {
        let ev_a = "type: event\nid: beispielstory\ntitle: Beispielstory\ndate: 2024-05-04\n";
        let ev_b = "type: event\nid: vorbereitungen\ntitle: Vorbereitungen\ndate: 2024-05-01\n";
        let g = graph_from(&[ev_a, ev_b]);
        let tl = g.full_timeline();
        assert_eq!(tl.len(), 2);
        match &tl[0] {
            TimelineItem::Event { id, .. } => assert_eq!(id, "vorbereitungen", "älteres Datum zuerst"),
            _ => panic!("erwartet Event"),
        }
        match &tl[1] {
            TimelineItem::Event { id, .. } => assert_eq!(id, "beispielstory"),
            _ => panic!("erwartet Event"),
        }
    }

    // #3: Events ohne Datum am Anfang der Kette — alphabetischer Fallback,
    // aber nach den datierten Events.
    #[test]
    fn full_timeline_events_ohne_datum_ans_ende_der_anfangsgruppe() {
        let ev_dated = "type: event\nid: beispielstory\ntitle: Beispielstory\ndate: 2024-05-04\n";
        let ev_nodate = "type: event\nid: anfang\ntitle: Anfang\n";
        let g = graph_from(&[ev_dated, ev_nodate]);
        let tl = g.full_timeline();
        assert_eq!(tl.len(), 2);
        match &tl[0] {
            TimelineItem::Event { id, .. } => assert_eq!(id, "beispielstory", "Event mit Datum vor Event ohne Datum"),
            _ => panic!("erwartet Event"),
        }
        match &tl[1] {
            TimelineItem::Event { id, .. } => assert_eq!(id, "anfang"),
            _ => panic!("erwartet Event"),
        }
    }

    // #2: Eine Szene ohne Event, aber mit timeline-after auf ein Event,
    // erscheint als eigener Knoten auf der Timeline — nicht im Bucket.
    #[test]
    fn full_timeline_standalone_szene_auf_der_achse() {
        let ev = "type: event\nid: beispielstory\ntitle: Beispielstory\n";
        // Szene ohne Event, aber mit timeline-after: beispielstory
        let sc = "type: scene\nid: tom-bei-felix\ntitle: Tom bei Felix\ntimeline-after: beispielstory\n";
        let g = graph_from(&[ev, sc]);
        let tl = g.full_timeline();
        assert_eq!(tl.len(), 2);
        match &tl[0] {
            TimelineItem::Event { id, .. } => assert_eq!(id, "beispielstory"),
            _ => panic!("erwartet Event zuerst"),
        }
        match &tl[1] {
            TimelineItem::StandaloneScene { id, .. } => assert_eq!(id, "tom-bei-felix"),
            _ => panic!("erwartet StandaloneScene"),
        }
    }

    // #2: Szenen ohne Event und ohne timeline-after bleiben im Bucket.
    #[test]
    fn full_timeline_szene_ohne_alles_bleibt_im_bucket() {
        let sc = "type: scene\nid: scene-101\ntitle: S1\n";
        let g = graph_from(&[sc]);
        let tl = g.full_timeline();
        assert_eq!(tl.len(), 1);
        match &tl[0] {
            TimelineItem::UnassignedBucket { scenes } => {
                assert_eq!(scenes.len(), 1);
                assert_eq!(scenes[0].id, "scene-101");
            }
            _ => panic!("erwartet UnassignedBucket"),
        }
    }

    #[test]
    fn chapters_sorted_folgt_after_kette() {
        // Kapitel: chap-1 (Anfang), chap-2 nach chap-1, chap-3 nach chap-2.
        let mut graph = Graph::default();
        graph.entities = vec![
            Entity::Chapter(Chapter {
                common: Common { id: "chap-2".into(), entity_type: "chapter".into(), title: "Kapitel 2".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
                order: vec![], after: Some("chap-1".into()), images: vec![],
            }),
            Entity::Chapter(Chapter {
                common: Common { id: "chap-1".into(), entity_type: "chapter".into(), title: "Kapitel 1".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
                order: vec![], after: None, images: vec![],
            }),
            Entity::Chapter(Chapter {
                common: Common { id: "chap-3".into(), entity_type: "chapter".into(), title: "Kapitel 3".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
                order: vec![], after: Some("chap-2".into()), images: vec![],
            }),
        ];

        let sorted = graph.chapters_sorted();
        assert_eq!(sorted, vec!["chap-1", "chap-2", "chap-3"]);
    }

    #[test]
    fn chapters_sorted_ohne_kette_faellt_auf_titel_zurueck() {
        // Keine after-Kette → alle indegree 0 → nach Titel sortiert.
        let mut graph = Graph::default();
        graph.entities = vec![
            Entity::Chapter(Chapter {
                common: Common { id: "chap-b".into(), entity_type: "chapter".into(), title: "Beta".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
                order: vec![], after: None, images: vec![],
            }),
            Entity::Chapter(Chapter {
                common: Common { id: "chap-a".into(), entity_type: "chapter".into(), title: "Alpha".into(), story: Some("beispielstory".into()), created: String::new(), status: String::new(), tags: Vec::new() },
                order: vec![], after: None, images: vec![],
            }),
        ];

        let sorted = graph.chapters_sorted();
        assert_eq!(sorted, vec!["chap-a", "chap-b"]);
    }

    // ============ validate_timeline ============

    #[test]
    fn validate_timeline_saubere_kette_hat_keine_probleme() {
        let g = graph_from(&[
            "type: event\nid: ev-1\ntitle: Erstes Event\n",
            "type: event\nid: ev-2\ntitle: Zweites Event\ntimeline-after: ev-1\n",
        ]);
        assert!(g.validate_timeline().is_empty());
    }

    #[test]
    fn validate_timeline_erkennt_fork_zwischen_events() {
        // ev-2 UND ev-3 beanspruchen beide ev-1 als direkten Vorgänger.
        let g = graph_from(&[
            "type: event\nid: ev-1\ntitle: Erstes Event\n",
            "type: event\nid: ev-2\ntitle: Zweites Event\ntimeline-after: ev-1\n",
            "type: event\nid: ev-3\ntitle: Drittes Event\ntimeline-after: ev-1\n",
        ]);
        let issues = g.validate_timeline();
        assert_eq!(issues.len(), 2);
        for issue in &issues {
            assert_eq!(issue.kind, TimelineIssueKind::Fork);
            assert_eq!(issue.predecessor_id, "ev-1");
        }
        let flagged: std::collections::HashSet<&str> =
            issues.iter().map(|i| i.node_id.as_str()).collect();
        assert_eq!(flagged, ["ev-2", "ev-3"].into_iter().collect());
        // Jede Seite kennt die andere als Konflikt-Partner.
        let ev2 = issues.iter().find(|i| i.node_id == "ev-2").unwrap();
        assert_eq!(ev2.conflicts_with, vec!["ev-3".to_string()]);
    }

    #[test]
    fn validate_timeline_erkennt_dangling_predecessor() {
        // ev-1 zeigt auf eine ID, die nirgendwo existiert.
        let g = graph_from(&["type: event\nid: ev-1\ntitle: Event\ntimeline-after: geistev\n"]);
        let issues = g.validate_timeline();
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].kind, TimelineIssueKind::DanglingPredecessor);
        assert_eq!(issues[0].node_id, "ev-1");
        assert_eq!(issues[0].predecessor_id, "geistev");
    }

    #[test]
    fn validate_timeline_erkennt_ineffective_predecessor_ueber_event_grenze() {
        // scene-b gehört zu ev-2, ihr timeline-after zeigt aber auf scene-a,
        // die zu ev-1 gehört — existiert, zählt aber nicht in scene-bs
        // eigenem Ordnungskontext (nur Geschwister desselben Events).
        let g = graph_from(&[
            "type: event\nid: ev-1\ntitle: Event 1\n",
            "type: event\nid: ev-2\ntitle: Event 2\n",
            "type: scene\nid: scene-a\ntitle: Szene A\nevent: ev-1\n",
            "type: scene\nid: scene-b\ntitle: Szene B\nevent: ev-2\ntimeline-after: scene-a\n",
        ]);
        let issues = g.validate_timeline();
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].kind, TimelineIssueKind::IneffectivePredecessor);
        assert_eq!(issues[0].node_id, "scene-b");
        assert_eq!(issues[0].predecessor_id, "scene-a");
    }

    #[test]
    fn validate_timeline_wertet_kante_auf_event_szene_als_nach_dem_event() {
        // x hängt an einer Szene in ev-1 -> wirksam (kein Ineffective) ...
        let base = [
            "type: event\nid: ev-1\ntitle: Event 1\n",
            "type: scene\nid: s-in-1\ntitle: In 1\nevent: ev-1\n",
            "type: scene\nid: x\ntitle: X\ntimeline-after: s-in-1\n",
        ];
        assert!(graph_from(&base).validate_timeline().is_empty());
        // ... und konkurriert mit einem Knoten direkt nach ev-1 (Gabelung).
        let mut with_fork = base.to_vec();
        with_fork.push("type: event\nid: ev-2\ntitle: Event 2\ntimeline-after: ev-1\n");
        let issues = graph_from(&with_fork).validate_timeline();
        assert!(issues.iter().any(|i| i.kind == TimelineIssueKind::Fork), "{issues:?}");
    }

    #[test]
    fn validate_timeline_erlaubt_ordnung_zwischen_geschwister_szenen() {
        // scene-a und scene-b gehören zum selben Event, scene-b kommt nach
        // scene-a — gültige, nicht flaggenswerte Verkettung.
        let g = graph_from(&[
            "type: event\nid: ev-1\ntitle: Event\n",
            "type: scene\nid: scene-a\ntitle: Szene A\nevent: ev-1\n",
            "type: scene\nid: scene-b\ntitle: Szene B\nevent: ev-1\ntimeline-after: scene-a\n",
        ]);
        assert!(g.validate_timeline().is_empty());
    }

    #[test]
    fn validate_timeline_erkennt_fork_innerhalb_eines_events() {
        // scene-b UND scene-c beanspruchen beide scene-a als Vorgänger,
        // innerhalb desselben Events.
        let g = graph_from(&[
            "type: event\nid: ev-1\ntitle: Event\n",
            "type: scene\nid: scene-a\ntitle: Szene A\nevent: ev-1\n",
            "type: scene\nid: scene-b\ntitle: Szene B\nevent: ev-1\ntimeline-after: scene-a\n",
            "type: scene\nid: scene-c\ntitle: Szene C\nevent: ev-1\ntimeline-after: scene-a\n",
        ]);
        let issues = g.validate_timeline();
        assert_eq!(issues.len(), 2);
        assert!(issues.iter().all(|i| i.kind == TimelineIssueKind::Fork));
    }

    #[test]
    fn validate_timeline_selbstreferenz_ist_dangling() {
        let g = graph_from(&["type: event\nid: ev-1\ntitle: Event\ntimeline-after: ev-1\n"]);
        let issues = g.validate_timeline();
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].kind, TimelineIssueKind::DanglingPredecessor);
    }
}
