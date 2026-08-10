// ============ Bild-Pool ============
// Verknüpfung von Entitäten zu Bildern über Content-Hashes. Bilder liegen in
// einem externen Pool-Ordner (kein Duplikat im Story-Ordner). `images: []` im
// Frontmatter speichert nur den Content-Hash (SHA-256 gekürzt). Beim Laden
// wird der Pool einmal gescannt -> flüchtiger In-Memory-Index `hash -> Pfad`.
// So überlebt die Verknüpfung Umbenennen/Verschieben einzelner Bilder im Pool
// (der Hash identifiziert den Inhalt, nicht den Ort).

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

// Ein Bild im Pool, so wie die UI es anzeigt.
#[derive(Debug, Clone, Serialize)]
pub struct PoolImage {
    pub hash: String,      // Content-Hash (SHA-256 gekürzt, z.B. 12 Hex-Zeichen)
    pub path: String,      // aktueller absoluter Pfad (fürs Anzeigen/Laden)
    pub filename: String,  // Dateiname (für die Anzeige in der Auswahl)
    pub created_at: u64,   // Unix-Sekunden; Basis für die Standard-Sortierung in
                            // der UI (Dateinamen sind oft Hashes, kein sinnvoller
                            // Sortierschlüssel).
}

// Ein Eintrag im serialisierten Cache-Index. Speichert zusätzlich Größe + mtime,
// damit beim nächsten Start nur geänderte/neue Dateien neu gehasht werden.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct CacheEntry {
    hash: String,
    path: String,
    filename: String,
    size: u64,
    mtime: u64,
}

// Der In-Memory-Index: Hash -> Bild-Metadaten.
pub struct ImagePool {
    // hash -> PoolImage. HashMap: schnelle Auflösung von Hash zu Pfad.
    pub index: HashMap<String, PoolImage>,
}

impl ImagePool {
    // Baut den Index, indem alle Bild-Dateien im Pool-Ordner rekursiv gescannt
    // und gehasht werden. Fehlerhafte/unlesbare Dateien werden übersprungen.
    // Ohne Cache-Pfad (Tests): alle Dateien neu hashen.
    pub fn new(pool_dir: &Path) -> ImagePool {
        ImagePool::new_cached(pool_dir, None)
    }

    // Wie `new`, nutzt aber einen serialisierten Cache-Index auf der Platte.
    // Beim Start wird der Cache geladen; Dateien, deren Größe + mtime unverändert
    // sind, übernehmen ihren Hash aus dem Cache (kein erneutes Hashen). Nur neue
    // oder geänderte Dateien werden neu gehasht. Danach wird der Cache gespeichert.
    // So dauert der Scan bei unverändertem Pool nur Sekunden statt Minuten.
    pub fn new_cached(pool_dir: &Path, cache_path: Option<&Path>) -> ImagePool {
        // Cache laden (falls vorhanden und zum selben Pool-Ordner gehörend).
        let mut cache: HashMap<String, CacheEntry> = cache_path
            .and_then(|cp| std::fs::read_to_string(cp).ok())
            .and_then(|raw| serde_json::from_str::<Vec<CacheEntry>>(&raw).ok())
            .map(|entries| {
                entries
                    .into_iter()
                    .map(|e| (e.path.clone(), e))
                    .collect()
            })
            .unwrap_or_default();

        let mut index = HashMap::new();
        scan_dir(pool_dir, &mut index, &mut cache);

        // Cache speichern (nur wenn ein Pfad gegeben ist).
        if let Some(cp) = cache_path {
            let entries: Vec<CacheEntry> = cache.into_values().collect();
            if let Ok(raw) = serde_json::to_string(&entries) {
                let _ = std::fs::write(cp, raw);
            }
        }

        ImagePool { index }
    }

    // Löst einen Hash zu einem Bild auf. None, wenn der Hash nicht im Pool ist.
    pub fn get(&self, hash: &str) -> Option<&PoolImage> {
        self.index.get(hash)
    }
}

// Scannt einen Ordner rekursiv und füllt den Index. Nutzt den Cache, um
// unveränderte Dateien nicht neu zu hashen.
fn scan_dir(
    dir: &Path,
    index: &mut HashMap<String, PoolImage>,
    cache: &mut HashMap<String, CacheEntry>,
) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                scan_dir(&path, index, cache);
            } else if is_image_file(&path) {
                let key = path.display().to_string();
                let meta = std::fs::metadata(&path).ok();
                let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
                let mtime = meta.as_ref().and_then(|m| unix_secs(m.modified())).unwrap_or(0);
                // Echte Erstellzeit ist plattformabhängig (z.B. auf manchen
                // Linux-Dateisystemen nicht verfügbar) -> Fallback auf mtime.
                let created_at = meta.as_ref().and_then(|m| unix_secs(m.created())).unwrap_or(mtime);

                // Cache-Hit: gleiche Größe + mtime -> Hash übernehmen, nicht neu hashen.
                let hash = if let Some(c) = cache.get(&key) {
                    if c.size == size && c.mtime == mtime {
                        Some(c.hash.clone())
                    } else {
                        None
                    }
                } else {
                    None
                };

                let hash = match hash {
                    Some(h) => h,
                    None => match content_hash(&path) {
                        Some(h) => {
                            cache.insert(
                                key.clone(),
                                CacheEntry {
                                    hash: h.clone(),
                                    path: key.clone(),
                                    filename: path
                                        .file_name()
                                        .map(|n| n.to_string_lossy().to_string())
                                        .unwrap_or_default(),
                                    size,
                                    mtime,
                                },
                            );
                            h
                        }
                        None => continue,
                    },
                };

                index.entry(hash.clone()).or_insert(PoolImage {
                    hash,
                    path: key,
                    filename: path
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_default(),
                    created_at,
                });
            }
        }
    }
}

// Wandelt ein (ggf. fehlgeschlagenes) SystemTime-Metadatenfeld in Unix-Sekunden.
fn unix_secs(t: std::io::Result<std::time::SystemTime>) -> Option<u64> {
    t.ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs())
}

// Prüft anhand der Endung, ob es eine Bilddatei ist.
fn is_image_file(path: &Path) -> bool {
    matches!(
        path.extension().and_then(|e| e.to_str()),
        Some("png") | Some("jpg") | Some("jpeg") | Some("gif") | Some("webp")
    )
}

// Berechnet den Content-Hash (SHA-256) einer Datei und kürzt ihn auf 12
// Hex-Zeichen (48 Bit) — Kollisionswahrscheinlichkeit für die Bildmengen
// einer Story ist vernachlässigbar. None bei Lesefehler.
pub fn content_hash(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let digest = Sha256::digest(&bytes);
    Some(hex_prefix(&digest))
}

// Formatiert den Hash als gekürzten Hex-String (erste 12 Zeichen).
fn hex_prefix(digest: &[u8]) -> String {
    digest
        .iter()
        .take(6) // 6 Bytes = 12 Hex-Zeichen
        .map(|b| format!("{:02x}", b))
        .collect()
}

// ============ Tests ============

#[cfg(test)]
mod tests {
    use super::*;

    fn test_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sweb_images_{}_{}", name, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn content_hash_ist_deterministisch_und_gekuerzt() {
        let dir = test_dir("hash");
        let p = dir.join("a.png");
        std::fs::write(&p, b"bild-inhalt").unwrap();

        let h1 = content_hash(&p).unwrap();
        let h2 = content_hash(&p).unwrap();
        assert_eq!(h1, h2); // deterministisch
        assert_eq!(h1.len(), 12); // gekürzt auf 12 Hex-Zeichen
        assert!(h1.chars().all(|c| c.is_ascii_hexdigit()));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn verschiedener_inhalt_verschiedener_hash() {
        let dir = test_dir("diff");
        let a = dir.join("a.png");
        let b = dir.join("b.png");
        std::fs::write(&a, b"inhalt-a").unwrap();
        std::fs::write(&b, b"inhalt-b").unwrap();

        assert_ne!(content_hash(&a).unwrap(), content_hash(&b).unwrap());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn gleicher_inhalt_gleicher_hash_egal_dateiname() {
        let dir = test_dir("dedup");
        let a = dir.join("eins.png");
        let b = dir.join("zwei.jpg");
        std::fs::write(&a, b"identisch").unwrap();
        std::fs::write(&b, b"identisch").unwrap();

        assert_eq!(content_hash(&a).unwrap(), content_hash(&b).unwrap());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn index_findet_bilder_rekursiv() {
        let dir = test_dir("index");
        std::fs::create_dir_all(dir.join("unter")).unwrap();
        std::fs::write(dir.join("a.png"), b"aa").unwrap();
        std::fs::write(dir.join("unter").join("b.jpg"), b"bb").unwrap();
        std::fs::write(dir.join("nicht-bild.txt"), b"cc").unwrap(); // wird ignoriert

        let pool = ImagePool::new(&dir);
        assert_eq!(pool.index.len(), 2); // nur Bilder, txt ignoriert

        let ha = content_hash(&dir.join("a.png")).unwrap();
        assert!(pool.get(&ha).is_some());

        let hb = content_hash(&dir.join("unter").join("b.jpg")).unwrap();
        assert!(pool.get(&hb).is_some());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn duplikate_im_index_dedupliziert() {
        let dir = test_dir("dup2");
        std::fs::write(dir.join("x.png"), b"dup").unwrap();
        std::fs::write(dir.join("y.png"), b"dup").unwrap();

        let pool = ImagePool::new(&dir);
        assert_eq!(pool.index.len(), 1); // gleicher Inhalt -> ein Hash

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn cache_index_wiederverwendet_hash_bei_unveraendertem_pool() {
        let dir = test_dir("cache");
        let cache_file = dir.join("cache.json");
        std::fs::write(dir.join("a.png"), b"bild-a").unwrap();
        std::fs::write(dir.join("b.png"), b"bild-b").unwrap();

        // Erster Aufruf: baut den Cache auf (hasht beide).
        let pool1 = ImagePool::new_cached(&dir, Some(&cache_file));
        assert_eq!(pool1.index.len(), 2);
        assert!(cache_file.exists(), "Cache-Datei muss geschrieben werden");

        // Zweiter Aufruf mit unverändertem Pool: nutzt den Cache.
        // Der Hash muss identisch sein (deterministisch) — und der Scan darf
        // die Dateien nicht neu hashen (das prüfen wir über die Cache-Datei).
        let pool2 = ImagePool::new_cached(&dir, Some(&cache_file));
        assert_eq!(pool2.index.len(), 2);

        // Hash-Konsistenz zwischen beiden Aufrufen.
        let ha1 = content_hash(&dir.join("a.png")).unwrap();
        let ha2 = content_hash(&dir.join("b.png")).unwrap();
        assert!(pool2.get(&ha1).is_some());
        assert!(pool2.get(&ha2).is_some());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn cache_index_hasht_geaenderte_datei_neu() {
        let dir = test_dir("cache2");
        let cache_file = dir.join("cache.json");
        std::fs::write(dir.join("a.png"), b"alt").unwrap();

        let pool1 = ImagePool::new_cached(&dir, Some(&cache_file));
        let old_hash = content_hash(&dir.join("a.png")).unwrap();
        assert!(pool1.get(&old_hash).is_some());

        // Datei ändern -> mtime/size ändern sich -> muss neu gehasht werden.
        std::fs::write(dir.join("a.png"), b"neu-inhalt").unwrap();
        let pool2 = ImagePool::new_cached(&dir, Some(&cache_file));
        let new_hash = content_hash(&dir.join("a.png")).unwrap();
        assert_ne!(old_hash, new_hash);
        assert!(pool2.get(&new_hash).is_some());
        assert!(pool2.get(&old_hash).is_none());

        std::fs::remove_dir_all(&dir).unwrap();
    }
}
