use crate::parser::{self, LoadedEntity};
use std::path::{Path, PathBuf};

// ============ Entity-Cache ============
// Hält den zuletzt geparsten Stand EINES Story-Ordners im Speicher, damit
// wiederholte Reads (mehrere Views, die alle full_timeline aufrufen; ein
// zweiter Aufruf innerhalb derselben Mutation) nicht jedes Mal den ganzen
// Ordner neu von der Platte lesen+parsen müssen.
//
// Zwei Wege, den Cache aktuell zu halten:
//   - `invalidate`: verwirft alles. Trivial korrekt (der nächste `get_or_load`
//     baut komplett neu auf), aber teuer -- der nächste Read scannt wieder
//     jede Datei. Für seltene, potenziell viele Dateien auf einmal
//     betreffende Operationen (git_restore, eine fehlgeschlagene Batch-
//     Schreibung mit Rollback), bei denen ein präzises Patchen den Aufwand
//     nicht lohnt.
//   - `patch_path`/`remove_path`: liest/entfernt GENAU eine Datei im
//     gecachten Stand, ohne den restlichen Ordner anzufassen. Für den
//     Normalfall -- ein Schreib-Command oder ein Watcher-Ereignis kennt
//     immer den exakten Pfad, der sich geändert hat.
//
// Kein eigenes Locking hier: ein Aufrufer (AppState in src-tauri) hält die
// Instanz hinter einem Mutex, wie schon beim bisherigen `image_pool`-Cache.
#[derive(Default)]
pub struct EntityCache {
    // None = noch für keinen Ordner aufgebaut. Some((root, loaded)) = der
    // zuletzt gecachte Stand für GENAU diesen root-Pfad -- ein Read für einen
    // anderen Pfad ist ein simpler Cache-Miss (kein Story-Wechsel-Sonderfall
    // nötig, siehe get_or_load).
    inner: Option<(PathBuf, Vec<LoadedEntity>)>,
}

impl EntityCache {
    pub fn new() -> Self {
        Self::default()
    }

    // Liest die Entitäten von `root`, cache-first. Bei einem Treffer (bereits
    // für denselben Pfad aufgebaut) wird geklont statt neu von der Platte
    // gelesen+geparst. Bei einem Fehlschlag (anderer/noch kein Pfad) wird neu
    // gescannt und das Ergebnis gecacht.
    pub fn get_or_load(&mut self, root: &Path) -> Vec<LoadedEntity> {
        if let Some((cached_root, loaded)) = &self.inner {
            if cached_root == root {
                return loaded.clone();
            }
        }
        let loaded = parser::load_entities(root);
        self.inner = Some((root.to_path_buf(), loaded.clone()));
        loaded
    }

    // Verwirft den gesamten gecachten Stand. Der nächste `get_or_load` baut
    // komplett neu auf (voller Verzeichnis-Scan).
    pub fn invalidate(&mut self) {
        self.inner = None;
    }

    // Liest GENAU `path` neu ein und ersetzt/ergänzt den passenden Eintrag im
    // gecachten Stand von `root` -- der restliche Ordner bleibt unangetastet.
    // Kein Effekt, wenn der Cache aktuell für einen ANDEREN Ordner (oder noch
    // gar keinen) aufgebaut ist: nichts zu patchen, der nächste `get_or_load`
    // für `root` baut ohnehin komplett neu auf.
    //
    // `path` verschwunden oder nicht mehr parsbar (gelöscht, kaputtes
    // Frontmatter) -> vorhandenen Eintrag entfernen (siehe remove_path unten;
    // beide Fälle laufen über load_one, das genau das unterscheidet).
    pub fn patch_path(&mut self, root: &Path, path: &Path) {
        let Some((cached_root, loaded)) = &mut self.inner else {
            return;
        };
        if cached_root.as_path() != root {
            return;
        }
        match parser::load_one(path) {
            Some(fresh) => {
                if let Some(existing) = loaded.iter_mut().find(|le| le.path == path) {
                    *existing = fresh;
                } else {
                    loaded.push(fresh);
                }
            }
            None => loaded.retain(|le| le.path != path),
        }
    }
}

// ============ Tests ============

#[cfg(test)]
mod tests {
    use super::*;

    fn write(dir: &Path, name: &str, content: &str) -> PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, content).unwrap();
        path
    }

    #[test]
    fn get_or_load_liest_beim_ersten_mal_von_der_platte() {
        let dir = std::env::temp_dir().join(format!("sweb_cache_first_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        write(&dir, "tom.md", "---\ntype: character\nid: tom\ntitle: Tom\n---\n");
        let mut cache = EntityCache::new();
        let loaded = cache.get_or_load(&dir);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].entity.id(), "tom");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn get_or_load_gibt_beim_zweiten_aufruf_den_cache_zurueck() {
        let dir = std::env::temp_dir().join(format!("sweb_cache_hit_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        write(&dir, "tom.md", "---\ntype: character\nid: tom\ntitle: Tom\n---\n");
        let mut cache = EntityCache::new();
        let first = cache.get_or_load(&dir);
        assert_eq!(first.len(), 1);

        // Eine zweite Datei OHNE den Cache zu invalidieren dazulegen -- ein
        // echter zweiter Scan würde sie finden, der Cache-Hit ignoriert sie
        // bewusst (das ist der ganze Sinn: kein erneuter Scan).
        write(&dir, "felix.md", "---\ntype: character\nid: felix\ntitle: Felix\n---\n");
        let second = cache.get_or_load(&dir);
        assert_eq!(second.len(), 1, "Cache-Hit darf die neue Datei nicht sehen");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn get_or_load_scannt_neu_bei_anderem_root() {
        let dir_a = std::env::temp_dir().join(format!("sweb_cache_root_a_{}", std::process::id()));
        let dir_b = std::env::temp_dir().join(format!("sweb_cache_root_b_{}", std::process::id()));
        std::fs::create_dir_all(&dir_a).unwrap();
        std::fs::create_dir_all(&dir_b).unwrap();

        write(&dir_a, "tom.md", "---\ntype: character\nid: tom\ntitle: Tom\n---\n");
        write(&dir_b, "felix.md", "---\ntype: character\nid: felix\ntitle: Felix\n---\n");

        let mut cache = EntityCache::new();
        let a = cache.get_or_load(&dir_a);
        assert_eq!(a[0].entity.id(), "tom");
        // Anderer Pfad -> Cache-Miss, echter Scan von dir_b.
        let b = cache.get_or_load(&dir_b);
        assert_eq!(b[0].entity.id(), "felix");

        std::fs::remove_dir_all(&dir_a).unwrap();
        std::fs::remove_dir_all(&dir_b).unwrap();
    }

    #[test]
    fn invalidate_erzwingt_vollen_rescan() {
        let dir = std::env::temp_dir().join(format!("sweb_cache_invalidate_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        write(&dir, "tom.md", "---\ntype: character\nid: tom\ntitle: Tom\n---\n");
        let mut cache = EntityCache::new();
        assert_eq!(cache.get_or_load(&dir).len(), 1);

        write(&dir, "felix.md", "---\ntype: character\nid: felix\ntitle: Felix\n---\n");
        cache.invalidate();
        assert_eq!(cache.get_or_load(&dir).len(), 2, "nach invalidate() muss der neue Stand sichtbar sein");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn patch_path_aktualisiert_geaenderten_eintrag() {
        let dir = std::env::temp_dir().join(format!("sweb_cache_patch_update_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = write(&dir, "tom.md", "---\ntype: character\nid: tom\ntitle: Tom\n---\n");
        let mut cache = EntityCache::new();
        cache.get_or_load(&dir);

        // Datei ändern, OHNE dass ein erneuter Scan das je sähe -- nur
        // patch_path soll die Änderung ins gecachte Ergebnis übernehmen.
        std::fs::write(&path, "---\ntype: character\nid: tom\ntitle: Tom Cole\n---\n").unwrap();
        cache.patch_path(&dir, &path);

        let loaded = cache.get_or_load(&dir);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].entity.title(), "Tom Cole");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn patch_path_fuegt_neue_datei_hinzu() {
        let dir = std::env::temp_dir().join(format!("sweb_cache_patch_add_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let mut cache = EntityCache::new();
        assert_eq!(cache.get_or_load(&dir).len(), 0);

        let path = write(&dir, "tom.md", "---\ntype: character\nid: tom\ntitle: Tom\n---\n");
        cache.patch_path(&dir, &path);

        let loaded = cache.get_or_load(&dir);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].entity.id(), "tom");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn patch_path_entfernt_geloeschte_datei() {
        let dir = std::env::temp_dir().join(format!("sweb_cache_patch_remove_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let path = write(&dir, "tom.md", "---\ntype: character\nid: tom\ntitle: Tom\n---\n");
        let mut cache = EntityCache::new();
        assert_eq!(cache.get_or_load(&dir).len(), 1);

        std::fs::remove_file(&path).unwrap();
        cache.patch_path(&dir, &path);

        assert_eq!(cache.get_or_load(&dir).len(), 0);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn patch_path_ignoriert_fremden_root() {
        let dir_a = std::env::temp_dir().join(format!("sweb_cache_patch_foreign_a_{}", std::process::id()));
        let dir_b = std::env::temp_dir().join(format!("sweb_cache_patch_foreign_b_{}", std::process::id()));
        std::fs::create_dir_all(&dir_a).unwrap();
        std::fs::create_dir_all(&dir_b).unwrap();

        write(&dir_a, "tom.md", "---\ntype: character\nid: tom\ntitle: Tom\n---\n");
        let path_b = write(&dir_b, "felix.md", "---\ntype: character\nid: felix\ntitle: Felix\n---\n");

        let mut cache = EntityCache::new();
        // Cache ist für dir_a aufgebaut.
        cache.get_or_load(&dir_a);

        // patch_path für dir_b (nicht der aktuell gecachte root) darf NICHTS
        // am dir_a-Stand ändern -- kein Cache für dir_b aufgebaut, also No-op.
        cache.patch_path(&dir_b, &path_b);
        let still_a = cache.get_or_load(&dir_a);
        assert_eq!(still_a.len(), 1);
        assert_eq!(still_a[0].entity.id(), "tom");

        std::fs::remove_dir_all(&dir_a).unwrap();
        std::fs::remove_dir_all(&dir_b).unwrap();
    }

    #[test]
    fn patch_path_ohne_vorherigen_load_ist_no_op() {
        let dir = std::env::temp_dir().join(format!("sweb_cache_patch_unbuilt_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = write(&dir, "tom.md", "---\ntype: character\nid: tom\ntitle: Tom\n---\n");

        let mut cache = EntityCache::new();
        // Noch nie get_or_load aufgerufen -- patch_path darf nicht crashen,
        // und der nächste echte get_or_load muss ganz normal von der Platte lesen.
        cache.patch_path(&dir, &path);
        assert_eq!(cache.get_or_load(&dir).len(), 1);

        std::fs::remove_dir_all(&dir).unwrap();
    }
}
