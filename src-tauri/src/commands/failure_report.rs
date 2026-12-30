//! Comandos del informe de fallos: solo ventana principal desbloqueada.
//!
//! El informe se genera en Rust con listas cerradas; la interfaz nunca aporta
//! texto libre al archivo. Guardar abre el diálogo nativo del sistema y escribe
//! un archivo `0600`; nunca se envía nada por la red.

use crate::services::failure_report::{FailureReport, ReportFacts};
use crate::services::failure_report_store::{last_report, ReportStoreError};
use crate::services::lock::LockService;
use crate::services::wa_bridge::WaBridge;
use crate::utils::error::{AppError, AppResult};
use serde_json::Value;
use std::sync::Arc;
use tauri::{AppHandle, Manager, Webview};
use tauri_plugin_dialog::DialogExt;

const REPORT_NAME: &str = "kiubapp-informe-fallos.txt";

fn save_error() -> AppError {
    AppError::Internal("No se pudo guardar el informe de fallos".into())
}

fn unknown_report() -> AppError {
    AppError::InvalidInput("El informe de fallos ya no está disponible".into())
}

/// Decide el acceso con estado ya leído: desbloqueada y ventana principal.
pub(crate) fn ensure_access(locked: bool, main_window: bool) -> AppResult<()> {
    if locked || !main_window {
        return Err(AppError::LockError);
    }
    Ok(())
}

fn authorize_report(window: &Webview, app: &AppHandle) -> AppResult<()> {
    super::lock::authorize(window)?;
    let main_window = window.window().label() == crate::services::window::MAIN_WINDOW_LABEL;
    let locked = app
        .try_state::<LockService>()
        .is_none_or(|service| service.status().ok().is_none_or(|status| status.locked));
    ensure_access(locked, main_window)
}

fn os_code() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "other"
    }
}

fn arch_code() -> &'static str {
    match std::env::consts::ARCH {
        "aarch64" => "aarch64",
        "x86_64" => "x86_64",
        "x86" => "x86",
        "arm" => "arm",
        _ => "other",
    }
}

/// Tipo de escritorio de una lista cerrada; nunca texto del entorno.
fn desktop_code() -> &'static str {
    if cfg!(target_os = "macos") {
        return "macos";
    }
    if cfg!(target_os = "linux") {
        let raw = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default();
        return match crate::services::graphics::desktop_name(&raw) {
            "KDE Plasma" => "kde-plasma",
            "GNOME" => "gnome",
            "Xfce" => "xfce",
            "Cinnamon" => "cinnamon",
            "MATE" => "mate",
            "Hyprland" => "hyprland",
            "Sway" => "sway",
            "COSMIC" => "cosmic",
            "LXQt" => "lxqt",
            "niri" => "niri",
            "i3" => "i3",
            "Budgie" => "budgie",
            _ => "other",
        };
    }
    "other"
}

fn storage_token(bridge: &WaBridge) -> String {
    let state = bridge.storage_status();
    let phase = state
        .get("phase")
        .and_then(Value::as_str)
        .unwrap_or("other");
    if matches!(phase, "error" | "key_error") {
        return state
            .get("code")
            .and_then(Value::as_str)
            .unwrap_or("other")
            .to_string();
    }
    phase.to_string()
}

fn current_facts(app: &AppHandle, theme: Option<String>) -> ReportFacts {
    let bridge = app.try_state::<Arc<WaBridge>>();
    let (storage, connection) = match bridge {
        Some(bridge) => (
            storage_token(&bridge),
            bridge.connection_state().to_string(),
        ),
        None => ("starting".to_string(), "starting".to_string()),
    };
    ReportFacts {
        version: app.package_info().version.to_string(),
        os: os_code().to_string(),
        arch: arch_code().to_string(),
        theme: theme.unwrap_or_else(|| "other".to_string()),
        desktop: desktop_code().to_string(),
        storage,
        connection,
        failures: crate::services::failure_report::recent_failures(),
    }
}

/// Genera el texto completo del informe sin guardarlo ni enviarlo.
#[tauri::command]
pub fn failure_report(
    window: Webview,
    app: AppHandle,
    theme: Option<String>,
) -> AppResult<FailureReport> {
    authorize_report(&window, &app).map_err(|_| AppError::LockError)?;
    let facts = current_facts(&app, theme);
    let generated = FailureReport::from_facts(&facts);
    Ok(last_report().store(generated.text))
}

/// Registra un fallo ya clasificado por la interfaz o `logger.ts`.
#[tauri::command]
pub fn record_failure(window: Webview, app: AppHandle, code: String) -> AppResult<()> {
    authorize_report(&window, &app).map_err(|_| AppError::LockError)?;
    crate::services::failure_report::record(&code);
    Ok(())
}

/// Abre el diálogo nativo y escribe el texto exacto enseñado para `id` (`0600`).
#[tauri::command]
pub async fn save_failure_report(window: Webview, app: AppHandle, id: String) -> AppResult<bool> {
    authorize_report(&window, &app).map_err(|_| AppError::LockError)?;
    if last_report().text_for(&id).is_none() {
        return Err(unknown_report());
    }
    let handle = app.clone();
    let target = tauri::async_runtime::spawn_blocking(move || {
        handle
            .dialog()
            .file()
            .set_file_name(REPORT_NAME)
            .blocking_save_file()
    })
    .await
    .map_err(|_| save_error())?;
    let Some(target) = target else {
        return Ok(false);
    };
    authorize_report(&window, &app).map_err(|_| AppError::LockError)?;
    let path = target.into_path().map_err(|_| save_error())?;
    last_report()
        .save_to(&id, &path)
        .map_err(|error| match error {
            ReportStoreError::Missing => unknown_report(),
            ReportStoreError::Write => save_error(),
        })?;
    Ok(true)
}

/// Olvida el informe al cerrar el diálogo de Ajustes.
#[tauri::command]
pub fn forget_failure_report(window: Webview, app: AppHandle, id: String) -> AppResult<()> {
    authorize_report(&window, &app).map_err(|_| AppError::LockError)?;
    last_report().forget(&id);
    Ok(())
}

#[cfg(test)]
#[path = "failure_report_tests.rs"]
mod tests;
