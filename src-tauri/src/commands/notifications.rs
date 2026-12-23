//! Comandos IPC de notificaciones nativas y chat activo para el puente.
use crate::services::lock::LockService;
use crate::services::notifications::{NotificationPreferences, NotificationService};
use crate::services::notifications_system::{self, NotificationStatus};
use crate::services::wa_protocol::valid_chat_jid;
use crate::utils::error::{AppError, AppResult};
use tauri::{AppHandle, Manager, Webview};

/// Devuelve las preferencias de notificación guardadas.
#[tauri::command]
pub fn get_notification_preferences(
    window: Webview,
    app: AppHandle,
) -> AppResult<NotificationPreferences> {
    super::wa::authorize(&window, &app)?;
    Ok(app.state::<NotificationService>().preferences())
}

/// Valida y guarda las preferencias; pide permiso solo al activar las notificaciones.
#[tauri::command]
pub async fn set_notification_preferences(
    window: Webview,
    app: AppHandle,
    prefs: NotificationPreferences,
) -> AppResult<NotificationPreferences> {
    super::wa::authorize(&window, &app)?;
    let worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let service = worker.state::<NotificationService>();
        service.set_preferences(&worker, prefs)
    })
    .await
    .map_err(|_| AppError::Internal("No se pudo guardar la preferencia".into()))?
}

/// Informa qué chat está abierto para no notificarlo con la ventana enfocada.
#[tauri::command]
pub fn wa_set_active_chat(
    window: Webview,
    app: AppHandle,
    chat_jid: Option<String>,
) -> AppResult<()> {
    super::lock::authorize(&window)?;
    let locked = app.state::<LockService>().status()?.locked;
    let jid = match chat_jid {
        Some(jid) => {
            if !valid_chat_jid(&jid) {
                return Err(AppError::InvalidInput(
                    "Identificador de chat inválido".into(),
                ));
            }
            if locked {
                return Err(AppError::LockError);
            }
            Some(jid)
        }
        None => None,
    };
    if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>() {
        voice.cancel_if_chat_changed(jid.as_deref());
    }
    app.state::<NotificationService>().set_active_chat(jid);
    Ok(())
}

fn worker_error() -> AppError {
    AppError::Internal("No se pudieron consultar las notificaciones".into())
}

/// Permiso del sistema y último error de entrega.
#[tauri::command]
pub async fn get_notification_status(
    window: Webview,
    app: AppHandle,
) -> AppResult<NotificationStatus> {
    super::wa::authorize(&window, &app)?;
    tauri::async_runtime::spawn_blocking(notifications_system::status)
        .await
        .map_err(|_| worker_error())
}

/// Envía un aviso neutro respetando la preferencia de sonido.
#[tauri::command]
pub async fn send_test_notification(window: Webview, app: AppHandle) -> AppResult<()> {
    super::wa::authorize(&window, &app)?;
    let sound = app.state::<NotificationService>().preferences().sound;
    tauri::async_runtime::spawn_blocking(move || notifications_system::send_test(&app, sound))
        .await
        .map_err(|_| worker_error())?
}

/// Abre Ajustes del Sistema en el panel de Notificaciones (macOS).
#[tauri::command]
pub fn open_notification_settings(window: Webview, app: AppHandle) -> AppResult<()> {
    super::wa::authorize(&window, &app)?;
    notifications_system::open_system_settings(&app)
}

/// Entrega una vez el chat del aviso pulsado; con la app bloqueada no devuelve nada.
#[tauri::command]
pub fn take_notification_chat(window: Webview, app: AppHandle) -> AppResult<Option<String>> {
    super::lock::authorize(&window)?;
    notifications_system::take_click(&app)
}
