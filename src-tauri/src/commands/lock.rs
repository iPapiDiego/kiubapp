//! IPC for a future trusted local settings or lock window.
use crate::services::lock::{LockService, LockStatus, Operation};
use crate::utils::error::{AppError, AppResult};
use tauri::{AppHandle, Manager, WebviewWindow};

fn authorize(window: &WebviewWindow) -> AppResult<()> {
    let url = window.url().map_err(|_| AppError::LockError)?;
    let local = (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (url.scheme() == "https" && url.host_str() == Some("tauri.localhost"))
        || (cfg!(debug_assertions)
            && url.scheme() == "http"
            && url.host_str() == Some("localhost")
            && url.port() == Some(4321));
    if matches!(window.label(), "settings" | "lock") && local {
        Ok(())
    } else {
        Err(AppError::LockError)
    }
}
async fn execute(
    window: WebviewWindow,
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
pub async fn lock_status(window: WebviewWindow, app: AppHandle) -> AppResult<LockStatus> {
    execute(window, app, None).await
}
/// Enable a new PIN.
#[tauri::command]
pub async fn enable_pin(
    window: WebviewWindow,
    app: AppHandle,
    pin: String,
) -> AppResult<LockStatus> {
    execute(window, app, Some(Operation::Enable(pin))).await
}
/// Change an existing PIN after authentication.
#[tauri::command]
pub async fn change_pin(
    window: WebviewWindow,
    app: AppHandle,
    old: String,
    new: String,
) -> AppResult<LockStatus> {
    execute(window, app, Some(Operation::Change(old, new))).await
}
/// Disable the PIN after authentication.
#[tauri::command]
pub async fn disable_pin(
    window: WebviewWindow,
    app: AppHandle,
    pin: String,
) -> AppResult<LockStatus> {
    execute(window, app, Some(Operation::Disable(pin))).await
}
/// Unlock with the PIN; the local UI controls when to show WhatsApp afterwards.
#[tauri::command]
pub async fn unlock(window: WebviewWindow, app: AppHandle, pin: String) -> AppResult<LockStatus> {
    let status = execute(window, app.clone(), Some(Operation::Unlock(pin))).await?;
    crate::services::window::show_main_window(&app);
    Ok(status)
}
/// Lock the app immediately when PIN protection is enabled.
#[tauri::command]
pub async fn lock_now(window: WebviewWindow, app: AppHandle) -> AppResult<LockStatus> {
    execute(window, app, Some(Operation::Lock)).await
}
/// Set timeout in minutes, from 1 to 1440.
#[tauri::command]
pub async fn set_lock_timeout(
    window: WebviewWindow,
    app: AppHandle,
    minutes: u32,
) -> AppResult<LockStatus> {
    execute(window, app, Some(Operation::Timeout(minutes))).await
}
