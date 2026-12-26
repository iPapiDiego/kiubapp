//! Trusted shell commands for sidecar connection and pairing.
pub use crate::services::logout::confirm_and_logout;
use crate::{
    services::{
        lock::LockService,
        logout::report_error,
        wa_bridge::{BridgeError, WaBridge},
        wa_protocol::{valid_chat_jid, ChatsListParams},
    },
    utils::error::{AppError, AppResult},
};
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Manager, Webview};
pub(super) fn authorize(window: &Webview, app: &AppHandle) -> AppResult<()> {
    super::lock::authorize(window)?;
    if app.state::<LockService>().status()?.locked {
        return Err(AppError::LockError);
    }
    Ok(())
}
pub(super) async fn request(app: AppHandle, cmd: &'static str, args: Value) -> AppResult<Value> {
    let bridge = app.state::<Arc<WaBridge>>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || bridge.request(cmd, args))
        .await
        .map_err(|_| error())?
        .map_err(|e| match e {
            BridgeError::Unsupported => AppError::Unsupported,
            BridgeError::MediaGone => AppError::MediaGone,
            BridgeError::MediaPhoneUnreachable => AppError::MediaPhoneUnreachable,
            BridgeError::MediaUnsupportedFormat => AppError::MediaUnsupportedFormat,
            BridgeError::MediaTooLarge => AppError::MediaTooLarge,
            BridgeError::MediaOffline => AppError::MediaOffline,
            _ => error(),
        })
}
fn error() -> AppError {
    AppError::Internal("No se pudo comunicar con WhatsApp".into())
}
/// Returns the current sidecar connection state.
#[tauri::command]
pub async fn wa_status(window: Webview, app: AppHandle) -> AppResult<Value> {
    authorize(&window, &app)?;
    let bridge = app.state::<Arc<WaBridge>>().inner().clone();
    let worker = bridge.clone();
    let result = tauri::async_runtime::spawn_blocking(move || worker.request("status", json!({})))
        .await
        .map_err(|_| AppError::SidecarUnavailable)?;
    match result {
        Ok(data) => Ok(data),
        Err(BridgeError::Rejected) => Err(error()),
        Err(BridgeError::Unsupported) => Err(AppError::Unsupported),
        Err(BridgeError::LocalDelete) => Err(error()),
        Err(BridgeError::MediaGone) => Err(AppError::MediaGone),
        Err(BridgeError::MediaPhoneUnreachable) => Err(AppError::MediaPhoneUnreachable),
        Err(BridgeError::MediaUnsupportedFormat) => Err(AppError::MediaUnsupportedFormat),
        Err(BridgeError::MediaTooLarge) => Err(AppError::MediaTooLarge),
        Err(BridgeError::MediaOffline) => Err(AppError::MediaOffline),
        Err(BridgeError::Timeout) => Err(AppError::SidecarUnavailable),
        Err(BridgeError::Unavailable) => Err(AppError::SidecarUnavailable),
    }
}
/// Starts QR pairing.
#[tauri::command]
pub async fn wa_pair_qr(window: Webview, app: AppHandle) -> AppResult<Value> {
    authorize(&window, &app)?;
    request(app, "pair_qr", json!({})).await
}
/// Starts pairing using a country-prefixed phone number.
#[tauri::command]
pub async fn wa_pair_phone(window: Webview, app: AppHandle, phone: String) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !(8..=15).contains(&phone.len()) || !phone.bytes().all(|c| c.is_ascii_digit()) {
        return Err(AppError::InvalidInput(
            "El número debe contener de 8 a 15 dígitos".into(),
        ));
    }
    request(app, "pair_phone", json!({"phone":phone})).await
}
/// Lists chats for the trusted unlocked shell, with bounded pagination.
#[tauri::command]
pub async fn wa_chats_list(
    window: Webview,
    app: AppHandle,
    params: ChatsListParams,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !params.valid() {
        return Err(AppError::InvalidInput(
            "Parámetros de chats inválidos".into(),
        ));
    }
    let data = request(app.clone(), "chats_list", json!(params)).await?;
    authorize(&window, &app)?;
    Ok(data)
}

/// Retrieves a chat avatar for the trusted unlocked shell.
#[tauri::command]
pub async fn wa_chat_avatar(window: Webview, app: AppHandle, jid: String) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !valid_chat_jid(&jid) {
        return Err(AppError::InvalidInput(
            "Identificador de chat inválido".into(),
        ));
    }
    let data = request(app.clone(), "chat_avatar", json!({"jid": jid})).await?;
    authorize(&window, &app)?;
    Ok(data)
}
/// Confirms with a native dialog before logging out.
#[tauri::command]
pub async fn wa_logout(window: Webview, app: AppHandle) -> AppResult<bool> {
    authorize(&window, &app)?;
    let result = confirm_and_logout(app.clone()).await;
    if let Err(error) = &result {
        report_error(&app, error);
    }
    result
}
