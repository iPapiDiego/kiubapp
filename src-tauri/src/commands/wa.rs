//! Trusted shell commands for sidecar connection and pairing.
use crate::{
    services::{
        lock::LockService,
        wa_bridge::{BridgeError, WaBridge},
        wa_protocol::{valid_chat_jid, ChatsListParams},
    },
    utils::error::{AppError, AppResult},
};
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Manager, Webview};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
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
        Err(BridgeError::MediaGone) => Err(AppError::MediaGone),
        Err(BridgeError::MediaPhoneUnreachable) => Err(AppError::MediaPhoneUnreachable),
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
    confirm_and_logout(app).await
}
/// Shared logout flow for the shell and tray.
pub async fn confirm_and_logout(app: AppHandle) -> AppResult<bool> {
    if app.state::<LockService>().status()?.locked {
        return Err(AppError::LockError);
    }
    let (send, recv) = std::sync::mpsc::channel();
    app.dialog()
        .message("¿Cerrar la sesión de WhatsApp y borrar los datos de vinculación?")
        .title("Cerrar sesión")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |accepted| {
            let _ = send.send(accepted);
        });
    let accepted = tauri::async_runtime::spawn_blocking(move || recv.recv().unwrap_or(false))
        .await
        .map_err(|_| error())?;
    if !accepted {
        return Ok(false);
    }
    if app.state::<LockService>().status()?.locked {
        return Err(AppError::LockError);
    }
    if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>() {
        voice.cancel();
    }
    if let Some(files) = app.try_state::<super::wa_media::DroppedFiles>() {
        files.purge();
    }
    request(app.clone(), "logout", json!({})).await?;
    crate::services::session::clear_legacy_session(&app).await?;
    Ok(true)
}
