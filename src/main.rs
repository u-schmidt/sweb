mod graph;
mod model;
mod parser;

use graph::EdgeKind;
use std::path::PathBuf;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let root = match args.get(1) {
        Some(p) => PathBuf::from(p),
        None => PathBuf::from("/path/to/story"),
    };

    let loaded = parser::load_entities(&root);
    println!("{} Datei(en) als Entitäten geparst.\n", loaded.len());

    // Nur die Entitäten (ohne Pfad) an den Graph übergeben.
    let entities: Vec<model::Entity> = loaded.into_iter().map(|(_path, entity)| entity).collect();

    // Graph bauen (2-Pass: indexieren, dann Kanten erzeugen).
    let graph = graph::build_graph(entities);
    println!("Graph: {} Knoten, {} Kanten.\n", graph.entities.len(), graph.edges.len());

    for edge in &graph.edges {
        println!("  {} --{}--> {}", edge.from, edge_kind_label(edge.kind), edge.to);
    }
    println!();

    // ==== Graph-Abfragen demonstrieren ====
    println!("=== Abfragen ===");

    // 1. Alle Szenen mit "tom" (Fokus oder anwesend)
    println!("Szenen mit tom:");
    for s in graph.scenes_with_character("tom") {
        println!("  - {} ({})", s.common.title, s.common.id);
    }

    // 2. Szenen im Chapter kap-1
    println!("\nSzenen in Chapter kap-1:");
    for s in graph.scenes_in_chapter("kap-1") {
        println!("  - {} ({})", s.common.title, s.common.id);
    }

    // 3. Szenen der Storyline tom-arc
    println!("\nSzenen in Storyline tom-arc:");
    for s in graph.scenes_in_storyline("tom-arc") {
        println!("  - {} ({})", s.common.title, s.common.id);
    }

    // 4. Timeline ab scene-104
    println!("\nTimeline ab scene-104:");
    for s in graph.timeline("scene-104") {
        println!("  - {} ({})", s.common.title, s.common.id);
    }
}

fn edge_kind_label(kind: EdgeKind) -> &'static str {
    match kind {
        EdgeKind::Focus => "focus",
        EdgeKind::Present => "present",
        EdgeKind::Located => "located",
        EdgeKind::InChapter => "in_chapter",
        EdgeKind::TimelineAfter => "after",
        EdgeKind::Marks => "marks",
        EdgeKind::BelongsTo => "belongs_to",
        EdgeKind::VersionOf => "version_of",
        EdgeKind::ChildOf => "child_of",
        EdgeKind::Orders => "orders",
        EdgeKind::HasCharacter => "has_character",
        EdgeKind::HasScene => "has_scene",
    }
}
