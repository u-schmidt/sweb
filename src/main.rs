// CLI-Einstiegspunkt. Die Backend-Logik (Parser, Graph, Watcher) lebt in der
// Bibliothek (lib.rs) und wird hier über `sweb::` importiert. So kann dieselbe
// Logik sowohl von der CLI (cargo run) als auch von Tauri (src-tauri) genutzt
// werden.
use sweb::graph::EdgeKind;
use sweb::parser;
use sweb::watcher;
use std::path::PathBuf;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let root = match args.get(1) {
        Some(p) => PathBuf::from(p),
        None => PathBuf::from("/path/to/story"),
    };

    // Beim Start einmal laden und anzeigen.
    reload(&root);

    // Dann live auf Änderungen reagieren. `reload` wird bei jeder .md-Änderung
    // neu aufgerufen — der Graph wird also immer aktuell gehalten.
    // `move` + `root.clone()`: der Callback lebt bis Prozessende ('static),
    // also muss er den Pfad besitzen statt ihn zu borgen.
    let watch_root = root.clone();
    if let Err(err) = watcher::watch(&root, move |path| {
        println!("\n=== Datei geändert: {} ===", path.display());
        reload(&watch_root);
    }) {
        eprintln!("Watcher konnte nicht starten: {err}");
    }
}

// Lädt den Story-Ordner, baut den Graph und zeigt den aktuellen Stand.
fn reload(root: &PathBuf) {
    let loaded = parser::load_entities(root);
    println!("{} Datei(en) als Entitäten geparst.\n", loaded.len());

    // Nur die Entitäten (ohne Pfad) an den Graph übergeben.
    let entities: Vec<sweb::model::Entity> = loaded.into_iter().map(|le| le.entity).collect();

    // Graph bauen (2-Pass: indexieren, dann Kanten erzeugen).
    let graph = sweb::graph::build_graph(entities);
    println!("Graph: {} Knoten, {} Kanten.\n", graph.entities.len(), graph.edges.len());

    for edge in &graph.edges {
        println!("  {} --{}--> {}", edge.from, edge_kind_label(edge.kind), edge.to);
    }
    println!();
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
        EdgeKind::Relationship => "relationship",
    }
}
