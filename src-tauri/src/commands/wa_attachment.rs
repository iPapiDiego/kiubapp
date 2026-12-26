//! Reglas de validación de adjuntos y motivos tipados de rechazo.
use crate::utils::error::AppError;
use serde::Serialize;
use std::{
    fs,
    path::{Component, Path},
};

/// Límite de fotos y vídeos (64 MiB), igual que en el sidecar.
pub(super) const IMAGE_VIDEO_LIMIT_BYTES: u64 = 64 * 1024 * 1024;
/// Límite de audios y documentos (100 MiB), igual que en el sidecar.
pub(super) const DOCUMENT_LIMIT_BYTES: u64 = 100 * 1024 * 1024;

const IMAGE_EXTS: &[&str] = &["jpg", "jpeg", "png", "webp"];
const VIDEO_EXTS: &[&str] = &["mp4", "mov"];
const AUDIO_EXTS: &[&str] = &["ogg", "opus", "mp3", "wav", "m4a"];
const DOCUMENT_EXTS: &[&str] = &[
    "pdf", "txt", "csv", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "rtf", "odt", "ods", "odp",
    "zip", "md", "json",
];
const BLOCKED_EXTS: &[&str] = &[
    "app", "command", "sh", "exe", "js", "html", "htm", "bat", "cmd", "com", "dmg", "pkg",
    "desktop", "jar", "ps1",
];

/// Motivo interno de rechazo de un archivo; no contiene rutas ni nombres.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum AttachmentProblem {
    UnsupportedFormat,
    TooLarge(u32),
    Invalid,
}

/// Rechazo que viaja a la interfaz para avisar en la bandeja sin exponer rutas.
#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RejectedAttachment {
    pub(super) code: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) limit_mb: Option<u32>,
}

impl AttachmentProblem {
    pub(super) fn rejected(self) -> Option<RejectedAttachment> {
        match self {
            Self::UnsupportedFormat => Some(RejectedAttachment {
                code: "media_unsupported_format",
                limit_mb: None,
            }),
            Self::TooLarge(limit_mb) => Some(RejectedAttachment {
                code: "media_too_large",
                limit_mb: Some(limit_mb),
            }),
            Self::Invalid => None,
        }
    }

    /// Error tipado que se devuelve por IPC cuando el envío no puede continuar.
    pub(super) fn error(self) -> AppError {
        match self {
            Self::UnsupportedFormat => AppError::MediaUnsupportedFormat,
            Self::TooLarge(_) => AppError::MediaTooLarge,
            Self::Invalid => AppError::InvalidInput("Archivo o parámetros no permitidos".into()),
        }
    }
}

fn extension_of(path: &Path) -> String {
    path.extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn kind_extensions(kind: &str) -> Option<&'static [&'static str]> {
    match kind {
        "image" => Some(IMAGE_EXTS),
        "video" => Some(VIDEO_EXTS),
        "audio" => Some(AUDIO_EXTS),
        "document" => Some(DOCUMENT_EXTS),
        _ => None,
    }
}

fn limit_bytes(kind: &str) -> u64 {
    if matches!(kind, "image" | "video") {
        IMAGE_VIDEO_LIMIT_BYTES
    } else {
        DOCUMENT_LIMIT_BYTES
    }
}

/// Tipo de adjunto que corresponde a la extensión, sin mirar el contenido.
pub(super) fn guess_kind(path: &Path) -> Option<&'static str> {
    let ext = extension_of(path);
    if BLOCKED_EXTS.contains(&ext.as_str()) {
        return None;
    }
    ["image", "video", "audio", "document"]
        .into_iter()
        .find(|kind| kind_extensions(kind).is_some_and(|list| list.contains(&ext.as_str())))
}

/// Valida ruta, enlaces, tamaño y extensión admitida para el tipo pedido.
pub(super) fn validate_attachment(path: &Path, kind: &str) -> Result<(), AttachmentProblem> {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return Err(AttachmentProblem::Invalid);
    }
    // Solo se admiten enlaces de directorio del sistema conocidos en macOS.
    for ancestor in path.ancestors() {
        let Ok(metadata) = fs::symlink_metadata(ancestor) else {
            return Err(AttachmentProblem::Invalid);
        };
        if metadata.file_type().is_symlink()
            && !(cfg!(target_os = "macos")
                && matches!(ancestor.to_str(), Some("/tmp" | "/var" | "/etc")))
        {
            return Err(AttachmentProblem::Invalid);
        }
    }
    let Ok(real) = path.canonicalize() else {
        return Err(AttachmentProblem::Invalid);
    };
    let Ok(info) = fs::metadata(&real) else {
        return Err(AttachmentProblem::Invalid);
    };
    if !info.is_file() {
        return Err(AttachmentProblem::Invalid);
    }
    let limit = limit_bytes(kind);
    if info.len() > limit {
        return Err(AttachmentProblem::TooLarge((limit / (1024 * 1024)) as u32));
    }
    let ext = extension_of(path);
    if BLOCKED_EXTS.contains(&ext.as_str())
        || !kind_extensions(kind).is_some_and(|list| list.contains(&ext.as_str()))
        || info.len() == 0
    {
        return Err(AttachmentProblem::UnsupportedFormat);
    }
    Ok(())
}

/// Igual que `validate_attachment`, pero deduce el tipo por la extensión (arrastre).
pub(super) fn classify_attachment(path: &Path) -> Result<&'static str, AttachmentProblem> {
    let kind = guess_kind(path).ok_or(AttachmentProblem::UnsupportedFormat)?;
    validate_attachment(path, kind)?;
    Ok(kind)
}

/// Comprobación booleana histórica usada por etapas, pruebas y revalidaciones.
pub(super) fn valid_attachment(path: &Path, kind: &str) -> bool {
    validate_attachment(path, kind).is_ok()
}

#[cfg(test)]
#[path = "wa_attachment_tests.rs"]
mod tests;
