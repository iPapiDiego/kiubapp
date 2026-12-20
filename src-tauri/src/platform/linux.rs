//! Ajustes específicos para Linux (WebKitGTK, tray y Secret Service).

use tauri::App;

/// Configuración inicial específica para Linux.
pub fn setup(_app: &App) -> Result<(), Box<dyn std::error::Error>> {
    Ok(())
}
