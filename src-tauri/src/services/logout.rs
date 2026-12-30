//! Cierre de sesión: confirmación nativa, orden al sidecar y avisos.

use crate::{
    services::{
        lock::LockService,
        wa_bridge::{BridgeError, WaBridge},
        window::{show_main_window, MAIN_WINDOW_LABEL},
    },
    utils::error::{AppError, AppResult},
};
#[cfg(test)]
use serde_json::json;
use serde_json::Value;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

const TITLE: &str = "Cerrar sesión";
const CONFIRM: &str = "Se borrarán los chats guardados en este equipo. Para volver a usar la app tendrás que escanear el código QR y sincronizar de nuevo.";
const LOCAL_ONLY: &str = "Sesión cerrada en este equipo. Quita también este dispositivo desde tu teléfono, en Dispositivos vinculados.";

static ACTIVE: AtomicBool = AtomicBool::new(false);

/// Reserva el único cierre en curso y lo libera al soltarse.
struct Flight<'a>(&'a AtomicBool);

impl<'a> Flight<'a> {
    fn start(active: &'a AtomicBool) -> Option<Self> {
        (!active.swap(true, Ordering::AcqRel)).then(|| Self(active))
    }
}

impl Drop for Flight<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn unlocked(app: &AppHandle) -> AppResult<()> {
    if app.state::<LockService>().status()?.locked {
        return Err(AppError::LockError);
    }
    Ok(())
}

/// Muestra un aviso nativo sobre la ventana principal sin bloquear.
fn notice(app: &AppHandle, message: &str, kind: MessageDialogKind) {
    show_main_window(app);
    let mut dialog = app.dialog().message(message).title(TITLE).kind(kind);
    if let Some(window) = app.get_window(MAIN_WINDOW_LABEL) {
        dialog = dialog.parent(&window);
    }
    dialog.show(|_| {});
}

/// Aviso para las entradas sin un texto propio en pantalla (bandeja e historial).
pub fn report_error(app: &AppHandle, error: &AppError) {
    notice(app, &error.to_string(), MessageDialogKind::Error);
}

async fn confirmed(app: &AppHandle) -> AppResult<bool> {
    show_main_window(app);
    let (send, receive) = std::sync::mpsc::channel();
    let mut dialog = app
        .dialog()
        .message(CONFIRM)
        .title(TITLE)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            TITLE.into(),
            "Cancelar".into(),
        ));
    if let Some(window) = app.get_window(MAIN_WINDOW_LABEL) {
        dialog = dialog.parent(&window);
    }
    dialog.show(move |accepted| {
        let _ = send.send(accepted);
    });
    tauri::async_runtime::spawn_blocking(move || receive.recv().unwrap_or(false))
        .await
        .map_err(|_| AppError::LogoutUnconfirmed)
}

/// El sidecar indica `remote: false` cuando WhatsApp no confirmó el cierre.
fn local_only(data: &Value) -> bool {
    data.get("remote").and_then(Value::as_bool) == Some(false)
}

fn failure(error: BridgeError) -> AppError {
    match error {
        BridgeError::LocalDelete => AppError::LogoutLocalDelete,
        BridgeError::Unavailable => AppError::LogoutUnavailable,
        _ => AppError::LogoutUnconfirmed,
    }
}

/// Ejecuta la limpieza de la cuenta aunque fallara el borrado previo de copias.
fn finish_local_cleanup(
    purged: Result<(), crate::services::chat_backup::BackupError>,
    cleanup: impl FnOnce(),
) -> AppResult<()> {
    cleanup();
    purged.map_err(|_| AppError::LogoutLocalDelete)
}

/// Flujo común de Ajustes, bandeja y aviso de historial. `false` si no se cerró
/// porque se canceló o ya había otro cierre en curso.
pub async fn confirm_and_logout(app: AppHandle) -> AppResult<bool> {
    unlocked(&app)?;
    let Some(_flight) = Flight::start(&ACTIVE) else {
        return Ok(false);
    };
    if !confirmed(&app).await? {
        return Ok(false);
    }
    unlocked(&app)?;
    if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>() {
        voice.cancel();
    }
    if let Some(files) = app.try_state::<crate::commands::wa_media::DroppedFiles>() {
        files.purge();
    }
    if let Some(status) = app.try_state::<crate::commands::wa_status_photo::StatusPhotos>() {
        status.purge();
    }
    if let Ok(data_dir) = app.path().app_data_dir() {
        crate::commands::wa_stickers::purge_imports(&data_dir);
    }
    if let Ok(cache) = app.path().app_cache_dir() {
        crate::commands::wa_share::purge_shared(&cache);
    }
    // Corta ya las copias en curso; el disco solo se borra con el cierre confirmado.
    let epochs = app
        .state::<Arc<crate::services::failed_epochs::FailedEpochs>>()
        .inner()
        .clone();
    let failed = epochs.invalidate();
    let bridge = app.state::<Arc<WaBridge>>().inner().clone();
    let drafts = app
        .state::<Arc<crate::services::drafts::DraftService>>()
        .inner()
        .clone();
    let wa_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| AppError::LogoutLocalDelete)?
        .join("wa");
    let (purged, result) = tauri::async_runtime::spawn_blocking(move || {
        crate::services::chat_backup::purge_then(&wa_dir, || drafts.logout(bridge))
    })
    .await
    .map_err(|_| AppError::LogoutUnconfirmed)?;
    let data = result.map_err(|error| {
        if purged.is_err() {
            AppError::LogoutLocalDelete
        } else {
            failure(error)
        }
    })?;
    let cleanup_result = finish_local_cleanup(purged, || {
        epochs.purge_account(failed);
        if let Some(notifications) =
            app.try_state::<crate::services::notifications::NotificationService>()
        {
            notifications.retract();
        }
    });
    // La sesión ya está cerrada: un fallo del almacén antiguo no la deshace.
    let legacy_failed = crate::services::session::clear_legacy_session(&app)
        .await
        .is_err();
    if legacy_failed {
        eprintln!("No se pudo borrar el almacén antiguo de la WebView");
    }
    if local_only(&data) {
        notice(&app, LOCAL_ONLY, MessageDialogKind::Info);
    }
    cleanup_result?;
    Ok(true)
}

#[cfg(test)]
#[path = "logout_backup_tests.rs"]
mod backup_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solo_un_cierre_a_la_vez() {
        let active = AtomicBool::new(false);
        let first = Flight::start(&active);
        assert!(first.is_some());
        assert!(Flight::start(&active).is_none());
        drop(first);
        assert!(Flight::start(&active).is_some());
    }

    #[test]
    fn distingue_cierre_solo_local() {
        assert!(local_only(&json!({"remote": false})));
        assert!(!local_only(&json!({"remote": true})));
        assert!(!local_only(&json!({})));
    }

    #[test]
    fn cada_fallo_tiene_su_causa() {
        assert!(matches!(
            failure(BridgeError::LocalDelete),
            AppError::LogoutLocalDelete
        ));
        assert!(matches!(
            failure(BridgeError::Unavailable),
            AppError::LogoutUnavailable
        ));
        assert!(matches!(
            failure(BridgeError::Timeout),
            AppError::LogoutUnconfirmed
        ));
    }
}
