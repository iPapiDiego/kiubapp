//! Código específico por sistema operativo (macOS y Linux).

use tauri::App;

#[cfg(target_os = "macos")]
mod macos;

#[cfg(target_os = "linux")]
mod linux;

/// Aplica ajustes iniciales dependientes del sistema operativo.
pub fn apply_platform_setup(app: &App) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "macos")]
    {
        macos::setup(app)?;
    }

    #[cfg(target_os = "linux")]
    {
        linux::setup(app)?;
    }

    let _ = app;
    Ok(())
}

/// Devuelve el identificador de la plataforma actual.
pub fn current_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "other"
    }
}
