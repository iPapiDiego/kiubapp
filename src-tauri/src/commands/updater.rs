//! Comandos IPC del actualizador; el token y las URLs nunca salen de Rust.

use crate::services::lock::LockService;
use crate::services::updater::{
    release_page_url, shutdown_for_restart, UpdaterPhase, UpdaterService, UpdaterStatus,
};
use crate::utils::error::{AppError, AppResult};
use tauri::{AppHandle, Emitter, Manager, Webview};
use tauri_plugin_opener::OpenerExt;

fn ensure_unlocked(app: &AppHandle) -> AppResult<()> {
    let locked = app
        .try_state::<LockService>()
        .and_then(|lock| lock.status().ok())
        .map(|status| status.locked)
        .unwrap_or(true);
    if locked {
        Err(AppError::UpdaterLocked)
    } else {
        Ok(())
    }
}

fn emit_status(app: &AppHandle, status: &UpdaterStatus) {
    let _ = app.emit("updater://state", status.clone());
}

/// Estado actual del actualizador (nunca incluye token ni URLs).
#[tauri::command]
pub async fn updater_status(window: Webview, app: AppHandle) -> AppResult<UpdaterStatus> {
    super::lock::authorize(&window)?;
    tauri::async_runtime::spawn_blocking(move || app.state::<UpdaterService>().status())
        .await
        .map_err(|_| AppError::Internal("No se pudo leer el estado del actualizador".into()))?
}

/// Valida contra GitHub y guarda el token en el llavero del sistema.
#[tauri::command]
pub async fn updater_save_token(
    window: Webview,
    app: AppHandle,
    token: String,
) -> AppResult<UpdaterStatus> {
    super::lock::authorize(&window)?;
    ensure_unlocked(&app)?;
    let status = app.state::<UpdaterService>().save_token(&token).await?;
    emit_status(&app, &status);
    app.state::<UpdaterService>().wake();
    Ok(status)
}

/// Borra el token del llavero y limpia el estado de versión disponible.
#[tauri::command]
pub async fn updater_clear_token(window: Webview, app: AppHandle) -> AppResult<UpdaterStatus> {
    super::lock::authorize(&window)?;
    ensure_unlocked(&app)?;
    let status = app.state::<UpdaterService>().clear_token()?;
    emit_status(&app, &status);
    Ok(status)
}

/// Activa o desactiva la búsqueda diaria al iniciar.
#[tauri::command]
pub async fn updater_set_check_on_startup(
    window: Webview,
    app: AppHandle,
    enabled: bool,
) -> AppResult<UpdaterStatus> {
    super::lock::authorize(&window)?;
    ensure_unlocked(&app)?;
    let status = app
        .state::<UpdaterService>()
        .set_check_on_startup(enabled)?;
    emit_status(&app, &status);
    app.state::<UpdaterService>().wake();
    install_in_background(&app);
    Ok(status)
}

/// Activa o desactiva la instalación automática de versiones nuevas.
#[tauri::command]
pub async fn updater_set_auto_update(
    window: Webview,
    app: AppHandle,
    enabled: bool,
) -> AppResult<UpdaterStatus> {
    super::lock::authorize(&window)?;
    ensure_unlocked(&app)?;
    let status = app.state::<UpdaterService>().set_auto_update(enabled)?;
    emit_status(&app, &status);
    install_in_background(&app);
    Ok(status)
}

/// Si ya hay versión encontrada y está activado, la instala sin bloquear la orden.
fn install_in_background(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        app.state::<UpdaterService>()
            .install_in_background(&app)
            .await;
    });
}

/// Busca la última versión publicada y emite el estado final.
#[tauri::command]
pub async fn updater_check(window: Webview, app: AppHandle) -> AppResult<UpdaterStatus> {
    super::lock::authorize(&window)?;
    ensure_unlocked(&app)?;
    let service = app.state::<UpdaterService>();
    let status = service.check_and_emit(&app, false).await;
    install_in_background(&app);
    Ok(status)
}

/// Descarga, verifica la firma e instala la actualización disponible.
#[tauri::command]
pub async fn updater_install(window: Webview, app: AppHandle) -> AppResult<UpdaterStatus> {
    super::lock::authorize(&window)?;
    ensure_unlocked(&app)?;
    let service = app.state::<UpdaterService>();
    let status = service.install(&app, false).await;
    Ok(status)
}

/// Abre en el navegador la página de la versión nueva (o de la última publicada).
/// No recibe URL: la construye y valida Rust.
#[tauri::command]
pub async fn updater_open_release_page(window: Webview, app: AppHandle) -> AppResult<()> {
    super::lock::authorize(&window)?;
    ensure_unlocked(&app)?;
    let update = app.state::<UpdaterService>().status()?.update;
    let url = release_page_url(update.as_ref().map(|info| info.version.as_str()))?;
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| AppError::Internal("No se pudo abrir el navegador".into()))
}

/// Cierra el sidecar de forma ordenada y reinicia la app para aplicar la actualización.
#[tauri::command]
pub async fn updater_restart(window: Webview, app: AppHandle) -> AppResult<()> {
    super::lock::authorize(&window)?;
    ensure_unlocked(&app)?;
    let service = app.state::<UpdaterService>();
    let current = service.status()?;
    if current.phase != UpdaterPhase::Ready {
        return Err(AppError::UpdaterNotReady);
    }
    let status = service.begin_restart()?;
    emit_status(&app, &status);
    let worker_app = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || shutdown_for_restart(&worker_app))
        .await
        .map_err(|_| AppError::UpdaterInstallFailed)?;
    if let Err(error) = result {
        let restored = service.restore_ready(&error)?;
        emit_status(&app, &restored);
        return Err(error);
    }
    app.restart()
}
