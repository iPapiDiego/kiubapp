//! Storage readiness, explicit retry and start-over for the trusted shell.
use crate::{services::wa_bridge::WaBridge, utils::error::AppError, utils::error::AppResult};
use serde_json::Value;
use std::sync::Arc;
use tauri::{AppHandle, Manager, Webview};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

const START_OVER_PROMPT: &str = "Se apartarán los chats guardados en este equipo en una carpeta privada. No se borra nada, pero tendrás que vincular WhatsApp de nuevo con el código QR para usar la aplicación. Esa carpeta se eliminará si más adelante cierras sesión.";

async fn confirmed(app: &AppHandle) -> AppResult<bool> {
    crate::services::window::show_main_window(app);
    let (send, receive) = std::sync::mpsc::channel();
    let mut dialog = app
        .dialog()
        .message(START_OVER_PROMPT)
        .title("Vincular de nuevo")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Vincular de nuevo".into(),
            "Cancelar".into(),
        ));
    if let Some(window) = app.get_window(crate::services::window::MAIN_WINDOW_LABEL) {
        dialog = dialog.parent(&window);
    }
    dialog.show(move |accepted| {
        let _ = send.send(accepted);
    });
    tauri::async_runtime::spawn_blocking(move || receive.recv())
        .await
        .map_err(|_| AppError::StorageStartOver)?
        .map_err(|_| AppError::StorageStartOver)
}

#[tauri::command]
pub async fn wa_storage_status(window: Webview, app: AppHandle) -> AppResult<Value> {
    super::lock::authorize(&window)?;
    Ok(app.state::<Arc<WaBridge>>().storage_status())
}
#[tauri::command]
pub async fn wa_storage_retry(window: Webview, app: AppHandle) -> AppResult<()> {
    super::lock::authorize(&window)?;
    app.state::<Arc<WaBridge>>().storage_retry();
    Ok(())
}
/// Aparta las bases cifradas sin borrar nada y vuelve a empezar tras confirmar.
#[tauri::command]
pub async fn wa_storage_start_over(window: Webview, app: AppHandle) -> AppResult<()> {
    super::wa::authorize(&window, &app)?;
    let bridge = app.state::<Arc<WaBridge>>().inner().clone();
    if !bridge.start_over_allowed() {
        return Err(AppError::StorageStartOver);
    }
    if !confirmed(&app).await? {
        return Err(AppError::Cancelled);
    }
    super::wa::authorize(&window, &app)?;
    tauri::async_runtime::spawn_blocking(move || bridge.storage_start_over())
        .await
        .map_err(|_| AppError::StorageStartOver)?
        .map_err(|_| AppError::StorageStartOver)
}
