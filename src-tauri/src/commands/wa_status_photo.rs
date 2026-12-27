//! Estados con foto: selección nativa, copia privada, confirmación y publicación.
//!
//! La foto elegida se copia a una carpeta privada (`0700`, archivo `0600`) antes
//! de validarla y nunca se devuelve su ruta: la interfaz solo recibe un token y
//! una URL local de la copia. La copia se borra al publicar, cancelar, bloquear
//! o cambiar de cuenta.
use super::wa::{authorize, request};
use super::wa_outgoing::{
    asset_file_url, copy_private, ensure_private_root, invalid, valid_id, valid_uuid,
};
use super::wa_outgoing_rules as rules;
use crate::utils::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
};
use tauri::{AppHandle, Webview};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// Límite previo del archivo elegido (64 MiB, igual que las fotos adjuntas).
const MAX_STATUS_PHOTO_BYTES: u64 = 64 * 1024 * 1024;
const MIME_JPEG: &str = "image/jpeg";
const MIME_PNG: &str = "image/png";

/// Carpeta privada donde viven las copias de estados con foto.
pub(crate) fn root_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("wa-media").join("status-photo")
}

fn purge_dir(root: &Path) {
    if fs::symlink_metadata(root).is_ok_and(|meta| meta.is_dir() && !meta.file_type().is_symlink())
    {
        let _ = fs::remove_dir_all(root);
    }
}

fn internal() -> AppError {
    AppError::Internal("No se pudo completar la acción".into())
}

#[derive(Clone)]
struct PendingPhoto {
    token: String,
    path: PathBuf,
}

/// Estado de la foto de estado pendiente en este equipo.
#[derive(Default)]
pub struct StatusPhotos {
    root: Mutex<Option<PathBuf>>,
    pending: Mutex<Option<PendingPhoto>>,
}

impl StatusPhotos {
    fn pending(&self) -> MutexGuard<'_, Option<PendingPhoto>> {
        self.pending.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Fija la carpeta privada y borra restos de ejecuciones anteriores.
    pub fn init(&self, app_data_dir: &Path) {
        let root = root_path(app_data_dir);
        if let Ok(mut slot) = self.root.lock() {
            *slot = Some(root.clone());
        }
        self.pending().take();
        purge_dir(&root);
    }

    /// Borra la copia pendiente y la carpeta (bloqueo, cierre de sesión o salida).
    pub fn purge(&self) {
        self.pending().take();
        let root = self.root.lock().ok().and_then(|slot| slot.clone());
        if let Some(root) = root {
            purge_dir(&root);
        }
    }

    fn root(&self) -> Option<PathBuf> {
        self.root.lock().ok().and_then(|slot| slot.clone())
    }

    fn get(&self, token: &str) -> Option<PendingPhoto> {
        self.pending()
            .as_ref()
            .filter(|photo| photo.token == token)
            .cloned()
    }

    fn replace(&self, photo: PendingPhoto) -> Option<PendingPhoto> {
        self.pending().replace(photo)
    }

    /// Quita la foto pendiente si coincide con el token y devuelve el archivo a borrar.
    fn remove_token(&self, token: &str) -> Option<PathBuf> {
        let mut pending = self.pending();
        if pending.as_ref().is_some_and(|photo| photo.token == token) {
            pending.take().map(|photo| photo.path)
        } else {
            None
        }
    }

    fn take_any(&self) -> Option<PathBuf> {
        self.pending().take().map(|photo| photo.path)
    }
}

/// Respuesta de `wa_status_photo_pick`: la ruta de la copia no sale de Rust.
#[derive(Serialize)]
pub struct StatusPhotoPreview {
    pub token: String,
    pub url: String,
    pub mime: String,
}

#[derive(Clone)]
struct PreparedPhoto {
    token: String,
    path: PathBuf,
    mime: &'static str,
}

fn sniff_image(prefix: &[u8]) -> Option<(&'static str, &'static str)> {
    if prefix.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some((MIME_JPEG, "jpg"))
    } else if prefix.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some((MIME_PNG, "png"))
    } else {
        None
    }
}

/// Después de copiar a la carpeta privada, valida el formato y renombra la copia.
fn copy_for_status(app: &AppHandle, root: &Path) -> AppResult<Option<PreparedPhoto>> {
    let Some(file) = app
        .dialog()
        .file()
        .add_filter("Fotos JPEG o PNG", &["jpg", "jpeg", "png"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let source = file.into_path().map_err(|_| invalid())?;
    ensure_private_root(root)?;
    let token = uuid::Uuid::new_v4().to_string();
    let temporary = root.join(format!("{token}.part"));
    copy_private(&source, &temporary, MAX_STATUS_PHOTO_BYTES)?;
    let result = (|| -> AppResult<PreparedPhoto> {
        let prefix = super::wa_outgoing::read_prefix(&temporary, 8)?;
        let (mime, extension) = sniff_image(&prefix).ok_or(AppError::MediaUnsupportedFormat)?;
        let final_path = root.join(format!("{token}.{extension}"));
        if fs::symlink_metadata(&final_path).is_ok() {
            return Err(invalid());
        }
        fs::rename(&temporary, &final_path).map_err(|_| invalid())?;
        Ok(PreparedPhoto {
            token,
            path: final_path,
            mime,
        })
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result.map(Some)
}

/// Abre el diálogo nativo de foto JPEG/PNG y devuelve la vista previa privada.
#[tauri::command]
pub async fn wa_status_photo_pick(
    window: Webview,
    app: AppHandle,
    state: tauri::State<'_, StatusPhotos>,
) -> AppResult<Option<StatusPhotoPreview>> {
    authorize(&window, &app)?;
    let root = state.root().ok_or_else(internal)?;
    let handle = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || copy_for_status(&handle, &root))
        .await
        .map_err(|_| internal())??;
    if let Err(error) = authorize(&window, &app) {
        if let Some(photo) = &picked {
            let _ = fs::remove_file(&photo.path);
        }
        return Err(error);
    }
    let Some(photo) = picked else {
        return Ok(None);
    };
    let url = match asset_file_url(&photo.path) {
        Ok(url) => url,
        Err(error) => {
            let _ = fs::remove_file(&photo.path);
            return Err(error);
        }
    };
    let old = state.replace(PendingPhoto {
        token: photo.token.clone(),
        path: photo.path,
    });
    if let Some(old) = old {
        let _ = fs::remove_file(old.path);
    }
    Ok(Some(StatusPhotoPreview {
        token: photo.token,
        url,
        mime: photo.mime.to_string(),
    }))
}

/// Descarta la foto pendiente y borra su copia privada.
#[tauri::command]
pub async fn wa_status_photo_clear(
    window: Webview,
    app: AppHandle,
    state: tauri::State<'_, StatusPhotos>,
) -> AppResult<()> {
    authorize(&window, &app)?;
    let removed = state.take_any();
    let result = match removed {
        Some(path) => tauri::async_runtime::spawn_blocking(move || {
            let _ = fs::remove_file(path);
        })
        .await
        .map_err(|_| internal()),
        None => Ok(()),
    };
    authorize(&window, &app)?;
    result
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StatusPhotoPostParams {
    token: String,
    caption: Option<String>,
    client_id: String,
}

impl StatusPhotoPostParams {
    fn valid(&self) -> bool {
        valid_uuid(&self.token)
            && rules::valid_status_caption(self.caption.as_deref())
            && valid_uuid(&self.client_id)
    }
}

fn parse_privacy(data: Value) -> AppResult<(&'static str, usize)> {
    let kind = data
        .get("type")
        .and_then(Value::as_str)
        .ok_or_else(invalid)?;
    let count = data
        .get("count")
        .and_then(Value::as_u64)
        .and_then(|value| usize::try_from(value).ok())
        .ok_or_else(invalid)?;
    match kind {
        "contacts" => Ok(("contacts", count)),
        "blacklist" => Ok(("blacklist", count)),
        "whitelist" => Ok(("whitelist", count)),
        _ => Err(invalid()),
    }
}

async fn confirm(window: &Webview, app: &AppHandle, title: &str, prompt: &str) -> AppResult<bool> {
    authorize(window, app)?;
    let (send, receive) = std::sync::mpsc::channel();
    app.dialog()
        .message(prompt)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |accepted| {
            let _ = send.send(accepted);
        });
    let confirmed = tauri::async_runtime::spawn_blocking(move || receive.recv().unwrap_or(false))
        .await
        .map_err(|_| internal())?;
    authorize(window, app)?;
    Ok(confirmed)
}

fn pending_error() -> AppError {
    AppError::InvalidInput("La foto ya no está disponible".into())
}

fn private_file_ready(root: &Path, photo: &PendingPhoto) -> bool {
    let Ok(root) = root.canonicalize() else {
        return false;
    };
    let Ok(real) = photo.path.canonicalize() else {
        return false;
    };
    real.starts_with(&root)
        && fs::symlink_metadata(&photo.path)
            .is_ok_and(|meta| meta.file_type().is_file() && !meta.file_type().is_symlink())
}

/// Pide la privacidad, confirma de forma nativa con la audiencia y publica la foto.
#[tauri::command]
pub async fn wa_status_post_photo(
    window: Webview,
    app: AppHandle,
    state: tauri::State<'_, StatusPhotos>,
    params: StatusPhotoPostParams,
) -> AppResult<Option<Value>> {
    authorize(&window, &app)?;
    if !params.valid() {
        return Err(invalid());
    }
    let pending = state.get(&params.token).ok_or_else(pending_error)?;
    let root = state.root().ok_or_else(internal)?;
    if !private_file_ready(&root, &pending) {
        state.remove_token(&params.token);
        return Err(pending_error());
    }
    let privacy_result = request(app.clone(), "status_privacy", json!({})).await;
    authorize(&window, &app)?;
    let privacy = privacy_result?;
    let (kind, count) = parse_privacy(privacy)?;
    let audience = rules::status_audience_text(kind, count);
    let prompt = format!("¿Publicar este estado con foto? {audience}");
    if !confirm(&window, &app, "Publicar estado", &prompt).await? {
        if let Some(path) = state.remove_token(&params.token) {
            let _ = fs::remove_file(path);
        }
        return Ok(None);
    }
    let current = state.get(&params.token).ok_or_else(pending_error)?;
    if current.path != pending.path {
        return Err(pending_error());
    }
    let path = current.path.to_str().ok_or_else(invalid)?;
    if !path.starts_with('/') || path.len() > 4096 {
        return Err(invalid());
    }
    let caption = params
        .caption
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let args = json!({
        "path": path,
        "caption": caption,
        "client_id": params.client_id,
    });
    let result = request(app.clone(), "status_post_photo", args).await;
    authorize(&window, &app)?;
    let data = match result {
        Ok(data) => data,
        Err(error) => {
            // Un rechazo de formato o tamaño no se arregla reintentando la misma copia.
            if matches!(
                error,
                AppError::MediaUnsupportedFormat
                    | AppError::MediaTooLarge
                    | AppError::InvalidInput(_)
            ) {
                if let Some(path) = state.remove_token(&params.token) {
                    let _ = fs::remove_file(path);
                }
            }
            return Err(error);
        }
    };
    if let Some(path) = state.remove_token(&params.token) {
        let _ = fs::remove_file(path);
    }
    Ok(Some(data))
}

/// Borra un estado propio tras confirmarlo de forma nativa.
#[tauri::command]
pub async fn wa_status_delete(
    window: Webview,
    app: AppHandle,
    id: String,
) -> AppResult<Option<Value>> {
    authorize(&window, &app)?;
    if !valid_id(&id) {
        return Err(invalid());
    }
    if !confirm(&window, &app, "Eliminar estado", "¿Eliminar este estado?").await? {
        return Ok(None);
    }
    authorize(&window, &app)?;
    let result = request(app.clone(), "status_delete", json!({"id": id})).await;
    authorize(&window, &app)?;
    Ok(Some(result?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn privacy_must_be_known_and_counted() {
        assert_eq!(
            parse_privacy(json!({"type": "contacts", "count": 0})).unwrap(),
            ("contacts", 0)
        );
        assert_eq!(
            parse_privacy(json!({"type": "whitelist", "count": 5})).unwrap(),
            ("whitelist", 5)
        );
        for bad in [
            json!({"type": "otra", "count": 1}),
            json!({"type": "contacts", "count": -1}),
            json!({"type": "contacts"}),
            json!({"count": 1}),
            json!(null),
        ] {
            assert!(parse_privacy(bad).is_err());
        }
    }

    #[test]
    fn photo_format_and_params_are_validated() {
        assert_eq!(sniff_image(&[0xFF, 0xD8, 0xFF, 0xE0]).unwrap().0, MIME_JPEG);
        assert_eq!(
            sniff_image(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A])
                .unwrap()
                .0,
            MIME_PNG
        );
        assert!(sniff_image(b"RIFF\0\0\0\0WEBP").is_none());
        let post = |token: &str, caption: Option<&str>, client_id: &str| StatusPhotoPostParams {
            token: token.into(),
            caption: caption.map(str::to_owned),
            client_id: client_id.into(),
        };
        let uuid = "550e8400-e29b-41d4-a716-446655440000";
        assert!(post(uuid, Some(&"á".repeat(700)), uuid).valid());
        assert!(!post(uuid, Some(&"á".repeat(701)), uuid).valid());
        assert!(!post("no", None, uuid).valid());
        assert!(!post(uuid, None, "no").valid());
        let parsed: Result<StatusPhotoPostParams, _> = serde_json::from_value(json!({
            "token": uuid, "caption": null, "clientId": uuid
        }));
        assert!(parsed.is_ok());
        let unknown: Result<StatusPhotoPostParams, _> = serde_json::from_value(json!({
            "token": uuid, "caption": null, "clientId": uuid, "path": "/x"
        }));
        assert!(unknown.is_err());
    }

    #[test]
    fn private_copy_rejects_links_and_excess_size() {
        let base = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("wa-status-photo-{}", uuid::Uuid::new_v4()));
        let root = base.join("private");
        fs::create_dir_all(&base).unwrap();
        ensure_private_root(&root).unwrap();
        let source = base.join("source.bin");
        fs::write(&source, b"12345").unwrap();
        let dest = root.join("copy.bin");
        assert_eq!(copy_private(&source, &dest, 5).unwrap(), 5);
        assert_eq!(fs::read(&dest).unwrap(), b"12345");
        assert!(matches!(
            copy_private(&source, &root.join("big.bin"), 4),
            Err(AppError::MediaTooLarge)
        ));
        #[cfg(unix)]
        {
            let link = base.join("link.bin");
            std::os::unix::fs::symlink(&source, &link).unwrap();
            assert!(copy_private(&link, &root.join("link-copy.bin"), 5).is_err());
        }
        fs::remove_dir_all(base).unwrap();
    }
}
