//! Comandos del rendimiento gráfico (solo tienen datos en Linux).

use crate::services::graphics::{GraphicsMode, GraphicsTest, TitlebarStyle};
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
    /// Siempre `Wayland`: Linux no arranca sin sesión Wayland.
    pub session: &'static str,
    pub desktop: &'static str,
    /// WebKit compone con la GPU (lo dice el motor, no las variables).
    pub accelerated: bool,
    /// Variables gráficas del entorno: nombre y, solo si es `0` o `1`, el valor.
    pub environment: Vec<String>,
    pub nvidia: bool,
    pub webkit_version: String,
    pub app_image: bool,
    /// Backend de GDK: la app solo arranca en Wayland nativo.
    pub backend: &'static str,
    /// El escritorio ofrece desenfoque a la app.
    pub blur: bool,
    pub titlebar: TitlebarStyle,
    /// El ajuste «Ventana transparente» puede encenderse.
    pub transparency_available: bool,
    /// Lo que dice el ajuste guardado (o lo que toca por defecto).
    pub transparency_wanted: bool,
    pub safe_mode: bool,
    /// WebKit propaga los daños (repinta solo lo que cambia).
    pub damage: bool,
    /// Lo guardado en «Fluidez alta».
    pub fluid_wanted: bool,
    /// Se cumplen todas las condiciones y está puesta en esta ejecución.
    pub fluid_active: bool,
    pub dmabuf: bool,
    /// Skia pinta con la CPU (variable puesta o sin aceleración).
    pub cpu_painting: bool,
    /// Commit de la compilación, o `local`.
    pub build: &'static str,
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
    store(Change::Mode(mode))
}

/// Guarda «Integrada» o «Del sistema»; se aplica al reiniciar.
#[tauri::command]
pub fn set_titlebar_style(webview: tauri::Webview, style: TitlebarStyle) -> AppResult<()> {
    super::lock::authorize(&webview)?;
    store(Change::Titlebar(style))
}

/// Guarda «Ventana transparente»; si la ventana nació opaca se aplica al reiniciar.
#[tauri::command]
pub fn set_window_transparency(webview: tauri::Webview, enabled: bool) -> AppResult<()> {
    super::lock::authorize(&webview)?;
    store(Change::Transparency(enabled))
}

/// Guarda «Fluidez alta» (experimental); se aplica al reiniciar.
#[tauri::command]
pub fn set_fluid_scrolling(webview: tauri::Webview, enabled: bool) -> AppResult<()> {
    super::lock::authorize(&webview)?;
    store(Change::Fluid(enabled))
}

/// La interfaz se pintó y sigue viva: borra la marca del vigía de arranque.
#[tauri::command]
pub fn confirm_startup(webview: tauri::Webview) -> AppResult<()> {
    super::lock::authorize(&webview)?;
    #[cfg(target_os = "linux")]
    crate::platform::linux_graphics::confirm_started().map_err(|_| {
        crate::utils::error::AppError::Internal("No se pudo confirmar el arranque".into())
    })?;
    Ok(())
}

/// Prepara una variante gráfica para el próximo arranque, y solo para ese.
#[tauri::command]
pub fn set_graphics_test(webview: tauri::Webview, test: GraphicsTest) -> AppResult<()> {
    super::lock::authorize(&webview)?;
    store(Change::Test(test))
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
enum Change {
    Mode(GraphicsMode),
    Titlebar(TitlebarStyle),
    Test(GraphicsTest),
    Transparency(bool),
    Fluid(bool),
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
fn store(change: Change) -> AppResult<()> {
    crate::platform::linux_graphics::save(|preferences| match change {
        Change::Mode(mode) => preferences.mode = mode,
        Change::Titlebar(style) => preferences.titlebar = style,
        Change::Test(test) => preferences.test = Some(test),
        Change::Transparency(on) => preferences.transparency = Some(on),
        Change::Fluid(on) => preferences.fluid = on,
    })
    .map_err(|_| {
        crate::utils::error::AppError::Internal("No se pudo guardar el ajuste gráfico".into())
    })
}

#[cfg(not(target_os = "linux"))]
fn store(_change: Change) -> AppResult<()> {
    Err(AppError::InvalidInput("Ajuste solo para Linux".into()))
}
