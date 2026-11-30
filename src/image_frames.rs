// ============ Image frames ============
// Where the important part of an image is, so every frame (circle, square,
// 3:2, 2:3, a narrow strip) crops around it instead of around the middle.
// Stored per image (content hash) in <story>/images/image-meta.yaml, one line
// per image, sorted by hash, so diffs and checkpoints stay readable:
//
//   3fa9c2e81b04: {focus: [52, 18], zoom: 2.2}
//
// `focus` is x/y in percent of the image; `zoom` only applies to small round
// frames (portraits in the timeline). Images without an entry are framed
// around the middle. An entry can also store a free-text note per story.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::persistence;

pub const FILE_NAME: &str = "image-meta.yaml";
pub const MAX_ZOOM: f32 = 4.0;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ImageFrame {
    pub focus: [u8; 2],
    #[serde(default = "no_zoom", skip_serializing_if = "is_no_zoom")]
    pub zoom: f32,
}

fn no_zoom() -> f32 {
    1.0
}

fn is_no_zoom(zoom: &f32) -> bool {
    *zoom <= 1.0
}

impl ImageFrame {
    // Clamped to the valid range; zoom rounded to one decimal.
    pub fn normalized(self) -> ImageFrame {
        let zoom = if self.zoom.is_finite() { (self.zoom.clamp(1.0, MAX_ZOOM) * 10.0).round() / 10.0 } else { 1.0 };
        ImageFrame { focus: [self.focus[0].min(100), self.focus[1].min(100)], zoom }
    }

    pub fn is_default(&self) -> bool {
        self.focus == [50, 50] && self.zoom <= 1.0
    }
}

#[derive(Debug, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum ImageFrameError {
    ImageFramesUnreadable { path: String, detail: String },
    ImageFramesWriteFailed { path: String, detail: String },
}

pub fn file_path(story_root: &Path) -> PathBuf {
    story_root.join("images").join(FILE_NAME)
}

#[derive(Debug, Default, Deserialize)]
struct ImageMetadata {
    focus: Option<[u8; 2]>,
    #[serde(default = "no_zoom")]
    zoom: f32,
    note: Option<String>,
}

impl ImageMetadata {
    fn frame(&self) -> Option<ImageFrame> {
        let frame = ImageFrame { focus: self.focus.unwrap_or([50, 50]), zoom: self.zoom }.normalized();
        (!frame.is_default()).then_some(frame)
    }
}

type Metadata = BTreeMap<String, ImageMetadata>;

// Frame and note edits share one read-modify-write operation on the same file.
static METADATA_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn lock_metadata(path: &Path) -> Result<std::sync::MutexGuard<'static, ()>, ImageFrameError> {
    METADATA_LOCK.lock().map_err(|error| ImageFrameError::ImageFramesWriteFailed {
        path: path.display().to_string(),
        detail: error.to_string(),
    })
}

fn load_metadata(path: &Path) -> Result<Metadata, ImageFrameError> {
    let unreadable = |detail: String| ImageFrameError::ImageFramesUnreadable { path: path.display().to_string(), detail };
    let raw = match std::fs::read_to_string(path) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(e) => return Err(unreadable(e.to_string())),
    };
    let parsed: Option<Metadata> = serde_yaml::from_str(&raw).map_err(|e| unreadable(e.to_string()))?;
    Ok(parsed.unwrap_or_default().into_iter()
        .map(|(hash, meta)| (hash.to_ascii_lowercase(), meta))
        .collect())
}

fn frames(metadata: &Metadata) -> BTreeMap<String, ImageFrame> {
    metadata.iter().filter_map(|(hash, meta)| meta.frame().map(|frame| (hash.clone(), frame))).collect()
}

pub fn load(story_root: &Path) -> Result<BTreeMap<String, ImageFrame>, ImageFrameError> {
    let path = file_path(story_root);
    let _lock = lock_metadata(&path)?;
    Ok(frames(&load_metadata(&path)?))
}

pub fn load_notes(story_root: &Path) -> Result<BTreeMap<String, String>, ImageFrameError> {
    let path = file_path(story_root);
    let _lock = lock_metadata(&path)?;
    Ok(load_metadata(&path)?.into_iter().filter_map(|(hash, meta)| meta.note.map(|note| (hash, note))).collect())
}

fn render(metadata: &Metadata) -> String {
    let mut out = String::from("# Image metadata set in Sweb: focus = x, y in percent; zoom = for small round frames.\n");
    for (hash, meta) in metadata {
        let mut fields = Vec::new();
        if let Some(frame) = meta.frame() {
            fields.push(format!("focus: [{}, {}]", frame.focus[0], frame.focus[1]));
            if frame.zoom > 1.0 {
                fields.push(format!("zoom: {:.1}", frame.zoom));
            }
        }
        if let Some(note) = &meta.note {
            let quoted = serde_json::Value::String(note.clone()).to_string()
                .replace('\u{0085}', "\\u0085")
                .replace('\u{2028}', "\\u2028")
                .replace('\u{2029}', "\\u2029");
            fields.push(format!("note: {quoted}"));
        }
        out.push_str(&format!("{hash}: {{{}}}\n", fields.join(", ")));
    }
    out
}

fn update(story_root: &Path, hash: &str, change: impl FnOnce(&mut ImageMetadata)) -> Result<Metadata, ImageFrameError> {
    let path = file_path(story_root);
    let _lock = lock_metadata(&path)?;
    let mut metadata = load_metadata(&path)?;
    let hash = hash.to_ascii_lowercase();
    let entry = metadata.entry(hash.clone()).or_default();
    change(entry);
    if entry.frame().is_none() && entry.note.is_none() {
        metadata.remove(&hash);
    }

    let failed = |detail: String| ImageFrameError::ImageFramesWriteFailed { path: path.display().to_string(), detail };
    if metadata.is_empty() && !path.exists() {
        return Ok(metadata);
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| failed(e.to_string()))?;
    }
    persistence::write(&path, render(&metadata)).map_err(|e| failed(e.to_string()))?;
    Ok(metadata)
}

// Resetting the frame preserves the note and vice versa.
pub fn set(story_root: &Path, hash: &str, frame: Option<ImageFrame>) -> Result<BTreeMap<String, ImageFrame>, ImageFrameError> {
    let frame = frame.map(ImageFrame::normalized).filter(|frame| !frame.is_default());
    let metadata = update(story_root, hash, |entry| {
        entry.focus = frame.map(|frame| frame.focus);
        entry.zoom = frame.map_or(1.0, |frame| frame.zoom);
    })?;
    Ok(frames(&metadata))
}

pub fn set_note(story_root: &Path, hash: &str, note: String) -> Result<(), ImageFrameError> {
    update(story_root, hash, |entry| {
        entry.note = (!note.trim().is_empty()).then_some(note);
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn story(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sweb_frames_{}_{}", name, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn missing_file_means_no_frames() {
        let dir = story("missing");
        assert!(load(&dir).unwrap().is_empty());
        // Resetting an image that has no entry creates no file.
        assert!(set(&dir, "abc", None).unwrap().is_empty());
        assert!(!file_path(&dir).exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn writes_one_sorted_line_per_image_and_reads_it_back() {
        let dir = story("roundtrip");
        set(&dir, "bbbbbbbbbbbb", Some(ImageFrame { focus: [30, 60], zoom: 1.0 })).unwrap();
        set(&dir, "AAAAAAAAAAAA", Some(ImageFrame { focus: [52, 18], zoom: 2.2345 })).unwrap();
        let text = std::fs::read_to_string(file_path(&dir)).unwrap();
        let lines: Vec<&str> = text.lines().skip(1).collect();
        assert_eq!(lines, vec!["aaaaaaaaaaaa: {focus: [52, 18], zoom: 2.2}", "bbbbbbbbbbbb: {focus: [30, 60]}"]);
        let frames = load(&dir).unwrap();
        assert_eq!(frames["aaaaaaaaaaaa"], ImageFrame { focus: [52, 18], zoom: 2.2 });
        assert_eq!(frames["bbbbbbbbbbbb"].zoom, 1.0);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn default_frame_removes_the_entry_and_values_are_clamped() {
        let dir = story("clamp");
        set(&dir, "aaaaaaaaaaaa", Some(ImageFrame { focus: [200, 40], zoom: 9.0 })).unwrap();
        assert_eq!(load(&dir).unwrap()["aaaaaaaaaaaa"], ImageFrame { focus: [100, 40], zoom: 4.0 });
        let frames = set(&dir, "aaaaaaaaaaaa", Some(ImageFrame { focus: [50, 50], zoom: 1.0 })).unwrap();
        assert!(frames.is_empty());
        assert!(load(&dir).unwrap().is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn hand_written_entries_are_accepted_and_broken_files_reported() {
        let dir = story("hand");
        std::fs::create_dir_all(dir.join("images")).unwrap();
        std::fs::write(file_path(&dir), "abc:\n  focus: [10, 20]\n").unwrap();
        assert_eq!(load(&dir).unwrap()["abc"], ImageFrame { focus: [10, 20], zoom: 1.0 });
        std::fs::write(file_path(&dir), "abc: [not a frame").unwrap();
        assert!(matches!(load(&dir), Err(ImageFrameError::ImageFramesUnreadable { .. })));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn notes_round_trip_and_can_be_cleared_independently_of_frames() {
        let dir = story("notes");
        std::fs::create_dir_all(dir.join("images")).unwrap();
        std::fs::write(file_path(&dir), "abc: {focus: [25, 75], zoom: 2.0}\n").unwrap();
        let note = "Bildidee: \"ein Fenster\" # Entwurf\nZweite Zeile";
        set_note(&dir, "ABC", note.into()).unwrap();
        assert_eq!(load_notes(&dir).unwrap()["abc"], note);
        assert_eq!(load(&dir).unwrap()["abc"], ImageFrame { focus: [25, 75], zoom: 2.0 });
        assert_eq!(std::fs::read_to_string(file_path(&dir)).unwrap().lines().count(), 2);

        set(&dir, "abc", None).unwrap();
        assert!(load(&dir).unwrap().is_empty());
        assert_eq!(load_notes(&dir).unwrap()["abc"], note);

        let frame = ImageFrame { focus: [10, 20], zoom: 1.0 };
        set(&dir, "abc", Some(frame)).unwrap();
        set_note(&dir, "abc", " \n ".into()).unwrap();
        assert!(load_notes(&dir).unwrap().is_empty());
        assert_eq!(load(&dir).unwrap()["abc"], frame);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn concurrent_note_and_frame_writes_keep_both_fields() {
        let dir = story("concurrent");
        let frame = ImageFrame { focus: [30, 40], zoom: 1.5 };
        std::thread::scope(|scope| {
            scope.spawn(|| set(&dir, "abc", Some(frame)).unwrap());
            scope.spawn(|| set_note(&dir, "abc", "Skizze".into()).unwrap());
        });
        assert_eq!(load(&dir).unwrap()["abc"], frame);
        assert_eq!(load_notes(&dir).unwrap()["abc"], "Skizze");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
