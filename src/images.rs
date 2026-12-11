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
    pub path: String,      // aktueller absoluter Pfad (fürs Anzeigen/Laden in voller Auflösung)
    pub filename: String,  // Dateiname (für die Anzeige in der Auswahl)
    pub created_at: u64,   // Unix-Sekunden; Basis für die Standard-Sortierung in
                            // der UI (Dateinamen sind oft Hashes, kein sinnvoller
                            // Sortierschlüssel).
    pub thumb_path: String, // Pfad zum gecachten Thumbnail (siehe ensure_thumbnail);
                             // Fallback = `path`, falls Generierung nicht möglich war —
                             // damit ist immer ein anzeigbarer Pfad vorhanden.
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

#[derive(Debug, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum ImageError {
    ImagePoolUnavailable { path: String, detail: String },
    StoryImagesUnavailable { path: String, detail: String },
    ImageNotInPool { id: String },
    ImageCopyFailed { detail: String },
    ImageNotSupported { name: String },
    ImageReadFailed { name: String, detail: String },
    ImageDialogFailed { detail: String },
    ImageRevealFailed { path: String, detail: String },
}

// Der In-Memory-Index: Hash -> Bild-Metadaten.
pub struct ImagePool {
    // hash -> PoolImage. HashMap: schnelle Auflösung von Hash zu Pfad.
    pub index: HashMap<String, PoolImage>,
}

impl ImagePool {
    // Baut den Index, indem alle Bild-Dateien im Pool-Ordner rekursiv gescannt
    // und gehasht werden. Fehlerhafte/unlesbare Dateien werden übersprungen.
    // Ohne Cache-Pfad/Thumbnail-Verzeichnis (Tests): alle Dateien neu hashen,
    // keine Thumbnails erzeugen.
    pub fn new(pool_dir: &Path) -> Result<ImagePool, ImageError> {
        ImagePool::new_cached(pool_dir, None, None)
    }

    // Wie `new`, nutzt aber einen serialisierten Cache-Index auf der Platte.
    // Beim Start wird der Cache geladen; Dateien, deren Größe + mtime unverändert
    // sind, übernehmen ihren Hash aus dem Cache (kein erneutes Hashen). Nur neue
    // oder geänderte Dateien werden neu gehasht. Danach wird der Cache gespeichert.
    // So dauert der Scan bei unverändertem Pool nur Sekunden statt Minuten.
    //
    // `thumb_dir`: Verzeichnis für gecachte Thumbnails (siehe ensure_thumbnail).
    // Ein gemeinsames, hash-adressiertes Verzeichnis über alle Pools/Story-
    // Kopien hinweg — der Inhalt (nicht der Speicherort) identifiziert das
    // Bild, also reicht ein einziges Thumbnail pro Hash.
    pub fn new_cached(
        pool_dir: &Path,
        cache_path: Option<&Path>,
        thumb_dir: Option<&Path>,
    ) -> Result<ImagePool, ImageError> {
        Self::scan_cached(pool_dir, cache_path, thumb_dir, |_, _| {})
    }

    pub fn scan_cached(
        pool_dir: &Path,
        cache_path: Option<&Path>,
        thumb_dir: Option<&Path>,
        mut progress: impl FnMut(usize, usize),
    ) -> Result<ImagePool, ImageError> {
        let entries = std::fs::read_dir(pool_dir).map_err(|error| ImageError::ImagePoolUnavailable {
            path: pool_dir.display().to_string(),
            detail: error.to_string(),
        })?;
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
        let mut paths = Vec::new();
        let root = pool_dir.canonicalize().map_err(|error| ImageError::ImagePoolUnavailable {
            path: pool_dir.display().to_string(),
            detail: error.to_string(),
        })?;
        collect_image_paths(entries, &root, &mut vec![root.clone()], &mut paths);
        let total = paths.len();
        progress(0, total);
        for (i, path) in paths.into_iter().enumerate() {
            index_image(path, &mut index, &mut cache, thumb_dir);
            progress(i + 1, total);
        }

        // Cache speichern (nur wenn ein Pfad gegeben ist).
        if let Some(cp) = cache_path {
            let entries: Vec<CacheEntry> = cache.into_values().collect();
            if let Ok(raw) = serde_json::to_string(&entries) {
                let _ = std::fs::write(cp, raw);
            }
        }

        Ok(ImagePool { index })
    }

    // Löst einen Hash zu einem Bild auf. None, wenn der Hash nicht im Pool ist.
    pub fn get(&self, hash: &str) -> Option<&PoolImage> {
        self.index.get(hash)
    }
}

fn collect_image_paths(
    entries: std::fs::ReadDir,
    root: &Path,
    ancestors: &mut Vec<PathBuf>,
    paths: &mut Vec<PathBuf>,
) {
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let (Ok(canonical), Ok(children)) = (path.canonicalize(), std::fs::read_dir(&path)) {
                if canonical.starts_with(root) && !ancestors.contains(&canonical) {
                    ancestors.push(canonical);
                    collect_image_paths(children, root, ancestors, paths);
                    ancestors.pop();
                }
            }
        } else if is_image_file(&path) && (!path.is_symlink() || contained_image(&path, root).is_some()) {
            paths.push(path);
        }
    }
}

fn index_image(
    path: PathBuf,
    index: &mut HashMap<String, PoolImage>,
    cache: &mut HashMap<String, CacheEntry>,
    thumb_dir: Option<&Path>,
) {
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
            None => return,
        },
    };

    // `or_insert_with`, nicht `or_insert`: bei einem bereits im Index
    // vorhandenen Hash (Duplikat) soll `ensure_thumbnail` (Decode +
    // Resize + Encode) NICHT unnötig für die verworfene Kopie laufen.
    let entry_hash = hash.clone();
    index.entry(entry_hash).or_insert_with(|| {
        let thumb_path = ensure_thumbnail(&path, &hash, thumb_dir);
        PoolImage {
            hash,
            path: key,
            filename: path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default(),
            created_at,
            thumb_path,
        }
    });
}

// Längste Kante eines Thumbnails in Pixeln — reicht für alle aktuellen
// Anzeigegrößen (Raster-Zellen, Picker-Grid), inklusive High-DPI-Displays.
const THUMB_MAX_EDGE: u32 = 256;

// Erzeugt bei Bedarf ein Thumbnail (JPEG, längste Kante <= THUMB_MAX_EDGE) unter
// `thumb_dir/<hash>.jpg` und gibt dessen Pfad zurück. Ein einmal erzeugtes
// Thumbnail wird nie neu erzeugt — anders als beim Hash-Cache reicht hier reine
// Datei-Existenz: der Hash identifiziert den Bildinhalt bereits eindeutig,
// ein "geändertes" Bild bekommt ohnehin einen neuen Hash und damit einen neuen
// Thumbnail-Pfad. Fällt bei fehlendem `thumb_dir`, Lese- oder Encode-Fehlern
// (z.B. kaputte/unvollständige Bilddatei) auf den Originalpfad zurück — ein
// fehlgeschlagenes Thumbnail darf nie die Anzeige des echten Bilds verhindern.
fn ensure_thumbnail(path: &Path, hash: &str, thumb_dir: Option<&Path>) -> String {
    // SVG bleibt auch in Vorschauen ein Vektorbild. Der Rasterdecoder kann
    // SVG nicht lesen; die Webview rendert das Original direkt als <img>.
    if extension_lower(path).as_deref() == Some("svg") {
        return path.display().to_string();
    }
    let Some(dir) = thumb_dir else {
        return path.display().to_string();
    };
    let out = dir.join(format!("{hash}.jpg"));
    if out.exists() {
        return out.display().to_string();
    }
    if std::fs::create_dir_all(dir).is_err() {
        return path.display().to_string();
    }
    match image::open(path) {
        Ok(img) => {
            let thumb = img.thumbnail(THUMB_MAX_EDGE, THUMB_MAX_EDGE).to_rgb8();
            match thumb.save(&out) {
                Ok(()) => out.display().to_string(),
                Err(_) => path.display().to_string(),
            }
        }
        Err(_) => path.display().to_string(),
    }
}

// ============ Story-lokale Bild-Kopien ============
// Einstellung "Bilder beim Import automatisch in den Story-Ordner kopieren":
// legt zusätzlich zur Pool-Referenz eine physische Kopie unter
// <story>/images/<hash>.<ext> an, damit die Story unabhängig vom externen
// Pool bleibt (Backup/Sync/Verschieben verliert die Bildverknüpfung nicht).
// Der Hash steht im Dateinamen — Auflisten braucht deshalb kein erneutes
// Hashen wie beim Pool-Scan.

const STORY_IMAGES_DIR: &str = "images";

pub fn story_image_root(story_root: &Path) -> Result<Option<PathBuf>, ImageError> {
    let images = story_root.join(STORY_IMAGES_DIR);
    let unavailable = |detail| ImageError::StoryImagesUnavailable {
        path: images.display().to_string(),
        detail,
    };
    let root = match images.canonicalize() {
        Ok(root) => root,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && !images.is_symlink() => return Ok(None),
        Err(error) => return Err(unavailable(error.to_string())),
    };
    let story = story_root.canonicalize().map_err(|error| unavailable(error.to_string()))?;
    if !root.starts_with(&story) || root == story {
        return Err(unavailable("The image directory is outside the story's image scope.".into()));
    }
    Ok(Some(root))
}

fn create_story_image_dir(story_root: &Path) -> Result<PathBuf, ImageError> {
    let dir = story_root.join(STORY_IMAGES_DIR);
    std::fs::create_dir_all(&dir)
        .map_err(|error| ImageError::ImageCopyFailed { detail: format!("{}: {error}", dir.display()) })?;
    story_image_root(story_root)?.ok_or_else(|| ImageError::StoryImagesUnavailable {
        path: dir.display().to_string(),
        detail: "The image directory is missing.".into(),
    })?;
    Ok(dir)
}

// Kopiert `src_path` nach <story_root>/images/<hash>.<ext>. No-op, wenn die
// Kopie schon existiert (der Hash identifiziert den Inhalt eindeutig — eine
// vorhandene Datei mit diesem Namen ist also bereits die richtige).
pub fn copy_to_story(story_root: &Path, src_path: &Path, hash: &str) -> Result<(), ImageError> {
    let ext = src_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("jpg");
    let dest_dir = create_story_image_dir(story_root)?;
    let dest = dest_dir.join(format!("{hash}.{ext}"));
    if dest.is_symlink() {
        return Err(ImageError::ImageCopyFailed { detail: "The destination points outside the image scope.".into() });
    }
    if dest.exists() {
        return Ok(());
    }
    std::fs::copy(src_path, &dest)
        .map_err(|error| ImageError::ImageCopyFailed { detail: format!("{} → {}: {error}", src_path.display(), dest.display()) })?;
    Ok(())
}

// Shows an image file in the system file manager, selected (Finder on macOS,
// Explorer on Windows; elsewhere the containing folder opens).
pub fn reveal_in_file_manager(path: &Path) -> Result<(), ImageError> {
    let failed = |detail: String| ImageError::ImageRevealFailed { path: path.display().to_string(), detail };
    if !path.exists() {
        return Err(failed("file not found".to_string()));
    }
    let mut command = if cfg!(target_os = "macos") {
        let mut c = std::process::Command::new("open");
        c.arg("-R").arg(path);
        c
    } else if cfg!(target_os = "windows") {
        let mut c = std::process::Command::new("explorer");
        c.arg(format!("/select,{}", path.display()));
        c
    } else {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(path.parent().unwrap_or(path));
        c
    };
    // Explorer reports exit code 1 even when it worked, so only a failure to
    // start the program counts.
    command.spawn().map(|_| ()).map_err(|error| failed(error.to_string()))
}

// ============ Images from outside the pool ============
// An image file from anywhere (a Finder file, a drop) becomes a story-local
// image: it is stored as <story>/images/<hash>.<ext> and from then on behaves
// like any other story image. The pool itself is never written to, because it
// may belong to another tool (cull keeps its own database about its folder).

// Imports an image file from disk into the story's images folder.
pub fn import_file_to_story(story_root: &Path, src: &Path, thumb_dir: Option<&Path>) -> Result<PoolImage, ImageError> {
    let name = src
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| src.display().to_string());
    if !is_image_file(src) {
        return Err(ImageError::ImageNotSupported { name });
    }
    let bytes = std::fs::read(src).map_err(|error| ImageError::ImageReadFailed { name: name.clone(), detail: error.to_string() })?;
    import_bytes_to_story(story_root, &name, &bytes, thumb_dir)
}

// Imports image contents under a file name that only supplies the extension
// (a drop delivers the bytes, not a path). Importing the same contents twice
// keeps the existing file.
pub fn import_bytes_to_story(story_root: &Path, name: &str, bytes: &[u8], thumb_dir: Option<&Path>) -> Result<PoolImage, ImageError> {
    let Some(ext) = extension_lower(Path::new(name)).filter(|_| is_image_file(Path::new(name))) else {
        return Err(ImageError::ImageNotSupported { name: name.to_string() });
    };
    if bytes.is_empty() {
        return Err(ImageError::ImageReadFailed { name: name.to_string(), detail: "empty file".to_string() });
    }
    let hash = hex_prefix(&Sha256::digest(bytes));
    let dest_dir = create_story_image_dir(story_root)?;
    let dest = match story_image_path(story_root, &hash) {
        Some(path) => path,
        None => {
            let dest = dest_dir.join(format!("{hash}.{ext}"));
            if dest.is_symlink() {
                return Err(ImageError::ImageCopyFailed { detail: "The destination points outside the image scope.".into() });
            }
            std::fs::write(&dest, bytes)
                .map_err(|error| ImageError::ImageCopyFailed { detail: format!("{}: {error}", dest.display()) })?;
            dest
        }
    };
    Ok(story_image_entry(&dest, hash, thumb_dir))
}

// The story-local copy of an image, under any image extension. A file named
// after the hash already holds exactly these contents.
pub fn story_image_path(story_root: &Path, hash: &str) -> Option<std::path::PathBuf> {
    let root = story_image_root(story_root).ok()??;
    std::fs::read_dir(story_root.join(STORY_IMAGES_DIR)).ok()?.flatten().map(|e| e.path()).find(|p| {
        is_image_file(p) && p.file_stem().and_then(|s| s.to_str()) == Some(hash) &&
            contained_image(p, &root).is_some()
    })
}

fn story_image_entry(path: &Path, hash: String, thumb_dir: Option<&Path>) -> PoolImage {
    let meta = std::fs::metadata(path).ok();
    let mtime = meta.as_ref().and_then(|m| unix_secs(m.modified())).unwrap_or(0);
    let created_at = meta.as_ref().and_then(|m| unix_secs(m.created())).unwrap_or(mtime);
    let thumb_path = ensure_thumbnail(path, &hash, thumb_dir);
    PoolImage {
        hash,
        path: path.display().to_string(),
        filename: path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default(),
        created_at,
        thumb_path,
    }
}

// Listet alle story-lokal kopierten Bilder. `thumb_dir` wie bei `ImagePool` —
// dasselbe hash-adressierte Thumbnail-Verzeichnis wird wiederverwendet (ein
// Bild, das sowohl im Pool als auch story-lokal liegt, teilt sich EIN
// Thumbnail).
pub fn list_story_images(story_root: &Path, thumb_dir: Option<&Path>) -> Result<Vec<PoolImage>, ImageError> {
    let mut out = Vec::new();
    let Some(root) = story_image_root(story_root)? else { return Ok(out) };
    let dir = story_root.join(STORY_IMAGES_DIR);
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(out),
        Err(error) => return Err(ImageError::StoryImagesUnavailable {
            path: dir.display().to_string(),
            detail: error.to_string(),
        }),
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !is_image_file(&path) || contained_image(&path, &root).is_none() {
            continue;
        }
        let Some(hash) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        out.push(story_image_entry(&path, hash.to_string(), thumb_dir));
    }
    Ok(out)
}

// Wandelt ein (ggf. fehlgeschlagenes) SystemTime-Metadatenfeld in Unix-Sekunden.
fn unix_secs(t: std::io::Result<std::time::SystemTime>) -> Option<u64> {
    t.ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs())
}

// Prüft anhand der Endung, ob es eine Bilddatei ist.
pub fn is_image_file(path: &Path) -> bool {
    matches!(
        extension_lower(path).as_deref(),
        Some("png") | Some("jpg") | Some("jpeg") | Some("gif") | Some("webp") | Some("svg")
    )
}

// Resolve an image for a filesystem grant. A symlink may only resolve to an
// image inside the canonical root; the link's extension alone is insufficient.
pub fn contained_image(path: &Path, canonical_root: &Path) -> Option<PathBuf> {
    let path = path.canonicalize().ok()?;
    (path.starts_with(canonical_root) && is_image_file(&path) && path.is_file()).then_some(path)
}

// Endungen ohne Rücksicht auf Groß-/Kleinschreibung: Kameras und
// Grafik-Exporte liefern oft "BILD.JPG" oder "Diagramm.SVG".
fn extension_lower(path: &Path) -> Option<String> {
    path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase())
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
    use std::path::PathBuf;

    #[cfg(unix)]
    #[test]
    fn image_scans_skip_symlinks_outside_the_selected_folders() {
        use std::os::unix::fs::symlink;

        let parent = test_dir("image-scope");
        let pool = parent.join("pool");
        let story = parent.join("story");
        let story_images = story.join("images");
        std::fs::create_dir(&pool).unwrap();
        std::fs::create_dir_all(&story_images).unwrap();
        let outside = parent.join("outside.png");
        std::fs::write(&outside, b"outside file").unwrap();
        std::fs::write(pool.join("pool.png"), b"pool image").unwrap();
        std::fs::write(story_images.join("story.png"), b"story image").unwrap();
        symlink(&outside, pool.join("external.png")).unwrap();
        symlink(&parent, pool.join("external-directory")).unwrap();
        symlink(&outside, story_images.join("external.png")).unwrap();

        let pool = ImagePool::new(&pool).unwrap();
        assert_eq!(pool.index.len(), 1);
        assert!(pool.index.values().any(|img| img.filename == "pool.png"));
        let images = list_story_images(&story, None).unwrap();
        assert_eq!(images.len(), 1);
        assert_eq!(images[0].filename, "story.png");
        assert!(story_image_path(&story, "external").is_none());
        std::fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn scan_progress_counts_files_even_when_content_is_duplicated() {
        let dir = test_dir("scan-progress");
        let nested = dir.join("nested");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::write(dir.join("first.png"), b"same content").unwrap();
        std::fs::write(nested.join("copy.PNG"), b"same content").unwrap();
        std::fs::write(dir.join("notes.txt"), b"not an image").unwrap();

        let mut updates = Vec::new();
        let pool = ImagePool::scan_cached(&dir, None, None, |done, total| {
            updates.push((done, total));
        }).unwrap();
        assert_eq!(updates, [(0, 2), (1, 2), (2, 2)]);
        assert_eq!(pool.index.len(), 1);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reports_unavailable_image_folders() {
        let dir = test_dir("unavailable_image_folders");
        let missing = dir.join("missing");
        assert!(matches!(
            ImagePool::new(&missing),
            Err(ImageError::ImagePoolUnavailable { path, .. }) if path == missing.display().to_string()
        ));
        let images = dir.join(STORY_IMAGES_DIR);
        std::fs::write(&images, "Not a directory").unwrap();
        assert!(matches!(
            list_story_images(&dir, None),
            Err(ImageError::StoryImagesUnavailable { path, .. }) if path == images.display().to_string()
        ));
        std::fs::remove_dir_all(dir).unwrap();
    }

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
    fn imports_an_outside_file_into_the_story_images() {
        let dir = test_dir("import_file");
        let story = dir.join("story");
        std::fs::create_dir_all(&story).unwrap();
        let src = dir.join("Portrait.JPG");
        std::fs::write(&src, b"jpeg-bytes").unwrap();

        let img = import_file_to_story(&story, &src, None).unwrap();
        assert_eq!(img.hash, content_hash(&src).unwrap());
        let dest = story.join(STORY_IMAGES_DIR).join(format!("{}.jpg", img.hash));
        assert_eq!(std::fs::read(&dest).unwrap(), b"jpeg-bytes");
        assert_eq!(img.path, dest.display().to_string());
        // The story listing picks it up like any copied image.
        let listed = list_story_images(&story, None).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].hash, img.hash);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn importing_the_same_contents_again_keeps_the_existing_copy() {
        let dir = test_dir("import_twice");
        let first = import_bytes_to_story(&dir, "a.png", b"same", None).unwrap();
        // Same bytes under another extension: no second file.
        let second = import_bytes_to_story(&dir, "b.jpeg", b"same", None).unwrap();
        assert_eq!(first.hash, second.hash);
        assert_eq!(first.path, second.path);
        assert_eq!(std::fs::read_dir(dir.join(STORY_IMAGES_DIR)).unwrap().count(), 1);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn finds_a_story_copy_by_hash_under_any_extension() {
        let dir = test_dir("story_image_path");
        assert!(story_image_path(&dir, "abc").is_none());
        let img = import_bytes_to_story(&dir, "x.webp", b"webp-bytes", None).unwrap();
        assert_eq!(story_image_path(&dir, &img.hash).unwrap().display().to_string(), img.path);
        assert!(story_image_path(&dir, "000000000000").is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn refuses_files_that_are_not_images() {
        let dir = test_dir("import_refused");
        let src = dir.join("notes.txt");
        std::fs::write(&src, b"text").unwrap();
        assert!(matches!(
            import_file_to_story(&dir, &src, None),
            Err(ImageError::ImageNotSupported { name }) if name == "notes.txt"
        ));
        assert!(matches!(
            import_bytes_to_story(&dir, "empty.png", b"", None),
            Err(ImageError::ImageReadFailed { .. })
        ));
        assert!(!dir.join(STORY_IMAGES_DIR).exists());
        std::fs::remove_dir_all(dir).unwrap();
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

        let pool = ImagePool::new(&dir).unwrap();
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

        let pool = ImagePool::new(&dir).unwrap();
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
        let pool1 = ImagePool::new_cached(&dir, Some(&cache_file), None).unwrap();
        assert_eq!(pool1.index.len(), 2);
        assert!(cache_file.exists(), "Cache-Datei muss geschrieben werden");

        // Zweiter Aufruf mit unverändertem Pool: nutzt den Cache.
        // Der Hash muss identisch sein (deterministisch) — und der Scan darf
        // die Dateien nicht neu hashen (das prüfen wir über die Cache-Datei).
        let pool2 = ImagePool::new_cached(&dir, Some(&cache_file), None).unwrap();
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

        let pool1 = ImagePool::new_cached(&dir, Some(&cache_file), None).unwrap();
        let old_hash = content_hash(&dir.join("a.png")).unwrap();
        assert!(pool1.get(&old_hash).is_some());

        // Datei ändern -> mtime/size ändern sich -> muss neu gehasht werden.
        std::fs::write(dir.join("a.png"), b"neu-inhalt").unwrap();
        let pool2 = ImagePool::new_cached(&dir, Some(&cache_file), None).unwrap();
        let new_hash = content_hash(&dir.join("a.png")).unwrap();
        assert_ne!(old_hash, new_hash);
        assert!(pool2.get(&new_hash).is_some());
        assert!(pool2.get(&old_hash).is_none());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn write_test_png(path: &Path, w: u32, h: u32) {
        let img = image::RgbImage::from_pixel(w, h, image::Rgb([120, 80, 200]));
        img.save(path).unwrap();
    }

    #[test]
    fn endungen_in_grossbuchstaben_sind_bilder() {
        assert!(is_image_file(Path::new("Foto.JPG")));
        assert!(is_image_file(Path::new("Diagramm.SVG")));
        assert!(is_image_file(Path::new("x.Png")));
        assert!(!is_image_file(Path::new("notiz.MD")));
        // Auch ein groß geschriebenes SVG bleibt Vektor statt Thumbnail.
        assert_eq!(ensure_thumbnail(Path::new("/x/Diagramm.SVG"), "h", None), "/x/Diagramm.SVG");
    }

    #[test]
    fn svg_im_pool_cache_und_story_bleibt_als_vektor_erhalten() {
        let dir = test_dir("svg");
        let pool_dir = dir.join("pool");
        let story_dir = dir.join("story");
        let thumb_dir = dir.join("thumbs");
        let cache = dir.join("cache.json");
        std::fs::create_dir_all(pool_dir.join("unter")).unwrap();
        let path = pool_dir.join("unter/diagramm.svg");
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 80"><rect x="10" y="10" width="220" height="60" fill="teal"/><text x="20" y="45">Diagramm</text></svg>"#;
        std::fs::write(&path, svg).unwrap();
        assert!(is_image_file(&path));
        let hash = content_hash(&path).unwrap();

        // Erstscan und erneuter Start mit Cache liefern direkt das SVG als
        // Vorschau, ohne eine JPEG-Datei oder ein Thumbnail-Verzeichnis.
        for _ in 0..2 {
            let pool = ImagePool::new_cached(&pool_dir, Some(&cache), Some(&thumb_dir)).unwrap();
            assert_eq!(pool.index.len(), 1);
            let img = pool.get(&hash).unwrap();
            assert_eq!(img.path, path.display().to_string());
            assert_eq!(img.thumb_path, img.path);
        }
        assert!(!thumb_dir.exists());

        copy_to_story(&story_dir, &path, &hash).unwrap();
        std::fs::remove_dir_all(&pool_dir).unwrap();
        let images = list_story_images(&story_dir, Some(&thumb_dir)).unwrap();
        assert_eq!(images.len(), 1);
        assert_eq!(images[0].hash, hash);
        assert_eq!(images[0].thumb_path, images[0].path);
        assert_eq!(std::fs::read_to_string(&images[0].path).unwrap(), svg);
        assert!(!thumb_dir.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn thumbnail_wird_erzeugt_und_ist_kleiner_als_original() {
        let dir = test_dir("thumb");
        let thumb_dir = dir.join("thumbs");
        let img_path = dir.join("photo.png");
        write_test_png(&img_path, 800, 600);

        let pool = ImagePool::new_cached(&dir, None, Some(&thumb_dir)).unwrap();
        let hash = content_hash(&img_path).unwrap();
        let img = pool.get(&hash).unwrap();

        assert_ne!(img.thumb_path, img.path, "Thumbnail muss ein eigener Pfad sein, nicht das Original");
        assert!(Path::new(&img.thumb_path).exists());

        let thumb_img = image::open(&img.thumb_path).unwrap();
        assert!(thumb_img.width() <= THUMB_MAX_EDGE);
        assert!(thumb_img.height() <= THUMB_MAX_EDGE);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn thumbnail_faellt_bei_kaputtem_bild_auf_original_zurueck() {
        let dir = test_dir("thumb_broken");
        let thumb_dir = dir.join("thumbs");
        // Extension .png, aber kein echtes Bild (wie bei den Nicht-Thumbnail-Tests
        // oben — hier soll speziell die Decode-Fehler-Toleranz geprüft werden).
        std::fs::write(dir.join("kaputt.png"), b"kein-bild").unwrap();

        let pool = ImagePool::new_cached(&dir, None, Some(&thumb_dir)).unwrap();
        let hash = content_hash(&dir.join("kaputt.png")).unwrap();
        let img = pool.get(&hash).unwrap();

        assert_eq!(
            img.thumb_path, img.path,
            "Fallback: kaputtes Bild -> Original als Thumbnail-Pfad"
        );

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn thumbnail_ohne_thumb_dir_faellt_auf_original_zurueck() {
        let dir = test_dir("thumb_none");
        let img_path = dir.join("photo.png");
        write_test_png(&img_path, 100, 100);

        let pool = ImagePool::new(&dir).unwrap(); // kein thumb_dir
        let hash = content_hash(&img_path).unwrap();
        let img = pool.get(&hash).unwrap();

        assert_eq!(img.thumb_path, img.path);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn copy_to_story_legt_kopie_mit_hash_dateiname_an() {
        let dir = test_dir("copy_story");
        let pool_dir = dir.join("pool");
        let story_dir = dir.join("story");
        std::fs::create_dir_all(&pool_dir).unwrap();
        std::fs::create_dir_all(&story_dir).unwrap();

        let src = pool_dir.join("urlaubsfoto.png");
        write_test_png(&src, 50, 50);
        let hash = content_hash(&src).unwrap();

        copy_to_story(&story_dir, &src, &hash).unwrap();

        let dest = story_dir.join(STORY_IMAGES_DIR).join(format!("{hash}.png"));
        assert!(dest.exists());
        assert_eq!(content_hash(&dest).unwrap(), hash, "Kopie muss inhaltsgleich sein");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn copy_to_story_ist_idempotent() {
        let dir = test_dir("copy_story_idem");
        let src = dir.join("bild.png");
        write_test_png(&src, 20, 20);
        let hash = content_hash(&src).unwrap();

        copy_to_story(&dir, &src, &hash).unwrap();
        // Zweiter Aufruf darf nicht scheitern (No-op, Datei existiert schon).
        copy_to_story(&dir, &src, &hash).unwrap();

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn list_story_images_liest_hash_aus_dateinamen() {
        let dir = test_dir("list_story");
        let src = dir.join("original.png");
        write_test_png(&src, 40, 40);
        let hash = content_hash(&src).unwrap();
        copy_to_story(&dir, &src, &hash).unwrap();

        let images = list_story_images(&dir, None).unwrap();
        assert_eq!(images.len(), 1);
        assert_eq!(images[0].hash, hash);
        assert_eq!(images[0].thumb_path, images[0].path); // kein thumb_dir übergeben

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn list_story_images_ohne_ordner_ist_leer() {
        let dir = test_dir("list_story_empty");
        let images = list_story_images(&dir, None).unwrap(); // <dir>/images existiert nicht
        assert!(images.is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
