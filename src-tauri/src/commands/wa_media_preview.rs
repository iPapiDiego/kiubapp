//! Vista previa de documentos: caché en wa-media y QuickLook en macOS.
use super::{
    asset_file_url, authorize, checked_cache_file, downloaded, execute, invalid, validate_target,
    DOCX_MIME, PPTX_MIME, XLSX_MIME,
};
use crate::utils::error::{AppError, AppResult};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Webview};

const MAX_QUICKLOOK_BYTES: u64 = 2 * 1024 * 1024;
const QUICKLOOK_SPACE: &str = "quicklook\0";

/// Extensión de caché según el MIME; debe coincidir con `media/mime.go`.
#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
fn media_extension(mime: &str) -> &'static str {
    let base = mime
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match base.as_str() {
        "image/jpeg" => ".jpg",
        "image/png" => ".png",
        "image/webp" => ".webp",
        "video/mp4" => ".mp4",
        "video/quicktime" => ".mov",
        "audio/ogg" | "application/ogg" => ".ogg",
        "audio/mpeg" => ".mp3",
        "audio/mp4" => ".m4a",
        "audio/wav" | "audio/x-wav" | "audio/wave" => ".wav",
        "application/pdf" => ".pdf",
        "text/plain" => ".txt",
        "text/markdown" => ".md",
        "text/csv" => ".csv",
        "application/json" => ".json",
        DOCX_MIME => ".docx",
        XLSX_MIME => ".xlsx",
        PPTX_MIME => ".pptx",
        "application/vnd.oasis.opendocument.text" => ".odt",
        "application/vnd.oasis.opendocument.spreadsheet" => ".ods",
        "application/vnd.oasis.opendocument.presentation" => ".odp",
        "application/msword" => ".doc",
        "application/vnd.ms-excel" => ".xls",
        "application/vnd.ms-powerpoint" => ".ppt",
        _ => ".bin",
    }
}

fn hex_digest(digest: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        out.push(char::from(HEX[usize::from(byte >> 4)]));
        out.push(char::from(HEX[usize::from(byte & 0x0f)]));
    }
    out
}

fn media_key(chat: &str, id: &str) -> String {
    let mut context = ring::digest::Context::new(&ring::digest::SHA256);
    context.update(chat.as_bytes());
    context.update(&[0]);
    context.update(id.as_bytes());
    hex_digest(context.finish().as_ref())
}

/// Nombre de la miniatura de QuickLook dentro de `wa-media`: misma clave que
/// `media.key(QuickLookSpace+chat, id)` en Go, con extensión PNG.
#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
fn quicklook_cache_path(root: &Path, chat_jid: &str, message_id: &str) -> PathBuf {
    let key = media_key(&format!("{QUICKLOOK_SPACE}{chat_jid}"), message_id);
    root.join(format!("{key}.png"))
}

#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
fn original_cache_path(
    root: &Path,
    chat_jid: &str,
    message_id: &str,
    mime: &str,
) -> PathBuf {
    root.join(format!(
        "{}{}",
        media_key(chat_jid, message_id),
        media_extension(mime)
    ))
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
struct DocumentMeta {
    mime: String,
    file_name: String,
}

/// Lee del mensaje solo lo necesario para la vista previa; rechaza «ver una vez»
/// y cualquier mensaje que no sea un documento.
#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
fn parse_document_meta(page: &Value, message_id: &str) -> Option<DocumentMeta> {
    let message = page
        .get("messages")?
        .as_array()?
        .iter()
        .find(|item| item.get("id").and_then(Value::as_str) == Some(message_id))?;
    if message
        .get("view_once")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        return None;
    }
    if message.get("kind").and_then(Value::as_str) != Some("document") {
        return None;
    }
    let media = message.get("media")?;
    let mime = media
        .get("mime")
        .and_then(Value::as_str)?
        .trim()
        .to_ascii_lowercase();
    let file_name = media
        .get("file_name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    Some(DocumentMeta { mime, file_name })
}

#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
fn is_generic_mime(mime: &str) -> bool {
    matches!(
        mime,
        "" | "application/octet-stream"
            | "binary/octet-stream"
            | "application/unknown"
            | "application/x-unknown"
    )
}

#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
fn file_extension_hint(name: &str) -> Option<&str> {
    let (_, extension) = name.rsplit_once('.')?;
    if !extension.is_empty()
        && extension.len() <= 8
        && extension.bytes().all(|byte| byte.is_ascii_alphanumeric())
    {
        Some(extension)
    } else {
        None
    }
}

#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
fn valid_png_thumbnail(data: &[u8]) -> bool {
    if data.len() < 24 || !data.starts_with(b"\x89PNG\r\n\x1a\n") || &data[12..16] != b"IHDR" {
        return false;
    }
    let width = u32::from_be_bytes([data[16], data[17], data[18], data[19]]);
    let height = u32::from_be_bytes([data[20], data[21], data[22], data[23]]);
    width > 0 && height > 0 && width <= 4096 && height <= 4096
}

#[cfg(target_os = "macos")]
fn dir_identity(path: &Path) -> Option<(u64, u64)> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let meta = fs::metadata(path).ok()?;
        Some((meta.dev(), meta.ino()))
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        None
    }
}

fn existing_cache_root(root: &Path) -> Option<PathBuf> {
    let meta = fs::symlink_metadata(root).ok()?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return None;
    }
    root.canonicalize().ok()
}

fn media_cache_root(app: &AppHandle) -> AppResult<PathBuf> {
    app.path()
        .app_cache_dir()
        .map(|dir| dir.join("wa-media"))
        .map_err(|_| invalid())
}
/// URL de la vista previa de un documento; null si no está en caché o falló.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DocumentPreview {
    pub url: Option<String>,
}

#[cfg(target_os = "macos")]
async fn document_preview_macos(
    window: &Webview,
    app: &AppHandle,
    chat_jid: &str,
    message_id: &str,
    generate: bool,
) -> AppResult<DocumentPreview> {
    let page = execute(
        window,
        app,
        "messages_around",
        json!({"chat_jid":chat_jid,"message_id":message_id,"limit":1}),
    )
    .await
    .ok();
    let Some(meta) = page
        .as_ref()
        .and_then(|value| parse_document_meta(value, message_id))
    else {
        return Ok(DocumentPreview { url: None });
    };
    let cache_root = media_cache_root(app)?;
    if let Some(root) = existing_cache_root(&cache_root) {
        let cached = quicklook_cache_path(&root, chat_jid, message_id);
        if let Ok(file) = checked_cache_file(&cached, &root) {
            authorize(window, app)?;
            return Ok(DocumentPreview {
                url: Some(asset_file_url(&file)?),
            });
        }
    }
    let original: PathBuf;
    let source_mime: String;
    if let Some(root) = existing_cache_root(&cache_root) {
        let candidate = original_cache_path(&root, chat_jid, message_id, &meta.mime);
        if let Ok(file) = checked_cache_file(&candidate, &root) {
            original = file;
            source_mime = meta.mime.clone();
        } else if generate {
            let (path, mime, _) =
                downloaded(window, app, chat_jid.to_string(), message_id.to_string()).await?;
            original = path;
            source_mime = mime;
        } else {
            return Ok(DocumentPreview { url: None });
        }
    } else if generate {
        let (path, mime, _) =
            downloaded(window, app, chat_jid.to_string(), message_id.to_string()).await?;
        original = path;
        source_mime = mime;
    } else {
        return Ok(DocumentPreview { url: None });
    }
    let Some(root) = existing_cache_root(&cache_root) else {
        return Ok(DocumentPreview { url: None });
    };
    let before = dir_identity(&root);
    let thumbnail = quicklook_cache_path(&root, chat_jid, message_id);
    let temp = root.join(format!(".incoming-ql-{}.png", uuid::Uuid::new_v4()));
    let mime_hint = if is_generic_mime(&source_mime) {
        None
    } else {
        Some(source_mime.clone())
    };
    let extension = file_extension_hint(&meta.file_name).map(str::to_string);
    let input = original;
    let output = temp.clone();
    let generated = tauri::async_runtime::spawn_blocking(move || {
        crate::platform::macos_quicklook::generate(
            &input,
            &output,
            mime_hint.as_deref(),
            extension.as_deref(),
            std::time::Duration::from_secs(4),
        )
    })
    .await;
    if !matches!(generated, Ok(Ok(()))) || before.is_none() || dir_identity(&root) != before {
        let _ = fs::remove_file(&temp);
        return Ok(DocumentPreview { url: None });
    }
    let valid = (|| -> bool {
        let Ok(file) = fs::File::open(&temp) else {
            return false;
        };
        let mut data = Vec::new();
        if file
            .take(MAX_QUICKLOOK_BYTES + 1)
            .read_to_end(&mut data)
            .is_err()
        {
            return false;
        }
        data.len() as u64 <= MAX_QUICKLOOK_BYTES && valid_png_thumbnail(&data)
    })();
    if !valid {
        let _ = fs::remove_file(&temp);
        return Ok(DocumentPreview { url: None });
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&temp, fs::Permissions::from_mode(0o600));
    }
    if fs::rename(&temp, &thumbnail).is_err() {
        let _ = fs::remove_file(&temp);
        return Ok(DocumentPreview { url: None });
    }
    let Ok(file) = checked_cache_file(&thumbnail, &root) else {
        let _ = fs::remove_file(&thumbnail);
        return Ok(DocumentPreview { url: None });
    };
    authorize(window, app)?;
    Ok(DocumentPreview {
        url: Some(asset_file_url(&file)?),
    })
}

/// Vista previa de la primera página de un documento en macOS (QuickLook);
/// solo shell desbloqueada, por chat e id, nunca por ruta. En Linux no está disponible.
#[tauri::command]
pub async fn wa_document_preview(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    message_id: String,
    generate: Option<bool>,
) -> AppResult<DocumentPreview> {
    authorize(&window, &app)?;
    validate_target(&chat_jid, &message_id)?;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (&window, &app, &chat_jid, &message_id, generate);
        return Err(AppError::Unsupported);
    }
    #[cfg(target_os = "macos")]
    {
        document_preview_macos(&window, &app, &chat_jid, &message_id, generate == Some(true)).await
    }
}

#[cfg(test)]
#[path = "v18_b_media_tests.rs"]
mod v18_b_tests;
