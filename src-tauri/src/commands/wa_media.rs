//! Operaciones de multimedia: selección nativa y acceso restringido a caché.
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
}
fn valid_page(before: &Option<String>, limit: u16) -> bool {
    (1..=100).contains(&limit) && before.as_ref().map_or(true, |v| v.len() <= 2048)
}
impl GalleryParams {
    fn valid(&self) -> bool {
        valid_page(&self.before, self.limit)
            && self.chat_jid.as_ref().map_or(true, |v| valid_chat_jid(v))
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
    if !valid_page(&params.before, params.limit) {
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
    if path
        .ancestors()
        .any(|p| fs::symlink_metadata(p).map_or(true, |v| v.file_type().is_symlink()))
    {
        return false;
    }
    let Ok(info) = fs::symlink_metadata(path) else {
        return false;
    };
    if !info.file_type().is_file() {
        return false;
    };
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
        && caption
            .as_ref()
            .map_or(true, |v| v.chars().count() <= 65536)
        && reply.as_ref().map_or(true, |v| valid_id(v))
        && uuid::Uuid::parse_str(client_id).is_ok_and(|u| u.to_string() == client_id)
}
#[tauri::command]
pub async fn wa_pick_and_send(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    kind: String,
    caption: Option<String>,
    reply_to: Option<String>,
    client_id: String,
) -> AppResult<Option<Value>> {
    authorize(&window, &app)?;
    if !valid_send(&chat_jid, &kind, &caption, &reply_to, &client_id) {
        return Err(invalid());
    };
    let handle = app.clone();
    let selected =
        tauri::async_runtime::spawn_blocking(move || handle.dialog().file().blocking_pick_file())
            .await
            .map_err(|_| invalid())?;
    let Some(path) = selected else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|_| invalid())?;
    if !valid_attachment(&path, &kind) {
        return Err(invalid());
    };
    let path = path.to_str().ok_or_else(invalid)?;
    let value=execute(&window,&app,"send_media",json!({"chat_jid":chat_jid,"path":path,"kind":kind,"caption":caption,"reply_to":reply_to,"client_id":client_id})).await?;
    Ok(Some(value))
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
async fn downloaded(
    window: &Webview,
    app: &AppHandle,
    chat_jid: String,
    message_id: String,
) -> AppResult<(PathBuf, String)> {
    validate_target(&chat_jid, &message_id)?;
    let data = execute(
        window,
        app,
        "media_download",
        json!({"chat_jid":chat_jid,"message_id":message_id}),
    )
    .await?;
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
    Ok((checked_cache_file(Path::new(path), &root)?, mime))
}
#[tauri::command]
pub async fn wa_media_open(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    message_id: String,
) -> AppResult<Value> {
    let (path, mime) = downloaded(&window, &app, chat_jid, message_id).await?;
    let base = if cfg!(target_os = "linux") {
        "http://asset.localhost"
    } else {
        "asset://localhost"
    };
    let mut url = tauri::Url::parse(base).map_err(|_| invalid())?;
    url.set_path(path.to_str().ok_or_else(invalid)?);
    Ok(json!({"url":url.to_string(),"mime":mime}))
}
#[tauri::command]
pub async fn wa_media_save_as(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    message_id: String,
) -> AppResult<bool> {
    let (source, _) = downloaded(&window, &app, chat_jid, message_id).await?;
    let handle = app.clone();
    let target = tauri::async_runtime::spawn_blocking(move || {
        handle
            .dialog()
            .file()
            .set_file_name("archivo")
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
fn safe_document(path: &Path, mime: &str) -> bool {
    let mut buf = [0u8; 512];
    let Ok(mut f) = fs::File::open(path) else {
        return false;
    };
    let Ok(n) = f.read(&mut buf) else {
        return false;
    };
    match mime.split(';').next().unwrap_or("") {
        "application/pdf" => buf[..n].starts_with(b"%PDF-"),
        "text/plain" => {
            !buf[..n].contains(&0)
                && !buf[..n].starts_with(b"#!")
                && !String::from_utf8_lossy(&buf[..n])
                    .to_ascii_lowercase()
                    .contains("<html")
        }
        _ => false,
    }
}
#[tauri::command]
pub async fn wa_open_document(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    message_id: String,
) -> AppResult<()> {
    let (path, mime) = downloaded(&window, &app, chat_jid, message_id).await?;
    if !safe_document(&path, &mime) {
        return Err(invalid());
    };
    authorize(&window, &app)?;
    app.opener()
        .open_path(path.to_str().ok_or_else(invalid)?, None::<&str>)
        .map_err(|_| invalid())
}

/// Rutas recibidas del evento nativo, nunca proporcionadas por la UI.
#[derive(Default)]
pub struct DroppedFiles(std::sync::Mutex<DropState>);
#[derive(Default)]
struct DropState {
    files: Vec<Option<PathBuf>>,
    expires: Option<std::time::Instant>,
}
pub fn capture_drop(view: &Webview, event: &tauri::WebviewEvent) {
    use tauri::Emitter;
    if view.label() != "shell" {
        return;
    };
    let tauri::WebviewEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event else {
        return;
    };
    let app = view.app_handle();
    let unlocked = app
        .state::<crate::services::lock::LockService>()
        .status()
        .is_ok_and(|v| !v.locked);
    let state = app.state::<DroppedFiles>();
    if let Ok(mut dropped) = state.0.lock() {
        dropped.files.clear();
        dropped.expires = None;
        if unlocked {
            dropped.files = paths.iter().take(20).cloned().map(Some).collect();
            dropped.expires = Some(std::time::Instant::now() + std::time::Duration::from_secs(120));
            let _ = app.emit_to(
                "shell",
                "wa://files-dropped",
                json!({"count":dropped.files.len()}),
            );
        }
    };
}
#[tauri::command]
#[allow(clippy::too_many_arguments)] // Parámetros explícitos del contrato IPC.
pub async fn wa_send_dropped(
    window: Webview,
    app: AppHandle,
    index: usize,
    chat_jid: String,
    kind: String,
    caption: Option<String>,
    reply_to: Option<String>,
    client_id: String,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !valid_send(&chat_jid, &kind, &caption, &reply_to, &client_id) {
        return Err(invalid());
    };
    let path = {
        let state = app.state::<DroppedFiles>();
        let mut dropped = state.0.lock().map_err(|_| invalid())?;
        if dropped
            .expires
            .map_or(true, |expires| std::time::Instant::now() > expires)
        {
            dropped.files.clear();
            return Err(invalid());
        }
        dropped
            .files
            .get_mut(index)
            .and_then(Option::take)
            .ok_or_else(invalid)?
    };
    if !valid_attachment(&path, &kind) {
        return Err(invalid());
    };
    let path = path.to_str().ok_or_else(invalid)?;
    execute(&window,&app,"send_media",json!({"chat_jid":chat_jid,"path":path,"kind":kind,"caption":caption,"reply_to":reply_to,"client_id":client_id})).await
}

#[cfg(test)]
#[path = "wa_media_tests.rs"]
mod tests;
