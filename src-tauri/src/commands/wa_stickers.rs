//! Biblioteca de stickers de la cuenta: listar, abrir, importar y guardar.
//!
//! El archivo que se importa se elige en un diálogo nativo, se copia a una
//! carpeta privada (`0700`, archivo `0600`) y se valida sobre esa copia. La ruta
//! original y la copia temporal nunca llegan a la interfaz.
use super::wa::{authorize, request};
use super::wa_outgoing::{asset_file_url, ensure_private_root, invalid, read_prefix};
use super::wa_outgoing_rules as rules;
use crate::services::wa_protocol::valid_writable_chat_jid;
use crate::utils::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager, Webview};
use tauri_plugin_dialog::DialogExt;

/// Tamaño máximo de un WebP animado (1 MiB); los fijos se limitan en el sidecar.
const MAX_STICKER_BYTES: u64 = 1024 * 1024;
/// Guardados máximos que devuelve la biblioteca.
const MAX_SAVED: usize = 100;
/// Recientes máximas que devuelve la biblioteca.
const MAX_RECENT: usize = 40;

/// Sticker de la biblioteca local, sin sus bytes ni rutas.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sticker {
    pub id: String,
    pub width: u32,
    pub height: u32,
    pub animated: bool,
    pub saved: bool,
}

impl Sticker {
    fn valid(&self) -> bool {
        rules::valid_sticker_id(&self.id)
            && (1..=512).contains(&self.width)
            && (1..=512).contains(&self.height)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StickerListResponse {
    saved: Vec<Sticker>,
    recent: Vec<Sticker>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StickerResponse {
    sticker: Sticker,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StickerOpenResponse {
    path: String,
    mime: String,
    size: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StickerSavedParams {
    sticker_id: String,
    saved: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StickerSaveMessageParams {
    chat_jid: String,
    message_id: String,
}

fn internal() -> AppError {
    AppError::Internal("No se pudo completar la acción".into())
}

fn valid_import(data: &[u8]) -> bool {
    data.len() >= 12 && &data[0..4] == b"RIFF" && &data[8..12] == b"WEBP"
}

fn parse_sticker(data: Value) -> AppResult<Sticker> {
    let response: StickerResponse = serde_json::from_value(data).map_err(|_| invalid())?;
    if !response.sticker.valid() {
        return Err(invalid());
    }
    Ok(response.sticker)
}

/// Carpeta privada de copias temporales para importar stickers.
fn imports_root(data_dir: &Path) -> PathBuf {
    data_dir.join("wa-media").join("sticker-import")
}

/// Borra copias temporales de importación al iniciar, bloquear o cerrar sesión.
pub(crate) fn purge_imports(data_dir: &Path) {
    let root = imports_root(data_dir);
    if fs::symlink_metadata(&root).is_ok_and(|meta| meta.is_dir() && !meta.file_type().is_symlink())
    {
        let _ = fs::remove_dir_all(root);
    }
}

/// Copia temporal que se borra al soltar el valor, aunque falle la importación.
struct ImportCopy {
    path: PathBuf,
}

impl Drop for ImportCopy {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

fn pick_and_copy(app: &AppHandle, data_dir: &Path) -> AppResult<Option<ImportCopy>> {
    let Some(file) = app
        .dialog()
        .file()
        .add_filter("Sticker WebP", &["webp"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let source = file.into_path().map_err(|_| invalid())?;
    let root = imports_root(data_dir);
    ensure_private_root(&root)?;
    let path = root.join(format!("{}.webp", uuid::Uuid::new_v4()));
    let copy = ImportCopy { path };
    super::wa_outgoing::copy_private(&source, &copy.path, MAX_STICKER_BYTES)?;
    let prefix = read_prefix(&copy.path, 12)?;
    if !valid_import(&prefix) {
        return Err(AppError::MediaUnsupportedFormat);
    }
    Ok(Some(copy))
}

/// Lista la biblioteca: hasta 100 guardados y 40 recientes, sin bytes.
#[tauri::command]
pub async fn wa_sticker_list(window: Webview, app: AppHandle) -> AppResult<Value> {
    authorize(&window, &app)?;
    let result = request(app.clone(), "sticker_list", json!({})).await;
    authorize(&window, &app)?;
    let data = result?;
    let parsed: StickerListResponse = serde_json::from_value(data).map_err(|_| invalid())?;
    if parsed.saved.len() > MAX_SAVED
        || parsed.recent.len() > MAX_RECENT
        || !parsed.saved.iter().all(Sticker::valid)
        || !parsed.recent.iter().all(Sticker::valid)
    {
        return Err(invalid());
    }
    Ok(json!({"saved": parsed.saved, "recent": parsed.recent}))
}

/// Devuelve una URL local de la copia en caché del sticker elegido.
#[tauri::command]
pub async fn wa_sticker_open(
    window: Webview,
    app: AppHandle,
    sticker_id: String,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !rules::valid_sticker_id(&sticker_id) {
        return Err(invalid());
    }
    let result = request(
        app.clone(),
        "sticker_open",
        json!({"sticker_id": sticker_id}),
    )
    .await;
    authorize(&window, &app)?;
    let data = result?;
    let opened: StickerOpenResponse = serde_json::from_value(data).map_err(|_| invalid())?;
    if opened.mime.split(';').next() != Some("image/webp") || opened.size == 0 {
        return Err(invalid());
    }
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|_| invalid())?
        .join("wa-media");
    let real = super::wa_media::checked_cache_file(Path::new(&opened.path), &root)?;
    let size = fs::metadata(&real).map_err(|_| invalid())?.len();
    Ok(json!({
        "url": asset_file_url(&real)?,
        "mime": "image/webp",
        "size": size,
    }))
}

/// Importa un `.webp` elegido en el diálogo nativo y lo guarda en la biblioteca.
#[tauri::command]
pub async fn wa_sticker_import(window: Webview, app: AppHandle) -> AppResult<Option<Sticker>> {
    authorize(&window, &app)?;
    let data_dir = app.path().app_data_dir().map_err(|_| internal())?;
    let handle = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || pick_and_copy(&handle, &data_dir))
        .await
        .map_err(|_| internal())??;
    // La app pudo bloquearse o cambiar de cuenta con el diálogo abierto.
    authorize(&window, &app)?;
    let Some(copy) = picked else {
        return Ok(None);
    };
    let path = copy
        .path
        .to_str()
        .filter(|value| value.starts_with('/') && value.len() <= 4096)
        .ok_or_else(invalid)?;
    let result = request(app.clone(), "sticker_import", json!({"path": path})).await;
    drop(copy);
    authorize(&window, &app)?;
    let data = result?;
    Ok(Some(parse_sticker(data)?))
}

/// Marca o desmarca un sticker como guardado.
#[tauri::command]
pub async fn wa_sticker_set_saved(
    window: Webview,
    app: AppHandle,
    params: StickerSavedParams,
) -> AppResult<()> {
    authorize(&window, &app)?;
    if !rules::valid_sticker_id(&params.sticker_id) {
        return Err(invalid());
    }
    let args = json!({"sticker_id": params.sticker_id, "saved": params.saved});
    let result = request(app.clone(), "sticker_set_saved", args).await;
    authorize(&window, &app)?;
    result?;
    Ok(())
}

/// Guarda en la biblioteca un sticker recibido en un chat.
#[tauri::command]
pub async fn wa_sticker_save_message(
    window: Webview,
    app: AppHandle,
    params: StickerSaveMessageParams,
) -> AppResult<Sticker> {
    authorize(&window, &app)?;
    if !valid_writable_chat_jid(&params.chat_jid)
        || params.message_id.is_empty()
        || params.message_id.len() > 256
    {
        return Err(invalid());
    }
    let args = json!({"chat_jid": params.chat_jid, "message_id": params.message_id});
    let result = request(app.clone(), "sticker_save_message", args).await;
    authorize(&window, &app)?;
    let data = result?;
    parse_sticker(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sticker_ids_and_shapes_are_bounded() {
        let id = "a1".repeat(32);
        let sticker = |id: String, width: u32| Sticker {
            id,
            width,
            height: 512,
            animated: false,
            saved: true,
        };
        assert!(sticker(id.clone(), 512).valid());
        assert!(!sticker(id, 513).valid());
        assert!(!sticker("A1".repeat(32), 512).valid());
        assert!(valid_import(b"RIFF\x10\x00\x00\x00WEBPVP8 "));
        assert!(!valid_import(b"RIFF\x10\x00\x00\x00PNG "));
        let parsed = parse_sticker(json!({
            "sticker": {"id": "a1".repeat(32), "width": 512, "height": 256, "animated": true, "saved": true}
        }));
        assert!(parsed.is_ok());
        assert!(parse_sticker(json!({"sticker": {"id": "x"}})).is_err());
        assert!(parse_sticker(json!({"path": "/privado"})).is_err());
    }

    #[test]
    fn import_purge_never_follows_links() {
        let base = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("wa-stickers-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(base.join("wa-media")).unwrap();
        let root = imports_root(&base);
        fs::create_dir_all(&root).unwrap();
        let file = root.join("temporal.webp");
        fs::write(&file, b"datos").unwrap();
        purge_imports(&base);
        assert!(!file.exists());
        fs::remove_dir_all(base).unwrap();
    }
}
