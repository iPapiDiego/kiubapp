//! Rendimiento gráfico en Linux: preferencia guardada y decisiones puras (probadas
//! en cualquier sistema). La detección real vive en `platform::linux_graphics`.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Identificador de la app: carpeta de datos antes de que exista `AppHandle`.
pub const APP_IDENTIFIER: &str = "com.whatsapp-app.desktop";
const FILE: &str = "graphics.json";

/// Ajuste «Rendimiento gráfico».
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GraphicsMode {
    #[default]
    Automatic,
    Compatible,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Preferences {
    #[serde(default)]
    mode: GraphicsMode,
}

/// Lo que se sabe del equipo antes de crear la webview.
#[derive(Debug, Clone, Copy, Default)]
pub struct Hardware {
    pub nvidia_proprietary: bool,
    pub software: bool,
    pub wayland: bool,
    /// WebKitGTK ya trae el arreglo de sincronización explícita (2.54.2 o posterior).
    pub explicit_sync_fixed: bool,
}

/// Primera versión con la corrección de WebKit (bug 324551, llevada a 2.54 el 2026-10-09).
pub const EXPLICIT_SYNC_FIXED: (u32, u32, u32) = (2, 54, 2);

/// Variables de entorno que conviene fijar. Solo NVIDIA propietaria o «Compatible».
/// Fuente: https://v2.tauri.app/develop/debug/linux-graphics/
pub fn environment(mode: GraphicsMode, hardware: Hardware) -> Vec<&'static str> {
    const DMABUF: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
    const EXPLICIT_SYNC: &str = "__NV_DISABLE_EXPLICIT_SYNC";
    let mut names = Vec::new();
    if hardware.nvidia_proprietary && hardware.wayland && !hardware.explicit_sync_fixed {
        names.push(EXPLICIT_SYNC);
    }
    if mode == GraphicsMode::Compatible || (hardware.nvidia_proprietary && !hardware.wayland) {
        names.push(DMABUF);
    }
    names
}

/// La ventana solo nace transparente si el equipo puede pintarla sin penalizarse.
pub fn can_be_transparent(mode: GraphicsMode, software: bool, composited_rgba: bool) -> bool {
    composited_rgba && !software && mode == GraphicsMode::Automatic
}

/// Carpeta de datos según la especificación XDG.
pub fn data_dir(xdg_data_home: Option<PathBuf>, home: Option<PathBuf>) -> Option<PathBuf> {
    xdg_data_home
        .filter(|path| path.is_absolute())
        .or_else(|| home.map(|home| home.join(".local/share")))
        .map(|base| base.join(APP_IDENTIFIER))
}

pub fn load_mode(dir: &Path) -> GraphicsMode {
    std::fs::read(dir.join(FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Preferences>(&bytes).ok())
        .unwrap_or_default()
        .mode
}

pub fn save_mode(dir: &Path, mode: GraphicsMode) -> std::io::Result<()> {
    let bytes = serde_json::to_vec(&Preferences { mode })?;
    std::fs::write(dir.join(FILE), bytes)
}

/// Nombre de escritorio de una lista cerrada: nunca se devuelve texto del entorno.
pub fn desktop_name(value: &str) -> &'static str {
    const KNOWN: [(&str, &str); 12] = [
        ("kde", "KDE Plasma"),
        ("gnome", "GNOME"),
        ("xfce", "Xfce"),
        ("cinnamon", "Cinnamon"),
        ("mate", "MATE"),
        ("hyprland", "Hyprland"),
        ("sway", "Sway"),
        ("cosmic", "COSMIC"),
        ("lxqt", "LXQt"),
        ("niri", "niri"),
        ("i3", "i3"),
        ("budgie", "Budgie"),
    ];
    let value = value.to_ascii_lowercase();
    KNOWN
        .iter()
        .find(|(key, _)| value.split(':').any(|part| part.ends_with(key)))
        .map_or("Otro", |(_, name)| name)
}

#[cfg(test)]
mod tests {
    use super::*;

    const AMD: Hardware = Hardware {
        nvidia_proprietary: false,
        software: false,
        wayland: true,
        explicit_sync_fixed: false,
    };

    #[test]
    fn no_fuerza_nada_fuera_de_nvidia() {
        assert!(environment(GraphicsMode::Automatic, AMD).is_empty());
    }

    #[test]
    fn nvidia_elige_segun_la_sesion() {
        let wayland = Hardware {
            nvidia_proprietary: true,
            ..AMD
        };
        let x11 = Hardware {
            wayland: false,
            ..wayland
        };
        assert_eq!(
            environment(GraphicsMode::Automatic, wayland),
            ["__NV_DISABLE_EXPLICIT_SYNC"]
        );
        assert_eq!(
            environment(GraphicsMode::Automatic, x11),
            ["WEBKIT_DISABLE_DMABUF_RENDERER"]
        );
    }

    #[test]
    fn con_webkit_corregido_no_toca_la_sincronizacion() {
        let nuevo = Hardware {
            nvidia_proprietary: true,
            explicit_sync_fixed: true,
            ..AMD
        };
        assert!(environment(GraphicsMode::Automatic, nuevo).is_empty());
        assert!((2, 54, 5) >= EXPLICIT_SYNC_FIXED && (2, 54, 1) < EXPLICIT_SYNC_FIXED);
    }

    #[test]
    fn compatible_desactiva_dmabuf_y_transparencia() {
        assert_eq!(
            environment(GraphicsMode::Compatible, AMD),
            ["WEBKIT_DISABLE_DMABUF_RENDERER"]
        );
        assert!(!can_be_transparent(GraphicsMode::Compatible, false, true));
        assert!(!can_be_transparent(GraphicsMode::Automatic, true, true));
        assert!(!can_be_transparent(GraphicsMode::Automatic, false, false));
        assert!(can_be_transparent(GraphicsMode::Automatic, false, true));
    }

    #[test]
    fn el_identificador_coincide_con_la_configuracion() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        assert_eq!(config["identifier"], APP_IDENTIFIER);
    }

    #[test]
    fn escritorio_de_lista_cerrada() {
        assert_eq!(desktop_name("ubuntu:GNOME"), "GNOME");
        assert_eq!(desktop_name("KDE"), "KDE Plasma");
        assert_eq!(desktop_name("algo-propio"), "Otro");
    }
}
