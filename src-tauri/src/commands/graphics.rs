//! Comandos del rendimiento gráfico (solo tienen datos en Linux).

use crate::services::graphics::GraphicsMode;
#[cfg(not(target_os = "linux"))]
use crate::utils::error::AppError;
use crate::utils::error::AppResult;
use serde::Serialize;

/// Estado gráfico sin datos personales.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphicsStatus {
    pub mode: GraphicsMode,
    pub window_transparent: bool,
    pub session: &'static str,
    pub desktop: &'static str,
    pub accelerated: bool,
    pub nvidia: bool,
    pub webkit_version: String,
    pub app_image: bool,
    /// Backend real de GDK: Wayland nativo, XWayland o X11.
    pub backend: &'static str,
    /// El escritorio ofrece desenfoque a la app.
    pub blur: bool,
}

/// Devuelve el estado gráfico, o `None` fuera de Linux. Síncrono: GDK exige el hilo principal.
#[tauri::command]
pub fn graphics_status(webview: tauri::Webview) -> AppResult<Option<GraphicsStatus>> {
    super::lock::authorize(&webview)?;
    Ok(current())
}

/// Guarda «Automático» o «Compatible»; se aplica al reiniciar.
#[tauri::command]
pub fn set_graphics_mode(webview: tauri::Webview, mode: GraphicsMode) -> AppResult<()> {
    super::lock::authorize(&webview)?;
    store(mode)
}

/// Enciende o apaga el desenfoque con la ventana transparente. Síncrono: usa GTK.
#[tauri::command]
pub fn set_window_blur(webview: tauri::Webview, enabled: bool) -> AppResult<()> {
    super::lock::authorize(&webview)?;
    #[cfg(target_os = "linux")]
    if let Ok(window) = webview.window().gtk_window() {
        crate::platform::linux_blur::set_enabled(&window, enabled);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = enabled;
    Ok(())
}

/// Cierra la app: en Linux puede no haber bandeja desde la que salir.
#[tauri::command]
pub fn quit_app(webview: tauri::Webview, app: tauri::AppHandle) -> AppResult<()> {
    super::lock::authorize(&webview)?;
    app.exit(0);
    Ok(())
}

#[cfg(target_os = "linux")]
fn current() -> Option<GraphicsStatus> {
    Some(crate::platform::linux_graphics::report())
}

#[cfg(not(target_os = "linux"))]
fn current() -> Option<GraphicsStatus> {
    None
}

#[cfg(target_os = "linux")]
fn store(mode: GraphicsMode) -> AppResult<()> {
    crate::platform::linux_graphics::save_mode(mode).map_err(|_| {
        crate::utils::error::AppError::Internal("No se pudo guardar el ajuste gráfico".into())
    })
}

#[cfg(not(target_os = "linux"))]
fn store(_mode: GraphicsMode) -> AppResult<()> {
    Err(AppError::InvalidInput("Ajuste solo para Linux".into()))
}
