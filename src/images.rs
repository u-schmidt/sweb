// ============ Bild-Pool ============
// Verknüpfung von Entitäten zu Bildern über Content-Hashes. Bilder liegen in
// einem externen Pool-Ordner (kein Duplikat im Story-Ordner). `images: []` im
// Frontmatter speichert nur den Content-Hash (SHA-256 gekürzt). Beim Laden
// wird der Pool einmal gescannt -> flüchtiger In-Memory-Index `hash -> Pfad`.
// So überlebt die Verknüpfung Umbenennen/Verschieben einzelner Bilder im Pool
// (der Hash identifiziert den Inhalt, nicht den Ort).

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

// Ein Bild im Pool, so wie die UI es anzeigt.
#[derive(Debug, Clone, Serialize)]
pub struct PoolImage {
    pub hash: String,      // Content-Hash (SHA-256 gekürzt, z.B. 12 Hex-Zeichen)
    pub path: String,      // aktueller absoluter Pfad (fürs Anzeigen/Laden)
    pub filename: String,  // Dateiname (für die Anzeige in der Auswahl)
}

// Der In-Memory-Index: Hash -> Bild-Metadaten.
pub struct ImagePool {
    // hash -> PoolImage. HashMap: schnelle Auflösung von Hash zu Pfad.
    pub index: HashMap<String, PoolImage>,
}

impl ImagePool {
    // Baut den Index, indem alle Bild-Dateien im Pool-Ordner rekursiv gescannt
    // und gehasht werden. Fehlerhafte/unlesbare Dateien werden übersprungen.
    pub fn new(pool_dir: &Path) -> ImagePool {
        let mut index = HashMap::new();
        if let Ok(entries) = std::fs::read_dir(pool_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    // Rekursiv in Unterordner gehen.
                    let sub = ImagePool::new(&path);
                    for (h, img) in sub.index {
                        index.entry(h).or_insert(img);
                    }
                } else if is_image_file(&path) {
                    if let Some(hash) = content_hash(&path) {
                        index.entry(hash.clone()).or_insert(PoolImage {
                            hash,
                            path: path.display().to_string(),
                            filename: path
                                .file_name()
                                .map(|n| n.to_string_lossy().to_string())
                                .unwrap_or_default(),
                        });
                    }
                }
            }
        }
        ImagePool { index }
    }

    // Löst einen Hash zu einem Bild auf. None, wenn der Hash nicht im Pool ist.
    pub fn get(&self, hash: &str) -> Option<&PoolImage> {
        self.index.get(hash)
    }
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
}
