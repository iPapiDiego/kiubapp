//! Operaciones de multimedia: selección nativa y acceso restringido a caché.
use super::wa_save::suggested_name;
use crate::{
    commands::wa::{authorize, request},
    services::wa_protocol::{valid_chat_jid, valid_writable_chat_jid},
    utils::error::{AppError, AppResult},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
};
use tauri::{AppHandle, Manager, Webview};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

fn invalid() -> AppError {
    AppError::InvalidInput("Archivo o parámetros no permitidos".into())
}
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 256
}
fn validate_target(jid: &str, id: &str) -> AppResult<()> {
    if valid_chat_jid(jid) && valid_id(id) {
        Ok(())
    } else {
        Err(invalid())
    }
}
fn validate_writable_target(jid: &str, id: &str) -> AppResult<()> {
    if valid_writable_chat_jid(jid) && valid_id(id) {
        Ok(())
    } else {
        Err(invalid())
    }
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GalleryParams {
    kinds: Vec<String>,
    chat_jid: Option<String>,
    before: Option<String>,
    limit: u16,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StarredParams {
    before: Option<String>,
    limit: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    chat_jid: Option<String>,
}
fn valid_page(before: &Option<String>, limit: u16) -> bool {
    (1..=100).contains(&limit) && before.as_ref().is_none_or(|v| v.len() <= 2048)
}
impl GalleryParams {
    fn valid(&self) -> bool {
        valid_page(&self.before, self.limit)
            && self.chat_jid.as_ref().is_none_or(|v| valid_chat_jid(v))
            && !self.kinds.is_empty()
            && self.kinds.len() <= 6
            && self.kinds.iter().all(|v| {
                matches!(
                    v.as_str(),
                    "image" | "video" | "audio" | "voice" | "document" | "sticker"
                )
            })
            && self
                .kinds
                .iter()
                .enumerate()
                .all(|(i, v)| !self.kinds[..i].contains(v))
    }
}
async fn execute(
    window: &Webview,
    app: &AppHandle,
    cmd: &'static str,
    args: Value,
) -> AppResult<Value> {
    authorize(window, app)?;
    let data = request(app.clone(), cmd, args).await?;
    authorize(window, app)?;
    Ok(data)
}
#[tauri::command]
pub async fn wa_message_thumb(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    message_id: String,
) -> AppResult<Value> {
    validate_target(&chat_jid, &message_id)?;
    execute(
        &window,
        &app,
        "message_thumb",
        json!({"chat_jid":chat_jid,"message_id":message_id}),
    )
    .await
}
#[tauri::command]
pub async fn wa_gallery_list(
    window: Webview,
    app: AppHandle,
    params: GalleryParams,
) -> AppResult<Value> {
    if !params.valid() {
        return Err(invalid());
    };
    execute(&window, &app, "gallery_list", json!(params)).await
}
#[tauri::command]
pub async fn wa_starred_list(
    window: Webview,
    app: AppHandle,
    params: StarredParams,
) -> AppResult<Value> {
    let valid_chat = params.chat_jid.as_deref().is_none_or(valid_chat_jid);
    if !valid_page(&params.before, params.limit) || !valid_chat {
        return Err(invalid());
    };
    execute(&window, &app, "starred_list", json!(params)).await
}
#[tauri::command]
pub async fn wa_star(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    message_id: String,
    starred: bool,
) -> AppResult<Value> {
    validate_writable_target(&chat_jid, &message_id)?;
    execute(
        &window,
        &app,
        "star",
        json!({"chat_jid":chat_jid,"message_id":message_id,"starred":starred}),
    )
    .await
}
fn valid_attachment(path: &Path, kind: &str) -> bool {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return false;
    };
    // Solo se admiten enlaces de directorio del sistema conocidos en macOS.
    for ancestor in path.ancestors() {
        let Ok(metadata) = fs::symlink_metadata(ancestor) else {
            return false;
        };
        if metadata.file_type().is_symlink()
            && !(cfg!(target_os = "macos")
                && matches!(ancestor.to_str(), Some("/tmp" | "/var" | "/etc")))
        {
            return false;
        }
    }
    let Ok(real) = path.canonicalize() else {
        return false;
    };
    let Ok(info) = fs::metadata(&real) else {
        return false;
    };
    if !info.is_file() {
        return false;
    }
    let limit = if matches!(kind, "image" | "video") {
        64 * 1024 * 1024
    } else {
        100 * 1024 * 1024
    };
    if info.len() == 0 || info.len() > limit {
        return false;
    };
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if matches!(
        ext.as_str(),
        "app"
            | "command"
            | "sh"
            | "exe"
            | "js"
            | "html"
            | "htm"
            | "bat"
            | "cmd"
            | "com"
            | "dmg"
            | "pkg"
            | "desktop"
            | "jar"
            | "ps1"
    ) {
        return false;
    };
    match kind {
        "image" => matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp"),
        "video" => matches!(ext.as_str(), "mp4" | "mov"),
        "audio" => matches!(ext.as_str(), "ogg" | "opus" | "mp3" | "wav" | "m4a"),
        "document" => matches!(
            ext.as_str(),
            "pdf"
                | "txt"
                | "csv"
                | "doc"
                | "docx"
                | "xls"
                | "xlsx"
                | "ppt"
                | "pptx"
                | "rtf"
                | "odt"
                | "ods"
                | "odp"
        ),
        _ => false,
    }
}
fn valid_send(
    jid: &str,
    kind: &str,
    caption: &Option<String>,
    reply: &Option<String>,
    client_id: &str,
) -> bool {
    valid_writable_chat_jid(jid)
        && matches!(kind, "image" | "video" | "audio" | "document")
        && caption.as_ref().is_none_or(|v| v.chars().count() <= 65536)
        && reply.as_ref().is_none_or(|v| valid_id(v))
        && uuid::Uuid::parse_str(client_id).is_ok_and(|u| u.to_string() == client_id)
}
pub(super) fn checked_cache_file(path: &Path, root: &Path) -> AppResult<PathBuf> {
    if path.components().any(|c| c == Component::ParentDir) {
        return Err(invalid());
    };
    if fs::symlink_metadata(root)
        .map_err(|_| invalid())?
        .file_type()
        .is_symlink()
    {
        return Err(invalid());
    }
    let root = root.canonicalize().map_err(|_| invalid())?;
    let path = path.strip_prefix(&root).map_err(|_| invalid())?;
    let mut current = root.clone();
    for part in path.components() {
        if !matches!(part, Component::Normal(_)) {
            return Err(invalid());
        };
        current.push(part);
        if fs::symlink_metadata(&current)
            .map_err(|_| invalid())?
            .file_type()
            .is_symlink()
        {
            return Err(invalid());
        }
    }
    let real = current.canonicalize().map_err(|_| invalid())?;
    if !real.starts_with(&root) || !real.is_file() {
        return Err(invalid());
    };
    Ok(real)
}
pub(super) async fn downloaded(
    window: &Webview,
    app: &AppHandle,
    chat_jid: String,
    message_id: String,
) -> AppResult<(PathBuf, String, Option<PathBuf>)> {
    validate_target(&chat_jid, &message_id)?;
    fetched(window, app, download_args(&chat_jid, &message_id, false)).await
}
/// `sound` pide el audio de un sticker en lugar de su imagen.
fn download_args(chat_jid: &str, message_id: &str, sound: bool) -> Value {
    let mut args = json!({"chat_jid":chat_jid,"message_id":message_id});
    if sound {
        args["sound"] = Value::Bool(true);
    }
    args
}
async fn fetched(
    window: &Webview,
    app: &AppHandle,
    args: Value,
) -> AppResult<(PathBuf, String, Option<PathBuf>)> {
    let data = execute(window, app, "media_download", args).await?;
    let path = data
        .get("path")
        .and_then(Value::as_str)
        .ok_or_else(invalid)?;
    let mime = data
        .get("mime")
        .and_then(Value::as_str)
        .ok_or_else(invalid)?
        .to_string();
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|_| invalid())?
        .join("wa-media");
    // La vista previa es opcional: si no valida, se muestra el original.
    let preview = data
        .get("preview")
        .and_then(Value::as_str)
        .and_then(|preview| checked_cache_file(Path::new(preview), &root).ok());
    Ok((checked_cache_file(Path::new(path), &root)?, mime, preview))
}
/// Origen del protocolo de assets, igual que `convertFileSrc` de Tauri.
fn asset_origin() -> &'static str {
    if cfg!(any(windows, target_os = "android")) {
        "http://asset.localhost"
    } else {
        "asset://localhost"
    }
}

/// Codifica una ruta como `encodeURIComponent`, que es lo que espera `convert_file_src`.
fn encode_asset_path(path: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut encoded = String::with_capacity(path.len());
    for byte in path.bytes() {
        if byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            )
        {
            encoded.push(char::from(byte));
        } else {
            encoded.push('%');
            encoded.push(char::from(HEX[usize::from(byte >> 4)]));
            encoded.push(char::from(HEX[usize::from(byte & 0x0f)]));
        }
    }
    encoded
}

/// URL del protocolo de assets con la ruta codificada que valida `protocol/asset.rs`.
fn asset_file_url(path: &Path) -> AppResult<String> {
    let path = path.to_str().ok_or_else(invalid)?;
    Ok(format!("{}/{}", asset_origin(), encode_asset_path(path)))
}

#[tauri::command]
pub async fn wa_media_open(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    message_id: String,
    sound: Option<bool>,
) -> AppResult<Value> {
    validate_target(&chat_jid, &message_id)?;
    let args = download_args(&chat_jid, &message_id, sound == Some(true));
    let (path, mime, preview) = fetched(&window, &app, args).await?;
    let mut source = json!({"url": asset_file_url(&path)?, "mime": mime});
    if let Some(preview) = preview {
        source["preview_url"] = Value::String(asset_file_url(&preview)?);
    }
    Ok(source)
}
#[tauri::command]
pub async fn wa_media_save_as(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    message_id: String,
) -> AppResult<bool> {
    let (source, _, _) = downloaded(&window, &app, chat_jid.clone(), message_id.clone()).await?;
    // Los estados no están entre los mensajes: se propone el nombre genérico.
    let page = execute(
        &window,
        &app,
        "messages_around",
        json!({"chat_jid":chat_jid,"message_id":message_id,"limit":1}),
    )
    .await
    .ok();
    let name = suggested_name(
        page.as_ref()
            .and_then(|page| original_name(page, &message_id)),
        &source,
    );
    let handle = app.clone();
    let target = tauri::async_runtime::spawn_blocking(move || {
        handle
            .dialog()
            .file()
            .set_file_name(name)
            .blocking_save_file()
    })
    .await
    .map_err(|_| invalid())?;
    let Some(target) = target else {
        return Ok(false);
    };
    authorize(&window, &app)?;
    let target = target.into_path().map_err(|_| invalid())?;
    let cache_root = app
        .path()
        .app_cache_dir()
        .map_err(|_| invalid())?
        .join("wa-media");
    super::wa_save::save_confirmed(&source, &target, &cache_root)?;
    Ok(true)
}
/// Tipos que se pueden abrir y la extensión segura de cada uno. La lista coincide
/// con `OPENABLE_DOCUMENT_MIMES` del frontend.
fn open_extension(mime: &str) -> Option<&'static str> {
    match mime.split(';').next().unwrap_or("") {
        "application/pdf" => Some("pdf"),
        "text/plain" => Some("txt"),
        "text/markdown" => Some("md"),
        "text/csv" => Some("csv"),
        "application/json" => Some("json"),
        _ => None,
    }
}
fn safe_document(path: &Path, mime: &str) -> bool {
    let Some(extension) = open_extension(mime) else {
        return false;
    };
    let mut buf = [0u8; 512];
    let Ok(mut f) = fs::File::open(path) else {
        return false;
    };
    let Ok(n) = f.read(&mut buf) else {
        return false;
    };
    if extension == "pdf" {
        return buf[..n].starts_with(b"%PDF-");
    }
    !buf[..n].contains(&0)
        && !buf[..n].starts_with(b"#!")
        && !String::from_utf8_lossy(&buf[..n])
            .to_ascii_lowercase()
            .contains("<html")
}
/// Ruta que se entrega al sistema: solo si su extensión es la del tipo, nunca la
/// que eligiera el remitente.
fn openable_path<'a>(path: &'a Path, mime: &str) -> AppResult<&'a Path> {
    let extension = open_extension(mime).ok_or_else(invalid)?;
    let matches = path.extension().is_some_and(|current| current == extension);
    if !matches || !safe_document(path, mime) {
        return Err(invalid());
    }
    Ok(path)
}
/// Nombre original del mensaje dentro de una página de `messages_around`.
fn original_name<'a>(page: &'a Value, message_id: &str) -> Option<&'a str> {
    page.get("messages")?
        .as_array()?
        .iter()
        .find(|message| message.get("id").and_then(Value::as_str) == Some(message_id))?
        .get("media")?
        .get("file_name")?
        .as_str()
}
#[tauri::command]
pub async fn wa_open_document(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    message_id: String,
) -> AppResult<()> {
    let (path, mime, _) = downloaded(&window, &app, chat_jid, message_id).await?;
    let path = openable_path(&path, &mime)?;
    authorize(&window, &app)?;
    app.opener()
        .open_path(path.to_str().ok_or_else(invalid)?, None::<&str>)
        .map_err(|_| invalid())
}

#[path = "wa_staging.rs"]
mod staging;
pub use staging::DroppedFiles;
#[path = "wa_drop.rs"]
pub mod drop_files;
pub use drop_files::capture_drop;

#[cfg(test)]
#[path = "wa_media_tests.rs"]
mod tests;
