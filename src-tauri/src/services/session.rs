//! Borrado de datos de la WebView con confirmación nativa y finalización asíncrona.

use crate::utils::error::{AppError, AppResult};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::Sender,
    Mutex,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

fn error() -> AppError {
    AppError::Internal("No se pudieron gestionar los datos de navegación".into())
}

/// Coordina una sola operación de limpieza y la descarga previa de la página.
#[derive(Default)]
pub struct ClearState {
    active: AtomicBool,
    blank_ready: Mutex<Option<Sender<()>>>,
}

struct ClearGuard<'a>(&'a ClearState);

impl Drop for ClearGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut pending) = self.0.blank_ready.lock() {
            pending.take();
        }
        self.0.active.store(false, Ordering::Release);
    }
}

/// Notifica que la WebView terminó de navegar a la página vacía.
pub fn blank_page_loaded(app: &AppHandle) {
    if let Ok(mut pending) = app.state::<ClearState>().blank_ready.lock() {
        if let Some(sender) = pending.take() {
            let _ = sender.send(());
        }
    }
}

async fn unload_page(app: &AppHandle, window: &tauri::Webview) -> AppResult<()> {
    let (send, receive) = std::sync::mpsc::channel();
    *app.state::<ClearState>()
        .blank_ready
        .lock()
        .map_err(|_| error())? = Some(send);
    let blank = tauri::Url::parse("about:blank").map_err(|_| error())?;
    window.navigate(blank).map_err(|_| error())?;
    let ready = tauri::async_runtime::spawn_blocking(move || {
        receive
            .recv_timeout(std::time::Duration::from_secs(10))
            .is_ok()
    })
    .await
    .map_err(|_| error())?;
    if ready {
        Ok(())
    } else {
        Err(error())
    }
}

/// Resultado de la confirmación y borrado de sesión.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogoutResult {
    /// Indica si se confirmó y finalizó el borrado.
    pub cleared: bool,
}

/// Limpia datos de la WebView y recarga únicamente después de completarse.
pub async fn clear_webview(app: &AppHandle, all: bool) -> AppResult<()> {
    let state = app.state::<ClearState>();
    if state.active.swap(true, Ordering::AcqRel) {
        return Err(error());
    }
    let _guard = ClearGuard(&state);
    let window = app.get_webview("whatsapp").ok_or_else(error)?;
    if all {
        unload_page(app, &window).await?;
    }
    let (send, receive) = std::sync::mpsc::channel();
    window
        .with_webview(move |webview| {
            crate::platform::clear_webview_data(webview, all, move |success| {
                let _ = send.send(success);
            });
        })
        .map_err(|_| error())?;
    let cleared = tauri::async_runtime::spawn_blocking(move || {
        receive
            .recv_timeout(std::time::Duration::from_secs(30))
            .unwrap_or(false)
    })
    .await
    .map_err(|_| error())?;
    if !cleared {
        return Err(error());
    }
    if all {
        let url = tauri::Url::parse("https://web.whatsapp.com").map_err(|_| error())?;
        window.navigate(url).map_err(|_| error())?;
    } else {
        window.reload().map_err(|_| error())?;
    }
    Ok(())
}

/// Borra el almacén anterior aunque su WebView ya no esté creada.
pub async fn clear_legacy_session(app: &AppHandle) -> AppResult<()> {
    if app.get_webview("whatsapp").is_some() {
        return clear_webview(app, true).await;
    }
    #[cfg(target_os = "macos")]
    {
        let (send, receive) = std::sync::mpsc::channel();
        app.run_on_main_thread(move || {
            crate::platform::clear_legacy_store(move |ok| {
                let _ = send.send(ok);
            })
        })
        .map_err(|_| error())?;
        let cleared = tauri::async_runtime::spawn_blocking(move || {
            receive
                .recv_timeout(std::time::Duration::from_secs(30))
                .unwrap_or(false)
        })
        .await
        .map_err(|_| error())?;
        if !cleared {
            return Err(error());
        }
    }
    #[cfg(target_os = "linux")]
    {
        let root = app.path().app_data_dir().map_err(|_| error())?;
        tauri::async_runtime::spawn_blocking(move || crate::platform::clear_legacy_store(&root))
            .await
            .map_err(|_| error())?
            .map_err(|_| error())?;
    }
    Ok(())
}

/// Pide confirmación y borra toda la sesión si el usuario acepta.
pub async fn confirm_and_logout(app: AppHandle) -> AppResult<LogoutResult> {
    let (send, receive) = std::sync::mpsc::channel();
    app.dialog()
        .message("Se cerrará la sesión y se borrarán los datos locales de WhatsApp Web.")
        .title("Cerrar sesión y borrar datos")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |accepted| {
            let _ = send.send(accepted);
        });
    let accepted = tauri::async_runtime::spawn_blocking(move || receive.recv().unwrap_or(false))
        .await
        .map_err(|_| error())?;
    if !accepted {
        return Ok(LogoutResult { cleared: false });
    }
    clear_webview(&app, true).await?;
    Ok(LogoutResult { cleared: true })
}
