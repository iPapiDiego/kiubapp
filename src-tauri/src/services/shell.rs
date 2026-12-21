//! Estado del panel local y visibilidad de la webview remota.
use crate::utils::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

/// Panel seleccionado en el shell.
#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum Panel {
    #[default]
    Whatsapp,
    Settings,
}

/// Conserva el panel al bloquear y desbloquear.
#[derive(Default)]
pub struct PanelState(pub Mutex<Panel>);

/// Aplica el estado de bloqueo sin modificar el panel seleccionado.
pub fn sync_visibility(app: &AppHandle, locked: bool) -> AppResult<()> {
    let panel = *app
        .state::<PanelState>()
        .0
        .lock()
        .map_err(|_| AppError::LockError)?;
    if let Some(view) = app.get_webview("whatsapp") {
        if locked || panel == Panel::Settings {
            view.hide()
        } else {
            view.show()
        }
        .map_err(|_| AppError::LockError)?;
    }
    Ok(())
}

/// Cambia el panel visible e informa al shell.
pub fn set_panel(app: &AppHandle, panel: Panel) -> AppResult<()> {
    *app.state::<PanelState>()
        .0
        .lock()
        .map_err(|_| AppError::LockError)? = panel;
    let locked = app
        .state::<crate::services::lock::LockService>()
        .status()?
        .locked;
    sync_visibility(app, locked)?;
    #[derive(Clone, Serialize)]
    struct Event {
        panel: Panel,
    }
    app.emit("panel-changed", Event { panel })
        .map_err(|_| AppError::LockError)?;
    Ok(())
}
