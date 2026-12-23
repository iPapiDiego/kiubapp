//! Comandos generales de la aplicación: metadatos y gestión de caché.

use crate::platform;
use crate::services::cache::{clear_disk_cache, MemoryCache};
use crate::utils::error::{AppError, AppResult};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

/// Información básica de la aplicación expuesta al frontend.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    /// Nombre del producto.
    pub name: String,
    /// Versión actual del paquete.
    pub version: String,
    /// Plataforma de ejecución (`macos`, `linux` u `other`).
    pub platform: &'static str,
}

/// Resultado de limpiar la caché en memoria y en disco sin borrar la sesión.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClearCacheResult {
    /// Cantidad de entradas eliminadas de la caché en memoria.
    pub memory_entries_cleared: usize,
    /// Cantidad de archivos o carpetas eliminados de la caché en disco.
    pub disk_entries_cleared: u64,
}

/// Devuelve información básica de la aplicación y la plataforma actual.
#[tauri::command]
pub fn get_app_info(window: tauri::Webview, app: AppHandle) -> AppResult<AppInfo> {
    super::lock::authorize(&window)?;
    let package = app.package_info();
    Ok(AppInfo {
        name: package.name.clone(),
        version: package.version.to_string(),
        platform: platform::current_platform(),
    })
}

/// Limpia la caché en memoria y en disco sin cerrar la sesión de WhatsApp Web.
#[tauri::command]
pub async fn clear_app_cache(
    window: tauri::Webview,
    app: AppHandle,
    cache: State<'_, MemoryCache>,
) -> AppResult<ClearCacheResult> {
    super::wa::authorize(&window, &app)?;
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|_| AppError::Internal("No se pudo acceder a la caché".into()))?;
    let bridge = app
        .state::<std::sync::Arc<crate::services::wa_bridge::WaBridge>>()
        .inner()
        .clone();
    let clear = tauri::async_runtime::spawn_blocking(move || {
        bridge.request("clear_media_cache", serde_json::json!({}))
    })
    .await
    .map_err(|_| AppError::Internal("No se pudo limpiar la caché".into()))?;
    if matches!(
        clear,
        Err(crate::services::wa_bridge::BridgeError::Timeout
            | crate::services::wa_bridge::BridgeError::Rejected)
    ) {
        return Err(AppError::Internal("No se pudo limpiar la caché".into()));
    }
    let memory_entries_cleared = cache.clear();
    // El sidecar ya vació índice, reservas y generación con clear_media_cache;
    // borrar la carpeta después es seguro porque recrea su raíz al operar.
    let disk_entries_cleared = clear_disk_cache(&cache_dir)
        .map_err(|_| AppError::Internal("No se pudo limpiar la caché".into()))?;
    let _ = app.emit_to("shell", "wa://media-cache-cleared", serde_json::json!({}));

    if app.get_webview("whatsapp").is_some() {
        crate::services::session::clear_webview(&app, false).await?;
    }

    Ok(ClearCacheResult {
        memory_entries_cleared,
        disk_entries_cleared,
    })
}

/// Solicita confirmación y borra todos los datos locales de la sesión WebView.
#[tauri::command]
pub async fn logout_and_clear_data(
    window: tauri::Webview,
    app: AppHandle,
) -> AppResult<crate::services::session::LogoutResult> {
    crate::commands::lock::authorize(&window)?;
    let cleared = crate::commands::wa::confirm_and_logout(app).await?;
    Ok(crate::services::session::LogoutResult { cleared })
}
