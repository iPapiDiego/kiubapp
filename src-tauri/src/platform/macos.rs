//! Ajustes específicos para macOS (WKWebView, dock, menús y Keychain).

use tauri::{App, AppHandle, RunEvent};

/// Configuración inicial específica para macOS.
pub fn setup(_app: &App) -> Result<(), Box<dyn std::error::Error>> {
    Ok(())
}

/// Muestra y enfoca la ventana principal cuando macOS reabre la aplicación desde el Dock.
pub fn handle_run_event(app: &AppHandle, event: &RunEvent) {
    if let RunEvent::Reopen { .. } = event {
        crate::services::window::show_main_window(app);
    }
}
