//! Decisiones del arranque gráfico en Linux: funciones puras, probadas en cualquier sistema.
//!
//! Motivo (WebKitGTK 2.54.3–2.54.6, comprobado en sus fuentes): con la vista transparente,
//! la ruta sin composición borra el fotograma entero y repinta solo la zona dañada. Por eso
//! la ventana es opaca siempre que se desactive DMABUF o la composición. Ver
//! `docs/ARCHITECTURE.md`, «Gráficos en Linux».

use super::graphics::{environment, GraphicsMode, Hardware, Preferences, TitlebarStyle};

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
/// NVIDIA en Wayland. Con NVIDIA en X11 o XWayland no se ha probado: nace apagada.
pub fn transparency_by_default(hardware: Hardware) -> bool {
    !(hardware.nvidia_proprietary && !hardware.wayland)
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
    let wanted = allowed
        && saved
            .transparency
            .unwrap_or(transparency_by_default(hardware));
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
        gles: transparent && hardware.nvidia_proprietary && hardware.wayland,
        variables,
    }
}

#[cfg(test)]
#[path = "graphics_plan_tests.rs"]
mod tests;
