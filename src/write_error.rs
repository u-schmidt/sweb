//! Stable error codes for writes exposed to the desktop UI.
use serde::Serialize;
use std::{fmt, io, path::Path};

#[derive(Debug, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum WriteError {
    InvalidEntityId {
        id: String,
    },
    EntityIdTaken {
        id: String,
    },
    VersionIdTaken {
        id: String,
        scene_id: String,
    },
    EntityNotFound {
        id: String,
    },
    AmbiguousEntity {
        id: String,
        detail: String,
    },
    EntityTypeMismatch {
        id: String,
        expected: String,
        actual: String,
    },
    FileAlreadyExists {
        path: String,
    },
    InvalidEntityType {
        entity_type: String,
    },
    InvalidDocumentRole {
        role: String,
    },
    InvalidStoryTitle,
    EmptySceneTitle,
    SplitProseMissing,
    SplitMarkerMissing,
    SplitTextBeforeMissing,
    SplitTextAfterMissing,
    RenameCleanupIncomplete {
        detail: String,
    },
    TimelineCycle {
        id: String,
    },
    InvalidFrontmatter {
        path: String,
    },
    FileChanged {
        path: String,
    },
    // Fields this save changed that someone else changed differently since the UI read them.
    FieldsChanged {
        path: String,
        fields: Vec<String>,
    },
    PermissionDenied {
        path: String,
        detail: String,
    },
    DuplicateBatchEntry {
        id: String,
    },
    WriteFailed {
        detail: String,
    },
}

impl WriteError {
    pub(crate) fn exists(path: &Path) -> Self {
        Self::FileAlreadyExists {
            path: path.display().to_string(),
        }
    }

    pub(crate) fn io(path: &Path, error: io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::AlreadyExists => Self::exists(path),
            io::ErrorKind::PermissionDenied => Self::PermissionDenied {
                path: path.display().to_string(),
                detail: error.to_string(),
            },
            _ => Self::WriteFailed {
                detail: format!("{}: {error}", path.display()),
            },
        }
    }
}

impl From<String> for WriteError {
    fn from(detail: String) -> Self {
        Self::WriteFailed { detail }
    }
}

impl From<WriteError> for String {
    fn from(error: WriteError) -> Self {
        error.to_string()
    }
}

impl fmt::Display for WriteError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidEntityId { id } => write!(f, "Ungültige Entitäts-ID: {id}"),
            Self::EntityIdTaken { id } => write!(f, "Entitäts-ID '{id}' existiert bereits"),
            Self::VersionIdTaken { id, scene_id } => {
                write!(f, "Version '{id}' von '{scene_id}' existiert bereits")
            }
            Self::EntityNotFound { id } => write!(f, "Entität '{id}' nicht gefunden"),
            Self::AmbiguousEntity { id, detail } => {
                write!(f, "Mehrdeutige Identität '{id}': {detail}")
            }
            Self::EntityTypeMismatch {
                id,
                expected,
                actual,
            } => write!(f, "Entität '{id}' hat Typ {actual}, erwartet {expected}"),
            Self::FileAlreadyExists { path } => write!(f, "Datei existiert bereits: {path}"),
            Self::InvalidEntityType { entity_type } => {
                write!(f, "Unbekannter Entitätstyp: {entity_type}")
            }
            Self::InvalidDocumentRole { role } => write!(f, "Unbekannte Dokument-Rolle: {role}"),
            Self::InvalidStoryTitle => {
                write!(f, "Aus dem Story-Titel lässt sich keine ID ableiten")
            }
            Self::EmptySceneTitle => f.write_str("Die Szene braucht einen Titel"),
            Self::SplitProseMissing => f.write_str("Keine Ausformulierung in dieser Version"),
            Self::SplitMarkerMissing => f.write_str("Diese Trennlinie gibt es nicht mehr"),
            Self::SplitTextBeforeMissing => f.write_str("Vor dieser Trennlinie steht kein Text"),
            Self::SplitTextAfterMissing => f.write_str("Nach dieser Trennlinie steht kein Text"),
            Self::RenameCleanupIncomplete { detail } => {
                write!(f, "Szene umbenannt, aber alte Dateien sind zurückgeblieben: {detail}")
            }
            Self::TimelineCycle { id } => {
                write!(f, "Einfügen nach '{id}' würde einen Zyklus erzeugen")
            }
            Self::InvalidFrontmatter { path } => {
                write!(f, "Kein abgeschlossenes Frontmatter: {path}")
            }
            Self::FileChanged { path } => write!(f, "Datei wurde seit dem Lesen geändert: {path}"),
            Self::FieldsChanged { path, fields } => {
                write!(f, "Felder wurden inzwischen anders geändert ({}): {path}", fields.join(", "))
            }
            Self::PermissionDenied { path, detail } => write!(f, "{path}: {detail}"),
            Self::DuplicateBatchEntry { id } => {
                write!(f, "Mehrfaches Update für '{id}' in einer Charge")
            }
            Self::WriteFailed { detail } => f.write_str(detail),
        }
    }
}

impl std::error::Error for WriteError {}
