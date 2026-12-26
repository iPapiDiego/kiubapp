//! Decisiones del arranque gráfico en Linux: funciones puras, probadas en cualquier sistema.
//!
//! Motivo (WebKitGTK 2.54.3–2.54.6, comprobado en sus fuentes): con la vista transparente,
//! la ruta sin composición borra el fotograma entero y repinta solo la zona dañada. Por eso
//! la ventana es opaca siempre que se desactive DMABUF o la composición. Ver
//! `docs/ARCHITECTURE.md`, «Gráficos en Linux».

use super::graphics::{environment, GraphicsMode, Hardware, Preferences, TitlebarStyle};
use std::path::{Path, PathBuf};

pub const DMABUF_VAR: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";

/// Variantes puntuales por variable `KIUB_*`: no se guardan.
#[derive(Debug, Clone, Copy, Default)]
pub struct Overrides {
    pub titlebar: Option<TitlebarStyle>,
    pub transparency: Option<bool>,
    pub blur: Option<bool>,
    pub dmabuf: Option<bool>,
    pub cpu: Option<bool>,
    pub damage: Option<bool>,
    pub contain: Option<bool>,
}

fn flag(value: Option<String>) -> Option<bool> {
    match value?.as_str() {
        "1" | "si" | "sí" => Some(true),
        "0" | "no" => Some(false),
        _ => None,
    }
}

impl Overrides {
    pub fn read(var: impl Fn(&str) -> Option<String>) -> Self {
        let titlebar = match var("KIUB_BARRA").as_deref() {
            Some("sistema") => Some(TitlebarStyle::System),
            Some("integrada") => Some(TitlebarStyle::Integrated),
            _ => None,
        };
        Self {
            titlebar,
            transparency: flag(var("KIUB_TRANSPARENCIA")),
            blur: flag(var("KIUB_DESENFOQUE")),
            dmabuf: flag(var("KIUB_DMABUF")),
            cpu: flag(var("KIUB_CPU")),
            damage: flag(var("KIUB_DANOS")),
            contain: flag(var("KIUB_CONTAIN")),
        }
    }
}

/// Lo que se aplica en este arranque.
#[derive(Debug, Clone, Default)]
pub struct Plan {
    pub titlebar: TitlebarStyle,
    /// Si el compositor lo permite, la ventana nace transparente.
    pub transparent: bool,
    /// El ajuste «Ventana transparente» puede encenderse en este equipo.
    pub transparency_allowed: bool,
    pub blur: bool,
    /// Propagación de daños de WebKit (ajuste `PropagateDamagingInformation`).
    pub damage: bool,
    pub contain: bool,
    pub cpu: bool,
    /// GTK compone con OpenGL ES (`GDK_GL=gles`). Con NVIDIA en Wayland y la ventana
    /// transparente, el OpenGL de escritorio no llega a 60 fotogramas maximizado en 4K.
    pub gles: bool,
    /// Variables de entorno que hay que poner a `1`.
    pub variables: Vec<&'static str>,
}

/// Encendida salvo que se apague en Ajustes: compuesta por GPU pinta completa, también con
/// NVIDIA en Wayland.
pub fn transparency_by_default() -> bool {
    true
}

/// Barra cuando nadie ha elegido: la integrada si el modo es automático y WebKit compone
/// con la GPU. En los mosaicos se queda la del sistema, como hasta ahora.
pub fn default_titlebar(mode: GraphicsMode, gpu_compositing: bool, tiling: bool) -> TitlebarStyle {
    if mode == GraphicsMode::Automatic && gpu_compositing && !tiling {
        TitlebarStyle::Integrated
    } else {
        TitlebarStyle::System
    }
}

/// `webkit_off`: la persona ya desactivó DMABUF o la composición con variables de WebKit.
pub fn plan(
    saved: &Preferences,
    hardware: Hardware,
    overrides: Overrides,
    safe: bool,
    webkit_off: bool,
) -> Plan {
    let mut variables = environment(saved.mode, hardware);
    match overrides.dmabuf {
        Some(true) => variables.retain(|name| *name != DMABUF_VAR),
        Some(false) if !variables.contains(&DMABUF_VAR) => variables.push(DMABUF_VAR),
        _ => {}
    }
    if safe && !variables.contains(&DMABUF_VAR) {
        variables.push(DMABUF_VAR);
    }
    let allowed = !safe
        && !webkit_off
        && !hardware.software
        && saved.mode == GraphicsMode::Automatic
        && !variables.contains(&DMABUF_VAR);
    let wanted = allowed && saved.transparency.unwrap_or_else(transparency_by_default);
    let transparent = !safe && overrides.transparency.unwrap_or(wanted);
    let titlebar = if safe {
        TitlebarStyle::System
    } else {
        overrides.titlebar.unwrap_or(saved.titlebar)
    };
    Plan {
        titlebar,
        transparent,
        transparency_allowed: allowed,
        blur: overrides.blur != Some(false),
        damage: overrides
            .damage
            .unwrap_or(!(transparent && hardware.nvidia_proprietary)),
        contain: overrides.contain != Some(false),
        cpu: overrides.cpu == Some(true),
        gles: transparent && hardware.nvidia_proprietary,
        variables,
    }
}

/// Ruta del socket de `WAYLAND_DISPLAY`: absoluta o dentro de `XDG_RUNTIME_DIR`.
/// Sin `WAYLAND_DISPLAY` (o vacío) Wayland usa `wayland-0`.
fn wayland_display_path(var: &impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    let non_empty = |name: &str| {
        var(name)
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
    };
    match non_empty("WAYLAND_DISPLAY") {
        Some(display) if Path::new(&display).is_absolute() => Some(PathBuf::from(display)),
        Some(display) => non_empty("XDG_RUNTIME_DIR").map(|dir| Path::new(&dir).join(display)),
        None => non_empty("XDG_RUNTIME_DIR").map(|dir| Path::new(&dir).join("wayland-0")),
    }
}

/// Hay sesión Wayland si `WAYLAND_SOCKET` está presente o existe el socket de
/// `WAYLAND_DISPLAY` (absoluto o dentro de `XDG_RUNTIME_DIR`; sin la variable,
/// `wayland-0`). `XDG_SESSION_TYPE` no basta: puede quedar heredado sin socket.
/// Linux es solo Wayland: sin sesión la app avisa y sale antes de iniciar GTK.
pub fn wayland_session(
    var: impl Fn(&str) -> Option<String>,
    is_socket: impl Fn(&Path) -> bool,
) -> bool {
    if var("WAYLAND_SOCKET").is_some_and(|value| !value.trim().is_empty()) {
        return true;
    }
    wayland_display_path(&var).is_some_and(|path| is_socket(&path))
}

/// Aviso claro en español cuando se abre la app sin una sesión Wayland.
pub const WAYLAND_REQUIRED: &str = "KiubApp necesita una sesión Wayland para abrirse.\n\nEsta sesión no es Wayland y Linux ya no usa X11 ni XWayland.\n\nCierra sesión, entra en una sesión Wayland (por ejemplo, «Plasma (Wayland)» o la de GNOME) y vuelve a abrir KiubApp.";

#[cfg(test)]
#[path = "graphics_plan_tests.rs"]
mod tests;
