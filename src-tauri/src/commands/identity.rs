//! Nombre e icono de la aplicación (Ajustes > Apariencia).

use crate::services::identity::{IdentityService, IdentityView, MAX_ICON_BYTES};
use crate::services::identity_apply;
use crate::utils::error::{AppError, AppResult};
use std::io::Read;
use tauri::{AppHandle, State, Webview};
use tauri_plugin_dialog::DialogExt;

fn applied(app: &AppHandle, service: &IdentityService) -> IdentityView {
    identity_apply::apply(app);
    service.view()
}

/// También con la app bloqueada: la pantalla de bloqueo muestra el nombre.
#[tauri::command]
pub fn identity_get(
    window: Webview,
    service: State<'_, IdentityService>,
) -> AppResult<IdentityView> {
    super::lock::authorize(&window)?;
    Ok(service.view())
}

#[tauri::command]
pub async fn identity_set_name(
    window: Webview,
    app: AppHandle,
    service: State<'_, IdentityService>,
    name: String,
) -> AppResult<IdentityView> {
    super::wa::authorize(&window, &app)?;
    service.set_name(&name)?;
    Ok(applied(&app, &service))
}

#[tauri::command]
pub async fn identity_set_icon(
    window: Webview,
    app: AppHandle,
    service: State<'_, IdentityService>,
    icon: String,
) -> AppResult<IdentityView> {
    super::wa::authorize(&window, &app)?;
    if icon == "custom" {
        service.use_custom_icon()?;
    } else {
        service.set_builtin_icon(&icon)?;
    }
    Ok(applied(&app, &service))
}

/// El archivo lo elige el usuario en el diálogo nativo: la interfaz nunca envía rutas.
#[tauri::command]
pub async fn identity_pick_icon(
    window: Webview,
    app: AppHandle,
    service: State<'_, IdentityService>,
) -> AppResult<IdentityView> {
    super::wa::authorize(&window, &app)?;
    let Some(file) = app
        .dialog()
        .file()
        .add_filter("Imagen PNG", &["png"])
        .blocking_pick_file()
    else {
        return Ok(service.view());
    };
    let path = file.into_path().map_err(|_| AppError::IdentityIcon)?;
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .and_then(|file| file.take(MAX_ICON_BYTES as u64 + 1).read_to_end(&mut bytes))
        .map_err(|_| AppError::IdentityIcon)?;
    service.set_custom_icon(&bytes)?;
    Ok(applied(&app, &service))
}

#[tauri::command]
pub async fn identity_reset(
    window: Webview,
    app: AppHandle,
    service: State<'_, IdentityService>,
) -> AppResult<IdentityView> {
    super::wa::authorize(&window, &app)?;
    service.reset()?;
    Ok(applied(&app, &service))
}
