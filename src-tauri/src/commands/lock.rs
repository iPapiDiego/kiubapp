//! IPC for a future trusted local settings or lock window.
use crate::services::lock::{LockService, LockStatus, Operation};
use crate::utils::error::{AppError, AppResult};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, Webview};

pub(crate) fn authorize(window: &Webview) -> AppResult<()> {
    let url = window.url().map_err(|_| AppError::LockError)?;
    let local = (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (url.scheme() == "https" && url.host_str() == Some("tauri.localhost"))
        || (cfg!(debug_assertions)
            && url.scheme() == "http"
            && url.host_str() == Some("localhost")
            && url.port() == Some(4321));
    if window.label() == "shell" && local {
        Ok(())
    } else {
        Err(AppError::LockError)
    }
}
async fn execute(
    window: Webview,
    app: AppHandle,
    operation: Option<Operation>,
) -> AppResult<LockStatus> {
    authorize(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let service = app.state::<LockService>();
        match operation {
            Some(operation) => service.apply(&app, operation),
            None => service.status(),
        }
    })
    .await
    .map_err(|_| AppError::LockError)?
}
/// Read the current lock state.
#[tauri::command]
pub async fn lock_status(window: Webview, app: AppHandle) -> AppResult<LockStatus> {
    execute(window, app, None).await
}
/// Enable a new PIN.
#[tauri::command]
pub async fn enable_pin(window: Webview, app: AppHandle, pin: String) -> AppResult<LockStatus> {
    execute(window, app, Some(Operation::Enable(pin))).await
}
/// Change an existing PIN after authentication.
#[tauri::command]
pub async fn change_pin(
    window: Webview,
    app: AppHandle,
    old: String,
    new: String,
) -> AppResult<LockStatus> {
    execute(window, app, Some(Operation::Change(old, new))).await
}
/// Disable the PIN after authentication.
#[tauri::command]
pub async fn disable_pin(window: Webview, app: AppHandle, pin: String) -> AppResult<LockStatus> {
    execute(window, app, Some(Operation::Disable(pin))).await
}
/// Unlock with the PIN; the local UI controls when to show WhatsApp afterwards.
#[tauri::command]
pub async fn unlock(window: Webview, app: AppHandle, pin: String) -> AppResult<LockStatus> {
    let status = execute(window, app.clone(), Some(Operation::Unlock(pin))).await?;
    crate::services::window::show_main_window(&app);
    Ok(status)
}
/// Lock the app immediately when PIN protection is enabled.
#[tauri::command]
pub async fn lock_now(window: Webview, app: AppHandle) -> AppResult<LockStatus> {
    execute(window, app, Some(Operation::Lock)).await
}
/// Set timeout in minutes, from 1 to 1440.
#[tauri::command]
pub async fn set_lock_timeout(
    window: Webview,
    app: AppHandle,
    minutes: u32,
) -> AppResult<LockStatus> {
    execute(window, app, Some(Operation::Timeout(minutes))).await
}
/// Reintenta el llavero tras un fallo de arranque; no se usa automáticamente.
#[tauri::command]
pub async fn retry_lock(window: Webview, app: AppHandle) -> AppResult<LockStatus> {
    authorize(&window)?;
    let worker = app.clone();
    let status = tauri::async_runtime::spawn_blocking(move || {
        worker.state::<LockService>().retry_with_app(&worker)
    })
    .await
    .map_err(|_| AppError::LockError)??;
    crate::services::shell::sync_visibility(&app, status.locked)?;
    if !(status.keyring_unavailable && status.locked) {
        let data_dir = app
            .path()
            .app_data_dir()
            .map_err(|_| AppError::LockError)?
            .join("wa");
        let bridge = app
            .state::<Arc<crate::services::wa_bridge::WaBridge>>()
            .inner()
            .clone();
        bridge.ensure_started(app.clone(), data_dir);
    }
    let _ = app.emit("app-lock-changed", &status);
    Ok(status)
}
